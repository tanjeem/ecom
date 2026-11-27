// Matches the chat rows the Chrome add-on reads off Business Suite (either a
// label-filtered inbox list, or a single open chat when a date label is added)
// to Graph API conversations, then puts each on the chosen date.
//
// Meta won't share Business Suite labels with this app, but the user's own
// screen shows them. Messenger rows carry the customer's name (the same name
// the API gives); Instagram rows only show a display name the API doesn't have,
// so they match on exact Instagram thread ID (when open), exact last-message
// time, then message snippet.

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { igThreadId, lastMessageText, listConversationsSince, type Conversation } from '@/lib/integrations/messenger';
import { CHAT_DATES, loadInboxCatalog, setChatDate } from './scan';

export type ListedChat = {
  platform: 'messenger' | 'instagram' | 'unknown';
  name: string;
  snippet: string;
  time: number | null;      // epoch seconds of the last message (Business Suite data-utime)
  threadId?: string | null; // Business Suite selected_item_id when this chat is the open one
  date?: string | null;     // optional per-row YYYY-MM-DD when syncing mixed date labels
};

export type SyncResult = {
  date: string | null;
  matched: { name: string; platform: string; conversationId: string; date: string }[];
  skipped: { name: string; platform: string; conversationId: string; date: string }[];
  unmatched: { name: string; reason: string }[];
};

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const snippetOf = (s: string) => norm(s.replace(/^you:\s*/i, '').replace(/…$|\.\.\.$/, ''));

export async function matchListedChats(rows: ListedChat[]): Promise<{ row: ListedChat; conv: Conversation | null; reason?: string }[]> {
  const times = rows.map((r) => r.time).filter((t): t is number => !!t);
  const oldest = times.length ? Math.min(...times) * 1000 : Date.now() - 30 * 864e5;
  const since = new Date(Math.max(oldest - 2 * 864e5, Date.now() - 60 * 864e5));
  const convs = await listConversationsSince(since, 600);
  const taken = new Set<string>();

  const out: { row: ListedChat; conv: Conversation | null; reason?: string }[] = [];
  for (const row of rows) {
    const pool = convs.filter((c) => !taken.has(c.id) && (row.platform === 'unknown' || c.platform === row.platform));

    // If this row came from the currently open Instagram chat, selected_item_id is its exact thread number
    if (row.threadId && (row.platform === 'instagram' || row.platform === 'unknown')) {
      const exactIg = pool.find((c) => c.platform === 'instagram' && igThreadId(c.id) === row.threadId);
      if (exactIg) { taken.add(exactIg.id); out.push({ row, conv: exactIg }); continue; }
    }

    const gap = (c: Conversation) => (row.time ? Math.abs(new Date(c.updatedAt).getTime() / 1000 - row.time) : Infinity);
    let cands = row.platform === 'instagram' ? pool : pool.filter((c) => norm(c.customerName) === norm(row.name));
    if (row.platform === 'instagram' || cands.length > 1) {
      // Exact last-message time first (Business Suite and the API agree to the second)
      const timed = cands.filter((c) => gap(c) <= 5);
      if (timed.length) cands = timed;
      else if (row.platform === 'instagram') cands = cands.filter((c) => gap(c) <= 6 * 3600);  // chat moved on since
    }
    if (cands.length > 1 && row.snippet) {
      const want = snippetOf(row.snippet);
      const texts = await Promise.all(cands.slice(0, 8).map(async (c) => ({ c, t: norm(await lastMessageText(c.id)) })));
      const bySnippet = texts.filter((x) => want && (x.t === want || x.t.startsWith(want))).map((x) => x.c);
      if (bySnippet.length) cands = bySnippet;
    }
    if (cands.length > 1 && row.time) {
      const sorted = [...cands].sort((a, b) => gap(a) - gap(b));
      if (gap(sorted[0]) < gap(sorted[1])) cands = [sorted[0]];
    }
    if (cands.length === 1) { taken.add(cands[0].id); out.push({ row, conv: cands[0] }); }
    else out.push({ row, conv: null, reason: cands.length ? 'more than one chat looks like this one' : 'chat not found' });
  }
  return out;
}

/** Put every listed chat on its target date (`row.date` or `defaultDay`). With dryRun, only report the matches. */
export async function syncListedChats(
  defaultDay: string | null,
  rows: ListedChat[],
  user: string | null,
  options?: { dryRun?: boolean; force?: boolean },
): Promise<SyncResult> {
  const dryRun = options?.dryRun === true;
  const force = options?.force === true;
  const matches = await matchListedChats(rows);
  const result: SyncResult = { date: defaultDay, matched: [], skipped: [], unmatched: [] };

  const toSync: { name: string; platform: string; conversationId: string; date: string }[] = [];
  for (const m of matches) {
    const targetDay = m.row.date || defaultDay;
    if (!m.conv) { result.unmatched.push({ name: m.row.name, reason: m.reason ?? 'not found' }); continue; }
    if (!targetDay) { result.unmatched.push({ name: m.row.name, reason: 'no date' }); continue; }
    toSync.push({ name: m.row.name, platform: m.conv.platform, conversationId: m.conv.id, date: targetDay });
  }

  if (dryRun) {
    result.matched = toSync;
    return result;
  }

  // Remember which chats already had this exact label_date so an in-app override isn't undone
  const existingLabelDate = new Map<string, string | null>();
  if (!force && toSync.length) {
    const { data } = await supabaseAdmin.from(CHAT_DATES)
      .select('conversation_id,label_date')
      .in('conversation_id', toSync.map((m) => m.conversationId));
    for (const r of (data ?? []) as { conversation_id: string; label_date: string | null }[]) {
      existingLabelDate.set(r.conversation_id, r.label_date);
    }
  }

  const actionable = toSync.filter((m) => {
    if (!force && existingLabelDate.get(m.conversationId) === m.date) {
      result.skipped.push(m);
      return false;
    }
    return true;
  });

  if (actionable.length) {
    // Warm the WooCommerce catalog once instead of N times inside parallel setChatDate calls
    await loadInboxCatalog().catch(() => []);
    for (let i = 0; i < actionable.length; i += 4) {
      await Promise.all(actionable.slice(i, i + 4).map(async (m) => {
        try {
          await setChatDate(m.conversationId, m.date, user, m.platform === 'instagram' ? m.name : undefined, { labelDate: m.date });
          result.matched.push(m);
        } catch (e) {
          result.unmatched.push({ name: m.name, reason: e instanceof Error ? e.message : 'could not save' });
        }
      }));
    }
  }
  return result;
}
