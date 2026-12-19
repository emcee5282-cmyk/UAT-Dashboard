// Agent app → Terms & conditions for the signed-in account (tickets.raise:
// leaders and sub agents). GET → AgentTnc { version, content, contentBn,
// summary, summaryBn, publishedAt,
// accepted } — the NEW badge and the Terms page come from this (server state,
// never localStorage). Nothing published → version null, accepted true.
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAgentTnc } from '@/app/lib/services/tncService';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json(await getAgentTnc(auth.session.userId), { headers: { 'Cache-Control': 'no-store' } });
}
