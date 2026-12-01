import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketAttachments, ticketMessages } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { LEADER_HIDDEN_KINDS } from '@/app/lib/ticketKinds';

// Serves a ticket chat image. "<id>" = a ticket_attachments row; "m<id>" =
// an older message's inline base64 image (before migration 0053). Access =
// whoever may open that ticket; an upload not yet sent in a message is
// visible to its uploader only. Bytes never change for an id, so the
// browser may cache it for good (private: it's behind a login).
// ?thumb=1 serves the upload's thumbnail (falls back to the full image when
// there is none — older uploads and legacy inline images).
const NOT_FOUND = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

function imageResponse(body: Buffer, mimeType: string) {
  return new NextResponse(new Uint8Array(body), {
    headers: {
      'Content-Type': mimeType,
      'Content-Length': String(body.length),
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ attId: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const raw = (await params).attId;
  const db = getDb();

  const legacy = /^m(\d+)$/.exec(raw);
  if (legacy) {
    const [m] = await db
      .select({ ticketId: ticketMessages.ticketId, kind: ticketMessages.kind, data: ticketMessages.attachmentData, mimeType: ticketMessages.attachmentMimeType })
      .from(ticketMessages)
      .where(eq(ticketMessages.id, Number(legacy[1])))
      .limit(1);
    if (!m?.data || !m.mimeType?.startsWith('image/') || m.mimeType === 'image/svg+xml') return NOT_FOUND();
    const access = await ticketForCaller(session, m.ticketId);
    if (!access || (!access.isStaff && m.kind && LEADER_HIDDEN_KINDS.has(m.kind))) return NOT_FOUND();
    return imageResponse(Buffer.from(m.data, 'base64'), m.mimeType);
  }

  if (!/^\d+$/.test(raw)) return NOT_FOUND();
  const [att] = await db.select().from(ticketAttachments).where(eq(ticketAttachments.id, Number(raw))).limit(1);
  if (!att) return NOT_FOUND();
  if (att.messageId == null && att.uploadedBy !== session.userId) return NOT_FOUND();
  const access = await ticketForCaller(session, att.ticketId);
  if (!access) return NOT_FOUND();
  if (request.nextUrl.searchParams.get('thumb') === '1' && att.thumbData && att.thumbMimeType) {
    return imageResponse(att.thumbData, att.thumbMimeType);
  }
  return imageResponse(att.data, att.mimeType);
}
