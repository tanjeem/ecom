// Reads the Facebook Page inbox through the Graph API.
//
// Uses META_PAGE_ACCESS_TOKEN when set; otherwise it derives the Page token
// from META_ADS_ACCESS_TOKEN (the Shingara system user, which already has
// pages_messaging on the Page). Read-only: nothing here sends messages.

import type { ChatMessage } from '@/lib/inbox/extract';

const G = 'https://graph.facebook.com/v21.0';

type Page = { id: string; token: string };
let pagePromise: Promise<Page> | null = null;

async function graph<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(`Facebook: ${data.error?.message ?? res.statusText}`);
  }
  return data as T;
}

export function hasMessengerAccess(): boolean {
  return Boolean(process.env.META_PAGE_ACCESS_TOKEN || process.env.META_ADS_ACCESS_TOKEN);
}

export function getPage(): Promise<Page> {
  if (!pagePromise) {
    pagePromise = (async () => {
      const wanted = process.env.META_PAGE_ID;
      if (process.env.META_PAGE_ACCESS_TOKEN) {
        const me = await graph<{ id: string }>(`${G}/me?fields=id&access_token=${process.env.META_PAGE_ACCESS_TOKEN}`);
        return { id: wanted || me.id, token: process.env.META_PAGE_ACCESS_TOKEN };
      }
      const userToken = process.env.META_ADS_ACCESS_TOKEN;
      if (!userToken) throw new Error('Facebook is not connected (META_ADS_ACCESS_TOKEN is missing).');
      const pages = await graph<{ data: { id: string; access_token: string; tasks?: string[] }[] }>(
        `${G}/me/accounts?fields=id,access_token,tasks&access_token=${userToken}`,
      );
      const page = pages.data.find((p) => (wanted ? p.id === wanted : p.tasks?.includes('MESSAGING')));
      if (!page) throw new Error('The Facebook token has no Page with messaging access.');
      return { id: page.id, token: page.access_token };
    })().catch((e) => { pagePromise = null; throw e; });
  }
  return pagePromise;
}

export type Conversation = { id: string; updatedAt: string; link: string; customerName: string; customerId: string };

/** Conversations with any activity at or after `since`, newest first. */
export async function listConversationsSince(since: Date, cap = 400): Promise<Conversation[]> {
  const page = await getPage();
  type Row = { id: string; updated_time: string; link?: string; participants?: { data: { id: string; name: string }[] } };
  const out: Conversation[] = [];
  let url: string | undefined =
    `${G}/${page.id}/conversations?platform=messenger&fields=id,updated_time,link,participants&limit=100&access_token=${page.token}`;
  while (url && out.length < cap) {
    const d: { data: Row[]; paging?: { next?: string } } = await graph(url);
    for (const c of d.data) {
      if (new Date(c.updated_time) < since) return out;
      const customer = c.participants?.data.find((p) => p.id !== page.id);
      out.push({
        id: c.id,
        updatedAt: c.updated_time,
        link: c.link ? `https://www.facebook.com${c.link}` : 'https://business.facebook.com/latest/inbox/all',
        customerName: customer?.name ?? '',
        customerId: customer?.id ?? '',
      });
    }
    url = d.paging?.next;
  }
  return out;
}

type RawMessage = {
  id: string;
  message?: string;
  created_time: string;
  from?: { id: string };
  attachments?: { data: { mime_type?: string; image_data?: { url?: string; preview_url?: string } }[] };
  shares?: { data: { link?: string; name?: string }[] };
};

const postCache = new Map<string, string>();

/** The caption of one of the Page's own posts, for chats that share a post. */
async function postCaption(pageId: string, token: string, link: string): Promise<string> {
  const m = link.match(/facebook\.com\/(?:\d+|[\w.]+)\/posts\/(\d+)/);
  if (!m) return '';
  if (postCache.has(m[1])) return postCache.get(m[1])!;
  const text = await graph<{ message?: string }>(`${G}/${pageId}_${m[1]}?fields=message&access_token=${token}`)
    .then((p) => p.message ?? '')
    .catch(() => '');
  postCache.set(m[1], text);
  return text;
}

