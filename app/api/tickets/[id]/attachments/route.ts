import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/app/lib/db/client';
import { ticketAttachments } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { isClosedStatus } from '@/app/lib/ticketKinds';
import { ticketForCaller } from '@/app/lib/ticketAccess';

// Step 1 of sending an image: upload it (multipart "file"), get an id back,
// then POST .../messages with { attachmentId, message } when the person
// presses Send. Same who-may-post rule as POST .../messages. Raster images
// only — no SVG (it can carry script), served back with nosniff.
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  const access = await ticketForCaller(session, Number((await params).id));
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (access.isStaff && !access.canSettle) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (isClosedStatus(access.ticket.status)) {
    return NextResponse.json({ error: 'This ticket is closed — the conversation is no longer open.' }, { status: 400 });
  }

  let file: File | null = null;
  try {
    const form = await request.formData();
    const value = form.get('file');
    file = value instanceof File ? value : null;
  } catch {
    return NextResponse.json({ error: 'Invalid upload.' }, { status: 400 });
  }
  if (!file) return NextResponse.json({ error: 'No image attached.' }, { status: 400 });
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return NextResponse.json({ error: 'Only PNG, JPEG, GIF or WebP images are supported.' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Image is too large (max 5MB).' }, { status: 400 });

  const data = Buffer.from(await file.arrayBuffer());
  const [created] = await getDb()
    .insert(ticketAttachments)
    .values({
      ticketId: access.ticket.id,
      uploadedBy: session.userId,
      mimeType: file.type,
      fileName: (file.name || 'image').slice(0, 255),
      sizeBytes: data.length,
      data,
    })
    .returning({ id: ticketAttachments.id });

  return NextResponse.json(
    { attachmentId: created.id, attachmentUrl: `/api/tickets/attachments/${created.id}` },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
