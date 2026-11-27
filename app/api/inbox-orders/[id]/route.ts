import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { DRAFTS } from '@/lib/inbox/scan';
import { draftEdits } from '@/lib/inbox/draftEdits';

/** PATCH — save edits to a pending draft, or skip / un-skip it with { status }. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const edits = draftEdits(body);
  const update: Record<string, unknown> = { ...edits, updated_at: new Date().toISOString() };
  if (Object.keys(edits).length) update.edited = true;

  let from: string[] = ['pending'];
  if (body.status === 'skipped') update.status = 'skipped';
  else if (body.status === 'pending') { update.status = 'pending'; from = ['skipped']; }

  const { data, error } = await supabaseAdmin.from(DRAFTS).update(update).eq('id', id).in('status', from).select().maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'This order was already confirmed or changed — reload.' }, { status: 409 });
  return NextResponse.json({ draft: data });
}
