// Reads the Facebook Page inbox (Messenger and Instagram) through the Graph API.
//
// Uses META_PAGE_ACCESS_TOKEN when set; otherwise it derives the Page token
// from META_ADS_ACCESS_TOKEN (the Shingara system user, which already has
// pages_messaging on the Page). Read-only: nothing here sends messages.

import type { ChatMessage } from '@/lib/inbox/extract';

const G = 'https://graph.facebook.com/v21.0';

type Page = { id: string; token: string; igId: string | null; igUsername: string | null };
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
      let id: string, token: string;
      if (process.env.META_PAGE_ACCESS_TOKEN) {
        const me = await graph<{ id: string }>(`${G}/me?fields=id&access_token=${process.env.META_PAGE_ACCESS_TOKEN}`);
        id = wanted || me.id; token = process.env.META_PAGE_ACCESS_TOKEN;
      } else {
        const userToken = process.env.META_ADS_ACCESS_TOKEN;
        if (!userToken) throw new Error('Facebook is not connected (META_ADS_ACCESS_TOKEN is missing).');
        const pages = await graph<{ data: { id: string; access_token: string; tasks?: string[] }[] }>(
          `${G}/me/accounts?fields=id,access_token,tasks&access_token=${userToken}`,
        );
        const page = pages.data.find((p) => (wanted ? p.id === wanted : p.tasks?.includes('MESSAGING')));
        if (!page) throw new Error('The Facebook token has no Page with messaging access.');
        id = page.id; token = page.access_token;
      }
      // The Instagram account linked to the Page, for Instagram DMs
      const ig = await graph<{ instagram_business_account?: { id: string; username?: string } }>(
        `${G}/${id}?fields=instagram_business_account{id,username}&access_token=${token}`,
      ).catch(() => ({} as { instagram_business_account?: { id: string; username?: string } }));
      return { id, token, igId: ig.instagram_business_account?.id ?? null, igUsername: ig.instagram_business_account?.username ?? null };
    })().catch((e) => { pagePromise = null; throw e; });
  }
  return pagePromise;
}

export type Platform = 'messenger' | 'instagram';
export type Conversation = { id: string; platform: Platform; updatedAt: string; link: string; customerName: string; customerId: string };

type Participant = { id: string; name?: string; username?: string };
type ConvRow = { id: string; updated_time: string; link?: string; participants?: { data: Participant[] } };
const CONV_FIELDS = 'id,updated_time,link,participants';

function isUs(page: Page, p: { id?: string; username?: string } | undefined): boolean {
  return !!p && (p.id === page.id || (!!page.igId && p.id === page.igId) || (!!page.igUsername && p.username === page.igUsername));
}

function toConversation(page: Page, c: ConvRow, platform: Platform): Conversation {
  const customer = c.participants?.data.find((p) => !isUs(page, p));
  return {
    id: c.id,
    platform,
    updatedAt: c.updated_time,
    link: c.link
      ? `https://www.facebook.com${c.link}`
      : `https://business.facebook.com/latest/inbox/${platform === 'instagram' ? 'instagram_direct' : 'all'}?asset_id=${page.id}`,
    customerName: customer?.name || customer?.username || '',
    customerId: customer?.id ?? '',
  };
}

async function listPlatformSince(page: Page, platform: Platform, since: Date, cap: number): Promise<Conversation[]> {
  const out: Conversation[] = [];
  let url: string | undefined =
    `${G}/${page.id}/conversations?platform=${platform}&fields=${CONV_FIELDS}&limit=100&access_token=${page.token}`;
  while (url && out.length < cap) {
    const d: { data: ConvRow[]; paging?: { next?: string } } = await graph(url);
    for (const c of d.data) {
      if (new Date(c.updated_time) < since) return out;
      out.push(toConversation(page, c, platform));
    }
    url = d.paging?.next;
  }
  return out;
}

/** Messenger and Instagram conversations with any activity at or after `since`, newest first. */
export async function listConversationsSince(since: Date, cap = 400): Promise<Conversation[]> {
  const page = await getPage();
  const [fb, ig] = await Promise.all([
    listPlatformSince(page, 'messenger', since, cap),
    page.igId ? listPlatformSince(page, 'instagram', since, cap).catch(() => []) : Promise.resolve([]),
  ]);
  return [...fb, ...ig].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, cap * 2);
}

