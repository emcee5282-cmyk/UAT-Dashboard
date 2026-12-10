// Leader portal → Missing: the signed-in leader's cases (open, No Response
// and History of the last MISSING_HISTORY_DAYS days), oldest first so new
// posts land at the bottom. Scoped ONLY by getAgentScope (a sub agent: its
// families' shops only). `now` is the
// server clock so the page's timers don't depend on the phone's clock.
// answer.answeredBy = the username of the leader account that answered
// (History card + details page; a leader group can have several accounts).
import { NextRequest, NextResponse } from 'next/server';
import { and, asc, eq, gt } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { missingCases, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';
import { requireMissingUnlocked } from '@/app/lib/services/missingPinService';
import { MISSING_HISTORY_DAYS, type MissingCaseDto, type MissingKind, type MissingMethod, type MissingAnswerStatus } from '@/app/lib/missingCases';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const scope = getAgentScope(session);
  if (!scope) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const locked = await requireMissingUnlocked(session);
  if (locked) return locked;

  const since = new Date(Date.now() - MISSING_HISTORY_DAYS * 86400000);
  const all = await getDb()
    .select({ c: missingCases, answeredBy: users.username })
    .from(missingCases)
    .leftJoin(users, eq(users.id, missingCases.answeredBy))
    .where(and(eq(missingCases.leaderId, scope.leaderId), gt(missingCases.createdAt, since)))
    .orderBy(asc(missingCases.id));
  const rows = filterByScope(scope, all, (r) => r.c.shopName);

  const cases: MissingCaseDto[] = rows.map(({ c: r, answeredBy }) => ({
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
            answeredBy: answeredBy ?? '',
          }
        : null,
  }));

  return NextResponse.json({ now: new Date().toISOString(), cases }, { headers: { 'Cache-Control': 'no-store' } });
}
