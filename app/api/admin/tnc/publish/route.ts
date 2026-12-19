// Staff → /admin/terms → Publish (tnc.manage). POST { content, contentBn,
// summary, summaryBn } → new version max+1 becomes the only active one (old →
// inactive), draft removed. English + Bangla text required; "What's new"
// EN + BN required once a version exists (publishError). Every agent-app
// account must accept it again (Balance gate + NEW badge).
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { logAudit, requestMeta } from '@/app/lib/auth/audit';
import { getActiveTnc, publish } from '@/app/lib/services/tncService';
import { publishError, readTncFields } from '@/app/lib/tnc';

export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const fields = readTncFields(await request.json().catch(() => null));
  const err = publishError(fields, (await getActiveTnc()) != null);
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  const version = await publish(fields, auth.session.userId);
  await logAudit({ event: 'tnc_published', actorUserId: auth.session.userId, meta: requestMeta(request), details: { version } });
  return NextResponse.json({ version });
}