export type ConversationWithLast = Conversation & { last: { text: string; fromPage: boolean; attachment: boolean } | null };
type LiteRow = ConvRow & {
  messages?: { data: { message?: string; from?: { id: string; username?: string }; attachments?: unknown; shares?: unknown }[] };
};

/** Like listConversationsSince, plus each chat's newest message, in one request per 100 chats. */
export async function listConversationsWithLast(since: Date, cap = 300): Promise<ConversationWithLast[]> {
  const page = await getPage();
  const fields = `${CONV_FIELDS},messages.limit(1){message,from,attachments{mime_type},shares{link}}`;
  const one = async (platform: Platform) => {
    const out: ConversationWithLast[] = [];
    let url: string | undefined =
      `${G}/${page.id}/conversations?platform=${platform}&fields=${encodeURIComponent(fields)}&limit=100&access_token=${page.token}`;
    while (url && out.length < cap) {
      const d: { data: LiteRow[]; paging?: { next?: string } } = await graph(url);
      for (const c of d.data) {
        if (new Date(c.updated_time) < since) return out;
        const m = c.messages?.data?.[0];
        out.push({
          ...toConversation(page, c, platform),
          last: m ? { text: m.message ?? '', fromPage: isUs(page, m.from), attachment: !!(m.attachments || m.shares) } : null,
        });
      }
      url = d.paging?.next;
    }
    return out;
  };
  const [fb, ig] = await Promise.all([one('messenger'), page.igId ? one('instagram').catch(() => []) : Promise.resolve([])]);
  return [...fb, ...ig].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * The Instagram thread number inside a Graph API Instagram conversation id —
 * the same number Business Suite puts in its address bar (selected_item_id).
 * Ids are base64 with Facebook's escapes (ZA = Z, ZB = +, ZC = /, ZD = =).
 */
export function igThreadId(conversationId: string): string | null {
  try {
    const raw = Buffer.from(conversationId.replace(/Z([A-D])/g, (_, c: string) => ({ A: 'Z', B: '+', C: '/', D: '=' })[c]!), 'base64').toString();
    return raw.match(/IGMessageThread:\d+:(\d+)$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

type RawMessage = {
  id: string;
  message?: string;
  created_time: string;
  from?: { id: string; username?: string };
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
  const fields = 'message,created_time,from,attachments{mime_type,image_data{url,preview_url}},shares{link,name}';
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
      fromPage: isUs(page, m.from),
      text: m.message ?? '',
      images: (m.attachments?.data ?? [])
        // Instagram photos carry image_data but no mime_type
        .filter((a) => a.mime_type ? a.mime_type.startsWith('image/') : !!a.image_data)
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
  const d = await graph<{ data: ConvRow[] }>(
    `${G}/${page.id}/conversations?platform=messenger&user_id=${encodeURIComponent(psid)}&fields=${CONV_FIELDS}&access_token=${page.token}`,
  );
  return d.data[0] ? toConversation(page, d.data[0], 'messenger') : null;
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

/** One conversation by its id (Messenger "t_…" or an Instagram thread id). */
export async function getConversation(id: string): Promise<Conversation | null> {
  const page = await getPage();
  const c = await graph<ConvRow>(`${G}/${encodeURIComponent(id)}?fields=${CONV_FIELDS}&access_token=${page.token}`).catch(() => null);
  if (!c?.id) return null;
  return toConversation(page, c, id.startsWith('t_') ? 'messenger' : 'instagram');
}

/** The newest message's text in a chat, for matching a Business Suite row to its conversation. */
export async function lastMessageText(conversationId: string): Promise<string> {
  const page = await getPage();
  const d = await graph<{ data: { message?: string }[] }>(
    `${G}/${encodeURIComponent(conversationId)}/messages?fields=message&limit=1&access_token=${page.token}`,
  ).catch(() => ({ data: [] as { message?: string }[] }));
  return d.data[0]?.message ?? '';
}
