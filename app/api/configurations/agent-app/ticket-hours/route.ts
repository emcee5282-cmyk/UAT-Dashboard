import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/app/lib/auth/requireAdmin';
import { getHoursSettings, saveHours } from '@/app/lib/services/ticketHoursService';

// Settings → Agent App → "Ticket open hours". settings.manage only (same
// gate as the Discrepancy / Unreconciled TG tabs).
//   GET → { serverTime, types: [...] }
//   PUT { code, days, open, close, enabled } → same as GET, after saving
export async function GET(request: NextRequest) {
  const session = await requireAdmin(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  return NextResponse.json({ serverTime: new Date().toISOString(), types: await getHoursSettings() }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PUT(request: NextRequest) {
  const session = await requireAdmin(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  let body: { code?: unknown; days?: unknown; open?: unknown; close?: unknown; enabled?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const err = await saveHours(
    String(body.code ?? ''),
    {
      days: Array.isArray(body.days) ? body.days.map(Number) : undefined,
      open: typeof body.open === 'string' ? body.open : undefined,
      close: typeof body.close === 'string' ? body.close : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    },
    session.userId
  );
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  return NextResponse.json({ serverTime: new Date().toISOString(), types: await getHoursSettings() }, { headers: { 'Cache-Control': 'no-store' } });
}
