import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { parseLabelDate, type ChatLabel } from './extract';
import type { LabelEvent } from './labelEvents';

export { labelEventsFrom, validSignature } from './labelEvents';

export const LABEL_EVENTS = 'fb_label_events';

export async function saveLabelEvents(events: LabelEvent[]) {
  if (!events.length) return;
  const { error } = await supabaseAdmin.from(LABEL_EVENTS).insert(events);
  if (error) throw new Error(error.message);
}

/** Every customer's current date labels (from webhook events of the last 120 days), by PSID. */
export async function activeDateLabels(): Promise<Map<string, ChatLabel[]>> {
  const since = new Date(Date.now() - 120 * 864e5).toISOString();
  const { data, error } = await supabaseAdmin.from(LABEL_EVENTS)
    .select('psid,label_id,label_name,action,event_at').gte('event_at', since).order('event_at', { ascending: true }).limit(20000);
  if (error) throw new Error(error.message);
  const latest = new Map<string, LabelEvent>();
  for (const e of (data ?? []) as LabelEvent[]) latest.set(`${e.psid}|${e.label_id}`, e);
  const out = new Map<string, ChatLabel[]>();
  for (const e of latest.values()) {
    if (e.action !== 'add' || !parseLabelDate(e.label_name, e.event_at)) continue;
    const list = out.get(e.psid) ?? [];
    list.push({ name: e.label_name, at: e.event_at });
    out.set(e.psid, list);
  }
  return out;
}