/** Messages at or after `since`, oldest first. Shared Page posts become an extra page message holding the caption. */
export async function fetchMessagesSince(conversationId: string, since: Date, cap = 300): Promise<ChatMessage[]> {
  const page = await getPage();
  const fields = 'message,created_time,from{id},attachments{mime_type,image_data{url,preview_url}},shares{link,name}';
  const raw: RawMessage[] = [];
  let url: string | undefined = `${G}/${conversationId}/messages?fields=${encodeURIComponent(fields)}&limit=100&access_token=${page.token}`;
  outer: while (url && raw.length < cap) {
    const d: { data: RawMessage[]; paging?: { next?: string } } = await graph(url);
    for (const m of d.data) {
      if (new Date(m.created_time) < since) break outer;
      raw.push(m);
    }
    url = d.paging?.next;
  }
  const out: ChatMessage[] = [];
  for (const m of raw.reverse()) {
    const shares = m.shares?.data ?? [];
    const msg: ChatMessage = {
      id: m.id,
      at: new Date(m.created_time).toISOString(),
      fromPage: m.from?.id === page.id,
      text: m.message ?? '',
      images: (m.attachments?.data ?? [])
        .filter((a) => a.mime_type?.startsWith('image/'))
        .map((a) => a.image_data?.preview_url || a.image_data?.url || '')
        .filter(Boolean),
      links: shares.filter((s) => s.link).map((s) => ({ url: s.link!, name: s.name })),
    };
    out.push(msg);
    for (const s of shares) {
      const caption = s.link ? await postCaption(page.id, page.token, s.link) : '';
      if (caption) out.push({ id: `${m.id}:post`, at: msg.at, fromPage: true, text: caption, images: [], links: [] });
    }
  }
  return out;
}

/** The Messenger chat with one customer (PSID), if there is one. */
export async function conversationForUser(psid: string): Promise<Conversation | null> {
  const page = await getPage();
  type Row = { id: string; updated_time: string; link?: string; participants?: { data: { id: string; name: string }[] } };
  const d = await graph<{ data: Row[] }>(
    `${G}/${page.id}/conversations?platform=messenger&user_id=${encodeURIComponent(psid)}&fields=id,updated_time,link,participants&access_token=${page.token}`,
  );
  const c = d.data[0];
  if (!c) return null;
  const customer = c.participants?.data.find((p) => p.id !== page.id);
  return {
    id: c.id,
    updatedAt: c.updated_time,
    link: c.link ? `https://www.facebook.com${c.link}` : 'https://business.facebook.com/latest/inbox/all',
    customerName: customer?.name ?? '',
    customerId: customer?.id ?? psid,
  };
}

let directLabelsBlocked = false;

/**
 * A customer's current Business Suite labels, read straight from Facebook.
 * Facebook refuses this for some app setups ("object does not exist"); after
 * the first refusal it returns null without asking again until restart, and
 * labels then come only from the inbox_labels webhook.
 */
export async function labelsForUser(psid: string): Promise<string[] | null> {
  if (directLabelsBlocked || !psid) return null;
  const page = await getPage();
  const res = await fetch(`${G}/${encodeURIComponent(psid)}/custom_labels?fields=page_label_name&limit=100&access_token=${page.token}`, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    if (data.error?.code === 100) directLabelsBlocked = true;
    return null;
  }
  return (data.data ?? []).map((l: { page_label_name?: string; name?: string }) => l.page_label_name ?? l.name ?? '').filter(Boolean);
}

/** One conversation by its id (t_…). */
export async function getConversation(id: string): Promise<Conversation | null> {
  const page = await getPage();
  type Row = { id: string; updated_time: string; link?: string; participants?: { data: { id: string; name: string }[] } };
  const c = await graph<Row>(`${G}/${encodeURIComponent(id)}?fields=id,updated_time,link,participants&access_token=${page.token}`).catch(() => null);
  if (!c?.id) return null;
  const customer = c.participants?.data.find((p) => p.id !== page.id);
  return {
    id: c.id,
    updatedAt: c.updated_time,
    link: c.link ? `https://www.facebook.com${c.link}` : 'https://business.facebook.com/latest/inbox/all',
    customerName: customer?.name ?? '',
    customerId: customer?.id ?? '',
  };
}
