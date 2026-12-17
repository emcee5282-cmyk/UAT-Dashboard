// Staff → leader announcements (migration 0065). Shared by the API routes,
// the staff composer (app/staff/tickets/AnnouncementsDialog.tsx) and the agent
// app bell (app/components/agent/NotificationDropdown.tsx).
export const ANNOUNCEMENT_TITLE_MAX = 80;
export const ANNOUNCEMENT_BODY_MAX = 2000;
// The bell / staff list show the newest ones only.
export const ANNOUNCEMENT_LIST_LIMIT = 50;

export type AnnouncementDto = {
  id: number;
  title: string;
  body: string;
  createdAt: string;
};
export type LeaderAnnouncementDto = AnnouncementDto & { read: boolean };
export type StaffAnnouncementDto = AnnouncementDto & { createdByName: string };

// Trim, collapse runs of blank lines, enforce limits. Returns an error string or the clean values.
export function cleanAnnouncement(title: unknown, body: unknown): { title: string; body: string } | { error: string } {
  const t = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  const b = typeof body === 'string' ? body.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  if (!t) return { error: 'Title is required.' };
  if (t.length > ANNOUNCEMENT_TITLE_MAX) return { error: `Title is too long (max ${ANNOUNCEMENT_TITLE_MAX} characters).` };
  if (!b) return { error: 'Message is required.' };
  if (b.length > ANNOUNCEMENT_BODY_MAX) return { error: `Message is too long (max ${ANNOUNCEMENT_BODY_MAX} characters).` };
  return { title: t, body: b };
}
