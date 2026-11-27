import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getWooCatalog, getWooOrdersWithPhones, type WooOrderByPhone } from '@/lib/integrations/woocommerce';
import {
  listConversationsSince, fetchMessagesSince, conversationForUser, getConversation, labelsForUser, type Conversation,
} from '@/lib/integrations/messenger';
import { activeDateLabels } from './labels';
import { findOrders, dhakaDay, dhakaDayStart, parseLabelDate, type CatalogProduct, type ChatLabel, type OrderCandidate } from './extract';

export const DRAFTS = 'inbox_order_drafts';
export const CHAT_DATES = 'inbox_chat_dates';

export type DraftRow = {
  id: string;
  conversation_id: string;
  order_date: string;
  date_source: 'auto' | 'tag';
  details_at: string | null;
  fb_name: string | null;
  chat_link: string | null;
  status: 'pending' | 'confirming' | 'confirmed' | 'skipped';
  edited: boolean;
  name: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  email: string | null;
  items: OrderCandidate['items'];
  delivery_charge: number;
  notes: string[];
  excerpt: OrderCandidate['excerpt'];
  duplicate_of: { id: number; status: string; total: string; date: string }[] | null;
  woo_order_id: number | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
};

type ChatDateRow = { conversation_id: string; psid: string | null; fb_name: string | null; order_date: string; set_by: string | null; set_at: string };

const DAY = 24 * 3600_000;
let catalogCache: { at: number; data: CatalogProduct[] } | null = null;

