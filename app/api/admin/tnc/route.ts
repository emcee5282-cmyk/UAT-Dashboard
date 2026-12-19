// Staff → /admin/terms (tnc.manage; rule in permissions.ts).
//   GET → { active: {version, content, contentBn, summary, summaryBn, publishedAt} | null,
//           draft: {content, contentBn, summary, summaryBn, savedAt} | null, versions: [...] }
//   PUT { content, contentBn, summary, summaryBn } → Save draft (the one draft
//   row; never touches published versions). Only length limits here.
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getActiveTnc, getDraft, listPublished, saveDraft } from '@/app/lib/services/tncService';
import { draftError, readTncFields } from '@/app/lib/tnc';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const [active, draft, versions] = await Promise.all([getActiveTnc(), getDraft(), listPublished()]);
  return NextResponse.json(
    {
      active: active && { ...active, publishedAt: active.publishedAt.toISOString() },
      draft: draft && { ...draft, savedAt: draft.savedAt.toISOString() },
      versions: versions.map((v) => ({ version: v.version, publishedAt: v.publishedAt?.toISOString() ?? null, active: v.active })),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function PUT(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const fields = readTncFields(await request.json().catch(() => null));
  const err = draftError(fields);
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  await saveDraft(fields, auth.session.userId);
  return NextResponse.json({ ok: true });
}
