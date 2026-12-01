import { NextRequest, NextResponse } from 'next/server';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { ticketMessages, tickets, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { can, canSettleTicket, effectivePermissions, normalizeRoleKey } from '@/app/lib/auth/permissions';
import { ticketForCaller } from '@/app/lib/ticketAccess';
import { CLOSED_TICKET_STATUSES, isClosedStatus } from '@/app/lib/ticketKinds';

// Reassign (the detail page's ⋯ menu). Any settler of this ticket's type
// may move it to any ACTIVE staff member who can also settle that type —
// including themselves ("Claim (assign to me)"). Blocked once final
// (Settled / Rejected / Closed – No response). Logged as a 'reassigned'
// system row ("Reassigned from A to B by C.") — hidden from leaders, shown
// in the staff thread and status history. A Pending ticket moves to Ongoing
// (same as Claim).

// Active staff who can settle `title`, by effective role permissions.
async function eligibleAssignees(title: string) {
  const rows = await getDb()
    .select({
      id: users.id,
      name: users.name,
      username: users.username,
      role: users.role,
      storedPermissions: sql<string[] | null>`(select array_agg(rp.permission) from role_permissions rp join roles r on r.id = rp.role_id where r.key = (case when ${users.role} = 'staff' then 'ops' else ${users.role} end))`,
    })
    .from(users)
    .where(eq(users.status, 'active'));
  return rows
    .filter((u) => {
      const perms = effectivePermissions(normalizeRoleKey(u.role), u.storedPermissions ?? []);
      return !can(perms, 'tickets.raise') && canSettleTicket(perms, title);
    })
    .map((u) => ({ id: u.id, name: u.name || u.username }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const access = await ticketForCaller(auth.session, Number((await params).id));
  if (!access || !access.canSettle) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(
    { assignees: await eligibleAssignees(access.ticket.title), assignedTo: access.ticket.assignedTo, meId: auth.session.userId },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const access = await ticketForCaller(session, Number((await params).id));
  if (!access || !access.canSettle) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { ticket } = access;
  if (isClosedStatus(ticket.status)) return NextResponse.json({ error: 'This ticket is closed and can’t be reassigned.' }, { status: 400 });

  let body: { userId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const targetId = Number(body.userId);
  if (!Number.isInteger(targetId)) return NextResponse.json({ error: 'Pick a staff member.' }, { status: 400 });
  if (targetId === ticket.assignedTo) return NextResponse.json({ error: 'Already assigned to that person.' }, { status: 400 });

  const eligible = await eligibleAssignees(ticket.title);
  const target = eligible.find((u) => u.id === targetId);
  if (!target) return NextResponse.json({ error: 'That person can’t handle this ticket type.' }, { status: 400 });

  const db = getDb();
  let fromName = 'Unassigned';
  if (ticket.assignedTo) {
    const [prev] = await db.select({ name: users.name, username: users.username }).from(users).where(eq(users.id, ticket.assignedTo)).limit(1);
    fromName = prev?.name || prev?.username || 'Unknown';
  }
  const [me] = await db.select({ name: users.name, username: users.username }).from(users).where(eq(users.id, session.userId)).limit(1);
  const byName = me?.name || me?.username || session.username;

  // Conditional on the assignee we read — a concurrent reassign/claim makes
  // this miss (409) instead of silently overwriting it.
  const [updated] = await db
    .update(tickets)
    .set({
      assignedTo: targetId,
      status: ticket.status === 'pending' ? 'ongoing' : ticket.status,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tickets.id, ticket.id),
        ticket.assignedTo == null ? sql`${tickets.assignedTo} IS NULL` : eq(tickets.assignedTo, ticket.assignedTo),
        notInArray(tickets.status, [...CLOSED_TICKET_STATUSES])
      )
    )
    .returning({ id: tickets.id, status: tickets.status, assignedTo: tickets.assignedTo });
  if (!updated) return NextResponse.json({ error: 'This ticket changed meanwhile — refresh and try again.' }, { status: 409 });

  const [logEntry] = await db
    .insert(ticketMessages)
    .values({
      ticketId: ticket.id,
      senderId: session.userId,
      senderRole: 'system',
      kind: 'reassigned',
      message: `Reassigned from ${fromName} to ${target.name} by ${byName}.`,
    })
    .returning();

  return NextResponse.json(
    { ticket: { ...updated, assigneeName: target.name }, message: logEntry },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