/** Website products in the shape the chat reader needs (cached 10 minutes). */
export async function loadInboxCatalog(): Promise<CatalogProduct[]> {
  if (catalogCache && Date.now() - catalogCache.at < 10 * 60_000) return catalogCache.data;
  const raw = await getWooCatalog();
  const data = raw.map((p) => ({
    id: p.id,
    name: p.name,
    slug: (p.link.match(/\/product\/([^/?#]+)/)?.[1] ?? '').toLowerCase(),
    price: Number(p.salePrice || p.regularPrice || 0) || Number(p.variants.map((v) => v.salePrice || v.regularPrice).find(Boolean) || 0),
    inStock: p.inStock,
    image: p.image,
    variations: p.variants.map((v) => ({
      id: v.id,
      size: v.size.toUpperCase(),
      price: Number(v.salePrice || v.regularPrice || 0),
      inStock: v.stock > 0,
      stock: v.stock,
    })),
  }));
  catalogCache = { at: Date.now(), data };
  return data;
}

async function inBatches<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** "2026-11-28" → "28 Nov 2026", the label name an in-app date stands for. */
function labelFor(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
}

/** Dates chosen in the app, by conversation. */
async function chatDates(ids?: string[]): Promise<Map<string, ChatDateRow>> {
  let q = supabaseAdmin.from(CHAT_DATES).select('*');
  if (ids) q = q.in('conversation_id', ids.length ? ids : ['-']);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as ChatDateRow[]).map((r) => [r.conversation_id, r]));
}

/** Every date tag on a chat: in-app date, webhook labels, and labels Facebook lets us read. */
async function labelsOf(c: Conversation, webhook: Map<string, ChatLabel[]>, app: Map<string, ChatDateRow>): Promise<ChatLabel[]> {
  const labels = [...(webhook.get(c.customerId) ?? [])];
  for (const name of (await labelsForUser(c.customerId).catch(() => null)) ?? []) {
    if (parseLabelDate(name, c.updatedAt) && !labels.some((l) => l.name === name)) labels.push({ name, at: c.updatedAt });
  }
  const chosen = app.get(c.id);
  if (chosen) labels.push({ name: labelFor(chosen.order_date), at: chosen.set_at });
  return labels;
}

async function ordersIn(c: Conversation, catalog: CatalogProduct[], labels: ChatLabel[], horizon: Date): Promise<OrderCandidate[]> {
  const earliest = Math.min(horizon.getTime(), ...labels.map((l) => new Date(l.at).getTime() - 7 * DAY));
  const messages = await fetchMessagesSince(c.id, new Date(earliest));
  return findOrders(messages, catalog, labels);
}

/** Website orders around a day (±3 days), for duplicate warnings. */
function nearbyOrders(day: string): Promise<WooOrderByPhone[]> {
  const start = dhakaDayStart(day);
  return getWooOrdersWithPhones(ymd(new Date(start.getTime() - 3 * DAY)), ymd(new Date(start.getTime() + 4 * DAY)));
}

/** Insert or refresh the draft for one chat on one day. Edited drafts keep their fields; placed/skipped ones are left alone. */
async function upsertDraft(c: Conversation, o: OrderCandidate, day: string, row: DraftRow | undefined, nearby: WooOrderByPhone[]): Promise<'added' | 'updated' | 'kept'> {
  const duplicates = o.phone
    ? nearby.filter((w) => w.phone === o.phone && w.id !== row?.woo_order_id).map(({ id, status, total, date }) => ({ id, status, total, date }))
    : [];
  const fresh = {
    conversation_id: c.id,
    order_date: day,
    date_source: o.dateSource,
    details_at: o.detailsAt,
    fb_name: c.customerName,
    chat_link: c.link,
    excerpt: o.excerpt,
    duplicate_of: duplicates.length ? duplicates : null,
    updated_at: new Date().toISOString(),
  };
  const extracted = {
    name: o.name, phone: o.phone, address: o.address, city: o.city, email: o.email,
    items: o.items, delivery_charge: o.deliveryCharge, notes: o.notes,
  };
  if (!row) {
    const { error } = await supabaseAdmin.from(DRAFTS).insert({ ...fresh, ...extracted });
    if (error) throw new Error(error.message);
    return 'added';
  }
  if (row.status !== 'pending') return 'kept';
  const { error } = await supabaseAdmin.from(DRAFTS).update(row.edited ? fresh : { ...fresh, ...extracted }).eq('id', row.id).eq('status', 'pending');
  if (error) throw new Error(error.message);
  return 'updated';
}

export type ScanResult = { chatsRead: number; found: number; added: number; updated: number; removed: number; failedChats: number };

/**
 * Read every chat active in the 6 days up to `day` (Dhaka) or later, plus chats
 * given that date (in the app or by label), and store the orders that belong to
 * that day as pending drafts. Drafts someone has edited, confirmed or skipped
 * are left alone.
 */
export async function scanInboxDay(day: string): Promise<ScanResult> {
  // A date can move an order to a later day, so read chats active up to 6 days
  // before it (that also gives 4 days of context before the phone message).
  const horizon = new Date(dhakaDayStart(day).getTime() - 6 * DAY);

  const [catalog, recent, webhook, app] = await Promise.all([
    loadInboxCatalog(),
    listConversationsSince(horizon),
    activeDateLabels().catch(() => new Map<string, ChatLabel[]>()),
    chatDates(),
  ]);

  // Chats dated for this day are read even when they've been quiet for a while
  const conversations: Conversation[] = [...recent];
  const knownIds = new Set(recent.map((c) => c.id));
  const knownPsids = new Set(recent.map((c) => c.customerId));
  for (const r of app.values()) {
    if (r.order_date !== day || knownIds.has(r.conversation_id)) continue;
    const c = await getConversation(r.conversation_id);
    if (c) { conversations.push(c); knownIds.add(c.id); knownPsids.add(c.customerId); }
  }
  for (const [psid, labels] of webhook) {
    if (knownPsids.has(psid) || !labels.some((l) => parseLabelDate(l.name, l.at) === day)) continue;
    const c = await conversationForUser(psid).catch(() => null);
    if (c && !knownIds.has(c.id)) { conversations.push(c); knownIds.add(c.id); knownPsids.add(psid); }
  }

  let failedChats = 0;
  const perChat = await inBatches(conversations, 8, async (c) => {
    try {
      const labels = await labelsOf(c, webhook, app);
      return { c, orders: (await ordersIn(c, catalog, labels, horizon)).filter((o) => o.orderDate === day) };
    } catch {
      failedChats++;
      return { c, orders: [] as OrderCandidate[] };
    }
  });

  const nearby = await nearbyOrders(day);
  const { data: existing, error } = await supabaseAdmin.from(DRAFTS).select('*').eq('order_date', day);
  if (error) throw new Error(error.message);
  const byConv = new Map((existing as DraftRow[]).map((r) => [r.conversation_id, r]));

  let added = 0, updated = 0, removed = 0, found = 0;
  for (const { c, orders } of perChat) {
    // Two orders in one chat on one day: keep the later (the unique key is chat + day)
    const o = orders.at(-1);
    if (!o) continue;
    found++;
    const r = await upsertDraft(c, o, day, byConv.get(c.id), nearby);
    if (r === 'added') added++; else if (r === 'updated') updated++;
  }

  // Untouched drafts whose chat no longer has an order on this day (a date moved it)
  const read = new Map(perChat.map((p) => [p.c.id, p.orders.length]));
  const stale = (existing as DraftRow[]).filter((r) => r.status === 'pending' && !r.edited && read.get(r.conversation_id) === 0);
  if (stale.length) {
    const { error: e } = await supabaseAdmin.from(DRAFTS).delete().in('id', stale.map((r) => r.id)).eq('status', 'pending');
    if (e) throw new Error(e.message);
    removed = stale.length;
  }

  return { chatsRead: conversations.length, found, added, updated, removed, failedChats };
}

/**
 * Put a chat's latest order on `day` (or, with null, take the chosen date off).
 * Its pending draft moves along — with any edits — and is refreshed from the chat.
 */
export async function setChatDate(conversationId: string, day: string | null, user: string | null): Promise<{ draft: DraftRow | null; day: string | null }> {
  const c = await getConversation(conversationId);
  if (!c) throw new Error('Chat not found on Facebook');

  if (day) {
    const { error } = await supabaseAdmin.from(CHAT_DATES).upsert({
      conversation_id: c.id, psid: c.customerId, fb_name: c.customerName, order_date: day, set_by: user, set_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseAdmin.from(CHAT_DATES).delete().eq('conversation_id', c.id);
    if (error) throw new Error(error.message);
  }

  const [catalog, webhook, app] = await Promise.all([
    loadInboxCatalog(),
    activeDateLabels().catch(() => new Map<string, ChatLabel[]>()),
    chatDates([c.id]),
  ]);
  const labels = await labelsOf(c, webhook, app);
  const orders = await ordersIn(c, catalog, labels, new Date(Date.now() - 14 * DAY));
  const latest = orders.at(-1);
  const target = day ?? latest?.orderDate ?? null;

  const { data: rows, error } = await supabaseAdmin.from(DRAFTS).select('*').eq('conversation_id', c.id);
  if (error) throw new Error(error.message);
  const drafts = (rows ?? []) as DraftRow[];
  const keepDates = new Set(orders.map((o) => o.orderDate));
  let atTarget = drafts.find((d) => d.order_date === target);

  // Carry the chat's pending draft (and its edits) over to the new date
  if (target && !atTarget) {
    const movable = drafts
      .filter((d) => d.status === 'pending' && !keepDates.has(d.order_date))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
    if (movable) {
      const { data, error: e } = await supabaseAdmin.from(DRAFTS)
        .update({ order_date: target, date_source: day ? 'tag' : 'auto', updated_at: new Date().toISOString() })
        .eq('id', movable.id).eq('status', 'pending').select().maybeSingle();
      if (e) throw new Error(e.message);
      atTarget = (data as DraftRow) ?? undefined;
    }
  }

  // Other untouched pending drafts of this chat that no longer have an order on their date
  const stale = drafts.filter((d) => d.id !== atTarget?.id && d.status === 'pending' && !d.edited && !keepDates.has(d.order_date));
  if (stale.length) await supabaseAdmin.from(DRAFTS).delete().in('id', stale.map((d) => d.id)).eq('status', 'pending');

  if (target) {
    const o = orders.filter((x) => x.orderDate === target).at(-1);
    if (o) await upsertDraft(c, o, target, atTarget, await nearbyOrders(target).catch(() => []));
  }
  const { data: draft } = target
    ? await supabaseAdmin.from(DRAFTS).select('*').eq('conversation_id', c.id).eq('order_date', target).maybeSingle()
    : { data: null };
  return { draft: (draft as DraftRow) ?? null, day: target };
}

export type ChatSummary = {
  id: string;
  fbName: string;
  link: string;
  updatedAt: string;
  lastMessage: string;
  lastFromPage: boolean;
  chosenDate: string | null;            // set in the app
  orderDate: string | null;             // where its latest order sits now
  name: string;
  phone: string;
  address: string;
  products: string[];
  draftStatus: DraftRow['status'] | null;
};

/** Chats active in the last `days` days, newest first, each with what the reader found. */
export async function recentChats(days: number): Promise<ChatSummary[]> {
  const since = new Date(Date.now() - days * DAY);
  const [catalog, convs, webhook] = await Promise.all([
    loadInboxCatalog(),
    listConversationsSince(since, 150),
    activeDateLabels().catch(() => new Map<string, ChatLabel[]>()),
  ]);
  const app = await chatDates(convs.map((c) => c.id));
  const { data: rows } = await supabaseAdmin.from(DRAFTS).select('conversation_id,order_date,status').in('conversation_id', convs.length ? convs.map((c) => c.id) : ['-']);
  const draftsOf = new Map<string, { order_date: string; status: DraftRow['status'] }[]>();
  for (const r of rows ?? []) draftsOf.set(r.conversation_id, [...(draftsOf.get(r.conversation_id) ?? []), r]);

  return inBatches(convs, 8, async (c): Promise<ChatSummary> => {
    const labels = await labelsOf(c, webhook, app);
    const earliest = Math.min(since.getTime() - 4 * DAY, ...labels.map((l) => new Date(l.at).getTime() - 7 * DAY));
    const messages = await fetchMessagesSince(c.id, new Date(earliest)).catch(() => []);
    const o = findOrders(messages, catalog, labels).at(-1);
    const last = messages.filter((m) => !m.id.endsWith(':post')).at(-1);
    const chosen = app.get(c.id)?.order_date ?? null;
    const orderDate = o?.orderDate ?? chosen;
    return {
      id: c.id,
      fbName: c.customerName,
      link: c.link,
      updatedAt: c.updatedAt,
      lastMessage: last ? (last.text || (last.images.length ? '📷 Photo' : last.links.length ? '🔗 Link' : '')) : '',
      lastFromPage: last?.fromPage ?? false,
      chosenDate: chosen,
      orderDate,
      name: o?.name ?? '',
      phone: o?.phone ?? '',
      address: o?.address ?? '',
      products: (o?.items ?? []).map((i) => i.product).filter(Boolean),
      draftStatus: draftsOf.get(c.id)?.find((d) => d.order_date === orderDate)?.status ?? null,
    };
  });
}

export { dhakaDay };
