import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { getTicketFileForDownload } from '@/app/lib/services/ticketFilesService';

// The leader's filled-in "Adding new account" template (migration 0059),
// downloaded as "<Leader>_newshop_<Mon>_<DD>.<ext>". Holds ACCOUNT NUMBER +
// PIN: settlers of this ticket's type only (never leaders, never read-only
// staff), never cached, and gone (410) once the ticket closed — see
// ticketFilesService.ts.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const access = await ticketForCaller(auth.session, Number((await params).id));
  if (!access || !access.canSettle) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const f = await getTicketFileForDownload(access.ticket.id);
  if (!f) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (f.deleted || !f.data) return NextResponse.json({ error: 'This file was removed when the ticket closed.' }, { status: 410 });

  return new NextResponse(new Uint8Array(f.data), {
    headers: {
      'Content-Type': f.mime,
      'Content-Disposition': `attachment; filename="${f.name}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
