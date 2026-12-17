// Leader portal → Missing: answer a case (Received / Not Received + reason).
// One conditional UPDATE: only the leader's own case, still unanswered and
// still inside its countdown, or paused by wallet maintenance (server clock;
// app/lib/services/missingTimerService.ts). Answers are final.
//
// Body: { status: 'received', remark? }
//     | { status: 'not_received', reason, correctReference? (Incorrect Reference), remark? (Others) }
import { NextRequest, NextResponse, after } from 'next/server';
import { sendMissingWebhook } from '@/app/lib/services/missingWebhookService';
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { missingCases } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAgentScope, shopInScope } from '@/app/lib/auth/agentScope';
import { requireMissingUnlocked } from '@/app/lib/services/missingPinService';
import { MISSING_REASONS, MISSING_TEXT_MAX } from '@/app/lib/missingCases';
import { missingOpenSql, syncMissingMaintenance } from '@/app/lib/services/missingTimerService';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const scope = getAgentScope(session);
  if (!scope) return bad('Forbidden', 403);
  const locked = await requireMissingUnlocked(session);
  if (locked) return locked;

  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return bad('Not found', 404);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return bad('Body must be JSON');
  }

  let values: { answerStatus: string; answerReason: string | null; correctReference: string | null; remark: string | null };
  if (body.status === 'received') {
    const remark = text(body.remark);
    if (remark.length > MISSING_TEXT_MAX) return bad(`Remark is too long (max ${MISSING_TEXT_MAX})`);
    values = { answerStatus: 'received', answerReason: null, correctReference: null, remark: remark || null };
  } else if (body.status === 'not_received') {
    const reason = MISSING_REASONS.find((r) => r.label === body.reason);
    if (!reason) return bad('Select a reason');
    const fix = text(body.correctReference);
    const remark = text(body.remark);
    if (reason.need === 'ref' && !fix) return bad('Enter the correct reference');
    if (reason.need === 'txt' && !remark) return bad('Enter a remark');
    if (fix.length > 100 || remark.length > MISSING_TEXT_MAX) return bad('Text is too long');
    values = {
      answerStatus: 'not_received',
      answerReason: reason.label,
      correctReference: reason.need === 'ref' ? fix : null,
      remark: reason.need === 'txt' ? remark : null,
    };
  } else {
    return bad('Choose Received or Not Received');
  }

  const db = getDb();
  // A sub agent can only answer its own families' cases: anything else is "not found".
  const [own] = await db
    .select({ shopName: missingCases.shopName })
    .from(missingCases)
    .where(and(eq(missingCases.id, id), eq(missingCases.leaderId, scope.leaderId)))
    .limit(1);
  if (!own || !shopInScope(scope, own.shopName)) return bad('Not found', 404);
  const now = new Date();
  await syncMissingMaintenance(now);
  const updated = await db
    .update(missingCases)
    .set({ ...values, answeredAt: now, answeredBy: session.userId })
    .where(and(eq(missingCases.id, id), eq(missingCases.leaderId, scope.leaderId), sql`${missingOpenSql(now.toISOString(), '"missing_cases"')}`))
    .returning({ id: missingCases.id, answeredAt: missingCases.answeredAt });

  if (updated.length) {
    // Response webhook to the sender system, after the reply is sent (a
    // failure is retried by the every-minute cron).
    after(() => sendMissingWebhook(id).catch((err) => console.error('[MISSING_WEBHOOK_FAIL]', err)));
    return NextResponse.json({ ok: true, answeredAt: updated[0].answeredAt?.toISOString(), answeredBy: session.username });
  }

  // Why not: say exactly, so the page can move the card to the right tab.
  const [row] = await db
    .select({ answerStatus: missingCases.answerStatus })
    .from(missingCases)
    .where(and(eq(missingCases.id, id), eq(missingCases.leaderId, scope.leaderId)))
    .limit(1);
  if (!row) return bad('Not found', 404);
  if (row.answerStatus) return NextResponse.json({ error: 'Already answered', code: 'answered' }, { status: 409 });
  return NextResponse.json({ error: 'Time is up. Moved to No Response.', code: 'expired' }, { status: 410 });
}
