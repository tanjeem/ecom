import { createHmac, timingSafeEqual } from 'node:crypto';

// Parsing and checking Facebook "inbox_labels" webhook deliveries (no I/O).

export type LabelEvent = { psid: string; label_id: string; label_name: string; action: 'add' | 'remove'; event_at: string };

/** True when the body was signed with our Facebook app secret. */
export function validSignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(header.slice(7), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The label changes in a Page webhook delivery (field "inbox_labels"). */
export function labelEventsFrom(payload: unknown): LabelEvent[] {
  const out: LabelEvent[] = [];
  const p = payload as { object?: string; entry?: { time?: number; changes?: { field?: string; value?: Record<string, unknown> }[] }[] };
  if (p?.object !== 'page') return out;
  for (const entry of p.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      if (ch.field !== 'inbox_labels' || !ch.value) continue;
      const v = ch.value as { user?: { id?: string } | string; label?: { id?: string; page_label_name?: string; name?: string }; action?: string };
      const psid = typeof v.user === 'string' ? v.user : v.user?.id;
      const label = v.label;
      const action = String(v.action ?? '').toLowerCase();
      if (!psid || !label?.id || !['add', 'remove'].includes(action)) continue;
      out.push({
        psid,
        label_id: String(label.id),
        label_name: label.page_label_name ?? label.name ?? '',
        action: action as 'add' | 'remove',
        event_at: new Date(entry.time ? (entry.time > 1e12 ? entry.time : entry.time * 1000) : Date.now()).toISOString(),
      });
    }
  }
  return out;
}
