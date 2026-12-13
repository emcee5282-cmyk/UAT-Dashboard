import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/app/lib/auth/requireAdmin';
import { getMissingTimerSettings, saveMissingMaintenance, saveMissingWindow } from '@/app/lib/services/missingTimerService';

// Settings → Agent App → Missing countdown + wallet maintenance.
// settings.manage only (same gate as Ticket open hours).
//   GET → { serverTime, windows: [...], wallets: [...] }
//   PUT { type: 'window', kind, minutes }
//     | { type: 'maintenance', wallet, manualOn, schedStart, schedEnd }   (ISO or null)
//   → same as GET, after saving
const reply = async () =>
  NextResponse.json({ serverTime: new Date().toISOString(), ...(await getMissingTimerSettings()) }, { headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: NextRequest) {
  const session = await requireAdmin(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  return reply();
}

export async function PUT(request: NextRequest) {
  const session = await requireAdmin(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const err =
    body.type === 'window'
      ? await saveMissingWindow(body.kind, body.minutes, session.userId)
      : body.type === 'maintenance'
        ? await saveMissingMaintenance(body.wallet, { manualOn: body.manualOn, schedStart: body.schedStart, schedEnd: body.schedEnd }, session.userId)
        : 'Invalid request.';
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  return reply();
}
