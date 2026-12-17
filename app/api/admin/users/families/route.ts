// Users & Roles → Add / Edit user → role Agent (sub agent): the Family name
// options = the families of the chosen Parent leader's active shops
// (app/lib/shopFamily.ts), each with its shop count. users.manage, like the
// rest of /api/admin/users (prefix rule in permissions.ts).
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { leaderExists, leaderFamilies } from '@/app/lib/auth/userAdmin';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const leaderId = Number(request.nextUrl.searchParams.get('leaderId'));
  if (!Number.isInteger(leaderId) || leaderId <= 0 || !(await leaderExists(leaderId))) {
    return NextResponse.json({ error: 'Pick a leader first.' }, { status: 400 });
  }
  return NextResponse.json({ families: await leaderFamilies(leaderId) }, { headers: { 'Cache-Control': 'no-store' } });
}
