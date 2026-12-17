// One ticket-number format everywhere — agent app AND staff pages: "#" + the
// id zero-padded to at least 4 digits — 5 → #0005, 45 → #0045, 999 → #0999;
// from 10000 up it's just the number (10011 → #10011, never cut).
// Search accepts any of 45 / 0045 / #0045 (parseTicketNumber).
export const TICKET_NUMBER_DIGITS = 4;

export function padTicketNumber(id: number | string): string {
  return String(id).padStart(TICKET_NUMBER_DIGITS, '0');
}

export function formatTicketId(id: number | string): string {
  return '#' + padTicketNumber(id);
}

// "45", "0045", "#0045" → 45; anything else → null.
export function parseTicketNumber(q: string): number | null {
  const m = q.trim().match(/^#?0*(\d{1,9})$/);
  return m ? Number(m[1]) : null;
}
