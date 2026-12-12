import { NextRequest, NextResponse } from 'next/server';
import { websiteUrl } from "@/lib/integrations/env";
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { DRAFTS, loadInboxCatalog } from '@/lib/inbox/scan';
import { syncInboxPathaoIfStale } from '@/lib/inbox/pathao';
import { dhakaDay } from '@/lib/inbox/extract';

const websiteAdmin = websiteUrl();
const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * GET ?date=YYYY-MM-DD → that day's drafts and the product list for the picker.
 * GET ?queue=1         → all pending / skipped inbox drafts across dates (newest first).
 * GET ?summary=1       → pending / confirmed / skipped counts per day (last 30 days).
 * GET ?confirmed=1     → all confirmed/cancelled/trash inbox orders across dates (newest first).
 * GET ?pulse=1         → lightweight fingerprint for live auto-refresh when plugin syncs chats.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    if (sp.get('pulse')) {
      const [{ data: pendingRows }, { data: latestRow }] = await Promise.all([
        supabaseAdmin.from(DRAFTS).select('id,status,updated_at').in('status', ['pending', 'confirming', 'confirmed', 'skipped']),
        supabaseAdmin.from(DRAFTS).select('updated_at').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
      ]);
      const rows = (pendingRows ?? []) as Array<{ status: string; updated_at: string }>;
      let pending = 0, confirmed = 0, skipped = 0;
      for (const r of rows) {
        if (r.status === 'confirmed') confirmed++;
        else if (r.status === 'skipped') skipped++;
        else pending++;
      }
      return NextResponse.json({
        today: dhakaDay(new Date().toISOString()),
        latestUpdatedAt: latestRow?.updated_at ?? null,
        pending,
        confirmed,
        skipped,
      });
    }

    if (sp.get('summary')) {
      const since = dhakaDay(new Date(Date.now() - 30 * 24 * 3600_000).toISOString());
      const { data, error } = await supabaseAdmin.from(DRAFTS).select('order_date,status').gte('order_date', since);
      if (error) throw new Error(error.message);
      const days: Record<string, { pending: number; confirmed: number; skipped: number }> = {};
      for (const r of data ?? []) {
        const d = (days[r.order_date] ??= { pending: 0, confirmed: 0, skipped: 0 });
        if (r.status === 'confirmed') d.confirmed++;
        else if (r.status === 'skipped') d.skipped++;
        else if (r.status === 'pending' || r.status === 'confirming') d.pending++;
      }
      return NextResponse.json({ today: dhakaDay(new Date().toISOString()), days, websiteAdmin });
    }

    if (sp.get('confirmed')) {
      await syncInboxPathaoIfStale();
      const [{ data, error }, catalog] = await Promise.all([
        supabaseAdmin.from(DRAFTS)
          .select('*')
          .in('status', ['confirmed', 'cancelled', 'trash'])
          .order('confirmed_at', { ascending: false, nullsFirst: false })
          .limit(300),
        loadInboxCatalog().catch(() => []),
      ]);
      if (error) throw new Error(error.message);
      return NextResponse.json({ orders: data ?? [], catalog, today: dhakaDay(new Date().toISOString()) });
    }

    if (sp.get('queue')) {
      const [{ data, error }, catalog] = await Promise.all([
        supabaseAdmin.from(DRAFTS)
          .select('*')
          .in('status', ['pending', 'confirming', 'skipped'])
          .order('updated_at', { ascending: false })
          .limit(300),
        loadInboxCatalog().catch(() => []),
      ]);
      if (error) throw new Error(error.message);
      return NextResponse.json({ drafts: data ?? [], catalog, websiteAdmin, today: dhakaDay(new Date().toISOString()) });
    }

    const date = sp.get('date');
    if (!isDay(date)) return NextResponse.json({ error: 'Pick a date' }, { status: 400 });
    const [{ data, error }, catalog] = await Promise.all([
      supabaseAdmin.from(DRAFTS).select('*').eq('order_date', date).order('details_at', { ascending: true }),
      loadInboxCatalog().catch(() => []),
    ]);
    if (error) throw new Error(error.message);
    return NextResponse.json({ drafts: data ?? [], catalog, websiteAdmin });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not load inbox orders' }, { status: 500 });
  }
}
