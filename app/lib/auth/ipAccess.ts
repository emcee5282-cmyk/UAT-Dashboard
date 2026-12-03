// Office-IP rule (moved here from nginx so it can depend on WHO is signing
// in): staff and admin accounts may only use the Operations Panel from the
// office IPs in STAFF_ALLOWED_IPS (comma/space separated, server .env.local).
// Leader accounts (agent app — they hold tickets.raise) may sign in from any
// IP; what they can open is still limited to the agent app by the normal
// page/API permissions (proxy.ts).
//
// The visitor IP is X-Real-IP, which nginx sets from $remote_addr on every
// proxied request (overwriting anything a client sends). A request with no
// X-Real-IP never went through nginx — it's the server calling itself
// (INTERNAL_BASE_URL: Telegram image/PDF renderers, screenshots); port 3000
// is not reachable from outside (ufw), so those are allowed.
// Production with STAFF_ALLOWED_IPS unset fails CLOSED for staff.
import { can } from './permissions';

export const IP_BLOCKED_MESSAGE = 'Your IP address is not allowed to access the Operations Panel. Please contact your administrator.';

export function visitorIp(request: Request): string | null {
  return request.headers.get('x-real-ip')?.trim() || null;
}

function allowList(): Set<string> | null {
  const raw = process.env.STAFF_ALLOWED_IPS;
  if (!raw || !raw.trim()) return null;
  return new Set(raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean));
}

// Leaders (agent app) are exempt from the office-IP rule.
export function ipExempt(permissions: readonly string[] | null | undefined): boolean {
  return can(permissions, 'tickets.raise');
}

export function staffIpAllowed(request: Request): boolean {
  const ip = visitorIp(request);
  if (!ip) return true; // internal call (didn't come through nginx)
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const list = allowList();
  if (!list) return process.env.NODE_ENV !== 'production';
  return list.has(ip);
}
