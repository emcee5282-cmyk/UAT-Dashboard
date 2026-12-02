// Agent app ticket ID: "#" + id zero-padded to at least 2 digits
// (#01, #09, #12, #123). One formatter for the list, detail, success
// screen and notifications. Same number as staff's "TCK-<id>".
export function formatTicketId(id: number | string): string {
  return '#' + String(id).padStart(2, '0');
}
