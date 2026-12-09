// Leader portal → Missing: the signed-in leader's cases (open, No Response
// and History of the last MISSING_HISTORY_DAYS days), oldest first so new
// posts land at the bottom. Scoped ONLY by session.leaderId. `now` is the
// server clock so the page's timers don't depend on the phone's clock.
import { NextRequest, NextResponse } from 'next/server';
import { and, asc, eq, gt } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { missingCases } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { requireMissingUnlocked } from '@/app/lib/services/missingPinService';
import { MISSING_HISTORY_DAYS, type MissingCaseDto, type MissingKind, type MissingMethod, type MissingAnswerStatus } from '@/app/lib/missingCases';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  if (!session.leaderId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const locked = await requireMissingUnlocked(session);
  if (locked) return locked;

  const since = new Date(Date.now() - MISSING_HISTORY_DAYS * 86400000);
  const rows = await getDb()
    .select()
    .from(missingCases)
    .where(and(eq(missingCases.leaderId, session.leaderId), gt(missingCases.createdAt, since)))
    .orderBy(asc(missingCases.id));

  const cases: MissingCaseDto[] = rows.map((r) => ({
    id: r.id,
    shopName: r.shopName,
    reference: r.reference,
    amount: Number(r.amount),
    method: r.method as MissingMethod,
    kind: r.kind as MissingKind,
    proofUrl: r.proofUrl,
    createdAt: r.createdAt.toISOString(),
    answer:
      r.answerStatus && r.answeredAt
        ? {
            status: r.answerStatus as MissingAnswerStatus,
            reason: r.answerReason ?? '',
            correctReference: r.correctReference ?? '',
            remark: r.remark ?? '',
            answeredAt: r.answeredAt.toISOString(),
          }
        : null,
  }));

  return NextResponse.json({ now: new Date().toISOString(), cases }, { headers: { 'Cache-Control': 'no-store' } });
}
