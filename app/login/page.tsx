// /login — one page, one backend (POST /api/auth/login), two looks:
// - the Notes Android app (User-Agent has "NotesApp/<version>", see
//   android/) gets the Notes-branded form, no company name;
// - every browser gets the normal Operations sign-in.
// ?expired=<code> (proxy / agent-app polls / the Android app) → one short
// "Logged out: <why>" line, from fixed wording in app/lib/auth/logoutReason.ts.
import { headers } from 'next/headers';
import { isNotesAppUserAgent } from '@/app/lib/notesApp';
import { logoutMessage } from '@/app/lib/auth/logoutReason';
import NotesLogin from './NotesLogin';
import StandardLogin from './StandardLogin';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ blocked?: string; expired?: string }> }) {
  const [params, h] = await Promise.all([searchParams, headers()]);
  const expiredMessage = logoutMessage(typeof params.expired === 'string' ? params.expired : null);
  if (isNotesAppUserAgent(h.get('user-agent'))) return <NotesLogin expiredMessage={expiredMessage} />;
  return <StandardLogin blockedByIp={params.blocked === 'ip'} expiredMessage={expiredMessage} />;
}
