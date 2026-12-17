// Ticket open hours (migration 0060) — reads/saves schedules and computes
// each agent ticket type's status NOW on the server (Manila time; the
// phone's clock never matters). Types come from AGENT_TICKET_TYPES only:
// one missing a row gets DEFAULT_HOURS (open 24/7) and shows as "New" in
// Settings; rows of types no longer in the list are ignored (kept).
import { eq } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketTypeHours, users } from '@/app/lib/db/schema';
import { AGENT_TICKET_TYPES, isAgentTicketCode, type AgentTicketCode } from '@/app/lib/agentTicketTypes';
import { DEFAULT_HOURS, closedMessage, hoursStatus, validateSchedule, type HoursSchedule, type HoursStatus } from '@/app/lib/ticketHours';

type Row = { schedule: HoursSchedule; isNew: boolean; updatedAt: Date | null; updatedByName: string | null };

async function loadRows(): Promise<Map<string, Row>> {
  const rows = await getDb()
    .select({
      ticketType: ticketTypeHours.ticketType,
      days: ticketTypeHours.days,
      open: ticketTypeHours.openTime,
      close: ticketTypeHours.closeTime,
      enabled: ticketTypeHours.enabled,
      updatedAt: ticketTypeHours.updatedAt,
      name: users.name,
      username: users.username,
    })
    .from(ticketTypeHours)
    .leftJoin(users, eq(users.id, ticketTypeHours.updatedBy));
  return new Map(
    rows.map((r) => [
      r.ticketType,
      { schedule: { days: r.days, open: r.open, close: r.close, enabled: r.enabled }, isNew: false, updatedAt: r.updatedAt, updatedByName: r.name || r.username || null },
    ])
  );
}

function rowFor(map: Map<string, Row>, code: string): Row {
  return map.get(code) ?? { schedule: DEFAULT_HOURS, isNew: true, updatedAt: null, updatedByName: null };
}

// Agent app: every type's status now (no schedule details).
export async function getAgentTypeStatuses(now = new Date()): Promise<{ code: AgentTicketCode; status: HoursStatus }[]> {
  const map = await loadRows();
  return AGENT_TICKET_TYPES.map((t) => ({ code: t.code, status: hoursStatus(rowFor(map, t.code).schedule, now) }));
}

// Settings tab: everything.
export async function getHoursSettings(now = new Date()) {
  const map = await loadRows();
  return AGENT_TICKET_TYPES.map((t) => {
    const r = rowFor(map, t.code);
    return { code: t.code, name: t.name, icon: t.icon, schedule: r.schedule, isNew: r.isNew, status: hoursStatus(r.schedule, now), updatedAt: r.updatedAt, updatedByName: r.updatedByName };
  });
}

export async function saveHours(code: string, input: Partial<HoursSchedule>, userId: number): Promise<string | null> {
  if (!isAgentTicketCode(code)) return 'Unknown ticket type';
  const err = validateSchedule(input);
  if (err) return err;
  const s = input as HoursSchedule;
  const values = { days: [...new Set(s.days)].sort(), openTime: s.open, closeTime: s.close, enabled: s.enabled, updatedAt: new Date(), updatedBy: userId };
  await getDb()
    .insert(ticketTypeHours)
    .values({ ticketType: code, ...values })
    .onConflictDoUpdate({ target: ticketTypeHours.ticketType, set: values });
  return null;
}

// Ticket submit gate: null = open (or not an agent-hours type), else the
// "Under maintenance · Will open on …" message.
export async function ticketTypeClosedMessage(code: string, now = new Date()): Promise<string | null> {
  if (!isAgentTicketCode(code)) return null;
  const [r] = await getDb()
    .select({ days: ticketTypeHours.days, open: ticketTypeHours.openTime, close: ticketTypeHours.closeTime, enabled: ticketTypeHours.enabled })
    .from(ticketTypeHours)
    .where(eq(ticketTypeHours.ticketType, code))
    .limit(1);
  const st = hoursStatus(r ?? DEFAULT_HOURS, now);
  return st.state === 'open' ? null : closedMessage(st, now);
}
