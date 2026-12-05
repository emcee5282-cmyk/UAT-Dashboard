// /login — one page, one backend (POST /api/auth/login), two looks:
// - the Notes Android app (User-Agent has "NotesApp/<version>", see
//   android/) gets the Notes-branded form, no company name;
// - every browser gets the normal Operations sign-in.
import { headers } from 'next/headers';
import { isNotesAppUserAgent } from '@/app/lib/notesApp';
import NotesLogin from './NotesLogin';
import StandardLogin from './StandardLogin';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ blocked?: string; expired?: string }> }) {
  const [params, h] = await Promise.all([searchParams, headers()]);
  const expired = params.expired === '1';
  if (isNotesAppUserAgent(h.get('user-agent'))) return <NotesLogin expired={expired} />;
  return <StandardLogin blockedByIp={params.blocked === 'ip'} expired={expired} />;
}
