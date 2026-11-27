import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getWooCatalog, getWooOrdersWithPhones } from '@/lib/integrations/woocommerce';
import { listConversationsSince, fetchMessagesSince, conversationForUser, labelsForUser, type Conversation } from '@/lib/integrations/messenger';
import { activeDateLabels } from './labels';
import { findOrders, dhakaDayStart, parseLabelDate, type CatalogProduct, type ChatLabel, type OrderCandidate } from './extract';

export const DRAFTS = 'inbox_order_drafts';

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

export type ScanResult = { chatsRead: number; found: number; added: number; updated: number; removed: number; failedChats: number };

/**
 * Read every chat active in the 6 days up to `day` (Dhaka) or later, plus chats
 * labelled for that day, and store the orders
 * that belong to that day as pending drafts. Drafts someone has edited,
 * confirmed or skipped are left alone.
 */
export async function scanInboxDay(day: string): Promise<ScanResult> {
  const start = dhakaDayStart(day);
  const end = new Date(start.getTime() + DAY);
  // A tag can move an order to a later day, so read chats active up to 6 days
  // before it (that also gives 4 days of context before the phone message).
  const horizon = new Date(start.getTime() - 6 * DAY);

  const [catalog, recent, labelled] = await Promise.all([
    loadInboxCatalog(),
    listConversationsSince(horizon),
    activeDateLabels().catch(() => new Map<string, ChatLabel[]>()),
  ]);

  // Chats labelled for this day are read even when they've been quiet for a while
  const conversations: Conversation[] = [...recent];
  const known = new Set(recent.map((c) => c.customerId));
  for (const [psid, labels] of labelled) {
    if (known.has(psid) || !labels.some((l) => parseLabelDate(l.name, l.at) === day)) continue;
    const c = await conversationForUser(psid).catch(() => null);
    if (c) { conversations.push(c); known.add(psid); }
  }

  let failedChats = 0;
  const perChat = await inBatches(conversations, 8, async (c) => {
    try {
      // Labels: from the webhook log, plus whatever Facebook lets us read directly
      const labels = [...(labelled.get(c.customerId) ?? [])];
      for (const name of (await labelsForUser(c.customerId)) ?? []) {
        if (parseLabelDate(name, c.updatedAt) && !labels.some((l) => l.name === name)) labels.push({ name, at: c.updatedAt });
      }
      const earliest = Math.min(horizon.getTime(), ...labels.map((l) => new Date(l.at).getTime() - 7 * DAY));
      const messages = await fetchMessagesSince(c.id, new Date(earliest));
      const orders = findOrders(messages, catalog, labels).filter((o) => o.orderDate === day);
      return { c, orders };
    } catch {
      failedChats++;
      return { c, orders: [] as OrderCandidate[] };
    }
  });

  // Website orders from 3 days before to 3 days after, by phone
  const nearby = await getWooOrdersWithPhones(ymd(new Date(start.getTime() - 3 * DAY)), ymd(new Date(end.getTime() + 3 * DAY)));

  const { data: existing, error } = await supabaseAdmin.from(DRAFTS).select('*').eq('order_date', day);
  if (error) throw new Error(error.message);
  const byConv = new Map((existing as DraftRow[]).map((r) => [r.conversation_id, r]));

  let added = 0, updated = 0, removed = 0, found = 0;
  const scanned = new Set<string>();
  for (const { c, orders } of perChat) {
    scanned.add(c.id);
    // Two orders in one chat on one day: keep the later (the unique key is chat + day)
    const o = orders.at(-1);
    if (!o) continue;
    found++;
    const row = byConv.get(c.id);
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
      const { error: e } = await supabaseAdmin.from(DRAFTS).insert({ ...fresh, ...extracted });
      if (e) throw new Error(e.message);
      added++;
    } else if (row.status === 'pending') {
      const { error: e } = await supabaseAdmin.from(DRAFTS)
        .update(row.edited ? fresh : { ...fresh, ...extracted })
        .eq('id', row.id).eq('status', 'pending');
      if (e) throw new Error(e.message);
      updated++;
    }
  }

  // Untouched drafts whose chat no longer has an order on this day (e.g. a tag moved it)
  const stale = (existing as DraftRow[]).filter(
    (r) => r.status === 'pending' && !r.edited && scanned.has(r.conversation_id)
      && !perChat.find((p) => p.c.id === r.conversation_id)?.orders.length,
  );
  if (stale.length) {
    const { error: e } = await supabaseAdmin.from(DRAFTS).delete().in('id', stale.map((r) => r.id)).eq('status', 'pending');
    if (e) throw new Error(e.message);
    removed = stale.length;
  }

  return { chatsRead: conversations.length, found, added, updated, removed, failedChats };
}
