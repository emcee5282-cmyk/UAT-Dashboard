import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '@/app/lib/db/client';
import { agents, leaders, ticketFiles, ticketMessages, ticketReads, tickets, users } from '@/app/lib/db/schema';
import { NEW_ACCOUNT_TEMPLATE_FROM, checkNewAccountFile, formatSubmittedAccounts, formatSubmittedReplacement, newAccountFileError, type AccountEntry } from '@/app/lib/newAccountTemplate';
import { ackTicketRead } from '@/app/lib/ticketReadState';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope, type AgentScope } from '@/app/lib/auth/agentScope';
import { can, canSettleTicket, queueTitlesFor } from '@/app/lib/auth/permissions';
import { classifyTicketPriority, concernNeedsDetails } from '@/app/lib/ticketPriorityClassifier';
import { REQUEST_TITLES, REQUEST_WALLETS, isRequestTitle, parseRequestAmount } from '@/app/lib/leaderRequests';
import { CLOSED_TICKET_STATUSES, LEADER_HIDDEN_KINDS, leaderFacingMessageText, leaderFacingStatus } from '@/app/lib/ticketKinds';
import { sweepTicketAutoStatus } from '@/app/lib/services/ticketAutoStatusService';
import { isPagingRequest, leaderTicketsPage } from '@/app/lib/leaderTicketsPage';
import { ticketTypeClosedMessage } from '@/app/lib/services/ticketHoursService';

const PRIORITY_RANK = { urgent: 0, moderate: 1, normal: 2 } as const;

type TicketStatus = (typeof tickets.$inferSelect)['status'];
const VALID_STATUSES: TicketStatus[] = ['pending', 'ongoing', 'waiting_on_leader', 'settled', 'rejected', 'closed_no_response'];
const CLOSED_STATUSES: readonly TicketStatus[] = CLOSED_TICKET_STATUSES;

// Second join onto users for tickets.assigned_to (the first is the submitter).
const assignee = alias(users, 'assignee');
// Third join: tickets.staff_read_by — the queue's "Seen by <name>".
const teamReader = alias(users, 'team_reader');

type CreateTicketBody = {
  title?: string;
  issueType?: string;
  agentIds?: number[];
  shopIds?: number[];
  dailyLimit?: string | number;
  amount?: string | number;
  wallet?: string;
  limitDuration?: string;
  numShops?: string | number;
  details?: string;
  // Adding new account, 6+ shops: the filled-in template (base64 bytes).
  shopsFile?: { name?: string; data?: string };
};

const VALID_TITLES = ['agent_concern', 'shop_replacement', 'adding_new_account', ...REQUEST_TITLES];
// Shop replacement reasons (agent app New ticket form).
const SHOP_REPLACEMENT_REASONS = ['eWallet issue', 'Agent request'] as const;
const VALID_DURATIONS = ['day_shift', '24_hours'];

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

// The ticket's "submitted data" record (Adding new account 6+ file / Shop
// replacement): a system note, kind 'submitted_data', visible to both
// sides and kept after the uploaded file is wiped. Never holds a PIN.
async function addSubmittedRecord(tx: Tx, ticketId: number, leaderUserId: number, text: string): Promise<number> {
  const [m] = await tx
    .insert(ticketMessages)
    .values({ ticketId, senderId: leaderUserId, senderRole: 'system', kind: 'submitted_data', message: text })
    .returning({ id: ticketMessages.id });
  return m.id;
}

// The leader's own record isn't news to them — no unread badge on the
// ticket they just raised. After commit (ackTicketRead uses its own
// connection and caps at the ticket's committed max id).
async function markOwnNoteRead(ticketId: number, userId: number, noteId: number | null) {
  if (noteId != null) await ackTicketRead({ ticketId, userId, side: 'leader', delivered: noteId, read: noteId });
}

// Confirms every id actually belongs to this leader's own agent pool before
// it can land in a ticket — agentIds/shopIds are plain integer[] columns
// with no real FK constraint possible on an array, so this app-layer check
// is the only thing standing between a leader and referencing someone
// else's agents.
// A sub agent (getAgentScope) is additionally held to its own families.
async function idsBelongToLeader(ids: number[], scope: AgentScope): Promise<boolean> {
  if (ids.length === 0) return true;
  const db = getDb();
  const rows = await db
    .select({ id: agents.id, code: agents.agentCode })
    .from(agents)
    .where(and(inArray(agents.id, ids), eq(agents.leaderId, scope.leaderId)));
  return filterByScope(scope, rows, (r) => r.code).length === ids.length;
}

// Leader's own ticket history (scoped to the logged-in user, not the
// broader leader entity — matches how ownership is checked everywhere else
// here, createdBy = session.userId) — OR the staff cross-leader queue,
// branched by permission (see app/lib/auth/permissions.ts). The queue is
// limited to the ticket types the role may view (tickets.<type>.view /
// .settle, set per role on Users → Roles). Query params (queue only):
// ?status=<status> to filter, ?sort=unread to surface unread-from-leader
// tickets first.
export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  // Auto Waiting on leader / warning / close (throttled; see
  // ticketAutoStatusService.ts) — so the list never shows a stale status.
  await sweepTicketAutoStatus();

  const db = getDb();
  const isStaffQueue = !can(session.permissions, 'tickets.raise');
  const visibleTitles = queueTitlesFor(session.permissions);

  // Additive paging mode for the leader agent app (?limit / ?since) — see
  // app/lib/leaderTicketsPage.ts. Without those params nothing changes.
  if (!isStaffQueue && isPagingRequest(request.nextUrl.searchParams)) {
    return NextResponse.json(await leaderTicketsPage(session.userId, request.nextUrl.searchParams), { headers: { 'Cache-Control': 'no-store' } });
  }

  let rows: (typeof tickets.$inferSelect & { leaderName?: string | null; submittedByUsername?: string | null; assigneeName?: string | null; teamReaderName?: string | null })[];
  if (isStaffQueue) {
    const statusFilter = request.nextUrl.searchParams.get('status') as TicketStatus | null;
    const statusClause = statusFilter && VALID_STATUSES.includes(statusFilter) ? eq(tickets.status, statusFilter) : undefined;
    const titleClause = inArray(tickets.title, visibleTitles.length > 0 ? visibleTitles : ['__none__' as never]);
    const whereClause = and(statusClause, titleClause);
    const joined = await db
      .select({
        ticket: tickets,
        leaderName: leaders.name,
        submittedByUsername: users.username,
        assigneeName: assignee.name,
        assigneeUsername: assignee.username,
        teamReaderName: teamReader.name,
        teamReaderUsername: teamReader.username,
      })
      .from(tickets)
      .leftJoin(users, eq(tickets.createdBy, users.id))
      .leftJoin(leaders, eq(users.leaderId, leaders.id))
      .leftJoin(assignee, eq(tickets.assignedTo, assignee.id))
      .leftJoin(teamReader, eq(tickets.staffReadBy, teamReader.id))
      .where(whereClause)
      .orderBy(desc(tickets.createdAt));
    rows = joined.map((r) => ({
      ...r.ticket,
      leaderName: r.leaderName,
      submittedByUsername: r.submittedByUsername,
      assigneeName: r.ticket.assignedTo ? r.assigneeName || r.assigneeUsername : null,
      teamReaderName: r.ticket.staffReadBy ? r.teamReaderName || r.teamReaderUsername : null,
    }));
  } else {
    rows = await db.select().from(tickets).where(eq(tickets.createdBy, session.userId)).orderBy(desc(tickets.createdAt));
  }

  const ticketIds = rows.map((t) => t.id);
  // Latest message per ticket, computed in JS from an ascending-ordered
  // fetch (last write wins) rather than a DISTINCT ON query — ticket counts
  // are small enough per query that this is simpler than raw SQL here.
  // Two pointers: the latest message of any kind (the leader list's snippet)
  // and the latest person-typed one (the staff queue's unread flag and
  // activity line — a system line such as the auto-return to Ongoing,
  // logged right after a leader's reply, must not hide that reply).
  type Latest = { id: number; senderId: number; senderRole: string; createdAt: Date; message: string; kind: string | null };
  const latestByTicket = new Map<number, Latest>();
  const latestChatByTicket = new Map<number, Latest>();
  // Unread is derived from message ids (app/lib/ticketReadState.ts): the
  // newest message from the other side vs. the read pointer. Staff: newest
  // leader message; leader: newest visible message that isn't their own.
  const newestOtherIdByTicket = new Map<number, number>();
  if (ticketIds.length > 0) {
    const messages = await db
      .select({
        id: ticketMessages.id,
        ticketId: ticketMessages.ticketId,
        senderId: ticketMessages.senderId,
        senderRole: ticketMessages.senderRole,
        createdAt: ticketMessages.createdAt,
        message: ticketMessages.message,
        kind: ticketMessages.kind,
      })
      .from(ticketMessages)
      .where(inArray(ticketMessages.ticketId, ticketIds))
      .orderBy(ticketMessages.createdAt, ticketMessages.id);
    for (const m of messages) {
      if (!isStaffQueue && m.kind && LEADER_HIDDEN_KINDS.has(m.kind)) continue;
      latestByTicket.set(m.ticketId, m);
      if (m.senderRole !== 'system') latestChatByTicket.set(m.ticketId, m);
      if (isStaffQueue ? m.senderRole === 'leader' : m.senderRole !== 'leader') newestOtherIdByTicket.set(m.ticketId, Math.max(m.id, newestOtherIdByTicket.get(m.ticketId) ?? 0));
    }
  }

  // Agent / shop codes. Request tickets show their single shop's code on the
  // row; the staff queue also gets every ticket's codes so search can match.
  const codeIds = [
    ...new Set(rows.filter((t) => isStaffQueue || isRequestTitle(t.title)).flatMap((t) => [...(t.agentIds ?? []), ...(t.shopIds ?? [])])),
  ];
  const codeById = new Map(
    codeIds.length > 0
      ? (await db.select({ id: agents.id, agentCode: agents.agentCode }).from(agents).where(inArray(agents.id, codeIds))).map((a) => [a.id, a.agentCode] as const)
      : []
  );

  if (isStaffQueue) {
    let result = rows.map((t) => {
      const latest = latestByTicket.get(t.id);
      const latestChat = latestChatByTicket.get(t.id);
      // Unread (per team): a leader message newer than the team pointer,
      // which any settling staff member opening the ticket advances.
      const hasUnread = (newestOtherIdByTicket.get(t.id) ?? 0) > (t.staffReadMessageId ?? 0);
      const { teamReaderName, ...row } = t;
      return {
        ...row,
        requestShopCode: isRequestTitle(t.title) ? (codeById.get(t.shopIds?.[0] ?? -1) ?? null) : null,
        agentCodes: [...(t.agentIds ?? []), ...(t.shopIds ?? [])].map((id) => codeById.get(id) ?? String(id)),
        hasUnread,
        seenBy: t.staffReadBy && t.staffReadAt ? { name: teamReaderName ?? 'Staff', at: t.staffReadAt } : null,
        canSettle: canSettleTicket(session.permissions, t.title),
        lastMessageAt: latest?.createdAt ?? null,
        lastMessageText: latest?.message ?? null,
        lastMessageSenderRole: latest?.senderRole ?? null,
        // The row's "last activity" line: the latest chat message (leader or
        // staff), else null → "Submitted · no reply yet" / claim info.
        lastActivity: latestChat ? { type: latestChat.senderRole as 'leader' | 'staff', at: latestChat.createdAt, senderId: latestChat.senderId } : null,
      };
    });

    const sortParam = request.nextUrl.searchParams.get('sort');
    if (sortParam === 'unread') {
      result = [...result].sort((a, b) => {
        if (a.hasUnread !== b.hasUnread) return a.hasUnread ? -1 : 1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
    } else {
      // Default queue order: open tickets first — urgent, then moderate,
      // then normal, oldest first within each — then closed (settled /
      // rejected) tickets, newest first.
      result = [...result].sort((a, b) => {
        const aClosed = CLOSED_STATUSES.includes(a.status);
        const bClosed = CLOSED_STATUSES.includes(b.status);
        if (aClosed !== bClosed) return aClosed ? 1 : -1;
        const age = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (aClosed) return -age;
        const rankDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        return rankDiff !== 0 ? rankDiff : age;
      });
    }
    return NextResponse.json({ tickets: result, meId: session.userId }, { headers: { 'Cache-Control': 'no-store' } });
  }

  // Leader's own read pointers (delivered is acked by the list page itself
  // after it renders — POST /api/tickets/ack — never written by this GET).
  const myReads = new Map(
    ticketIds.length > 0
      ? (
          await db
            .select({ ticketId: ticketReads.ticketId, readId: ticketReads.lastReadMessageId })
            .from(ticketReads)
            .where(and(eq(ticketReads.userId, session.userId), inArray(ticketReads.ticketId, ticketIds)))
        ).map((r) => [r.ticketId, r.readId ?? 0] as const)
      : []
  );


  // Leader view: unread if the newest message wasn't the leader's own and
  // arrived after their last view. A leader must never learn who claimed
  // their ticket (same redaction as GET /api/tickets/:id) — assignedTo is
  // dropped and the 'assigned' snippet is genericised. Waiting on leader is
  // served as Ongoing (see app/lib/ticketKinds.ts).
  const result = rows.map((t) => {
    const latest = latestByTicket.get(t.id);
    const hasUnread = (newestOtherIdByTicket.get(t.id) ?? 0) > (myReads.get(t.id) ?? 0);
    const lastMessageText = latest ? leaderFacingMessageText(latest.kind, latest.message) : null;
    // Waiting timers would reveal the hidden Waiting on leader status.
    const { assignedTo, waitingSince, closeWarningSentAt, waitingAccumSeconds, staffReadBy, staffReadAt, staffReadMessageId, replyUrgentBy, ...leaderSafe } = t;
    void replyUrgentBy;
    void staffReadBy;
    void staffReadAt;
    void staffReadMessageId;
    void assignedTo;
    void waitingSince;
    void closeWarningSentAt;
    void waitingAccumSeconds;
    return {
      ...leaderSafe,
      status: leaderFacingStatus(t.status),
      requestShopCode: isRequestTitle(t.title) ? (codeById.get(t.shopIds?.[0] ?? -1) ?? null) : null,
      hasUnread,
      lastMessageAt: latest?.createdAt ?? null,
      // Newest message this list shows — acked as delivered once rendered.
      lastMessageId: latest?.id ?? null,
      lastMessageText,
      lastMessageSenderRole: latest?.senderRole ?? null,
    };
  });

  return NextResponse.json({ tickets: result }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const scope = getAgentScope(session);
  if (!scope) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: CreateTicketBody;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const title = body.title ?? '';
  if (!VALID_TITLES.includes(title)) {
    return NextResponse.json({ error: 'A valid ticket title is required.' }, { status: 400 });
  }
  // Open hours (Settings → Agent App): a closed type can't be submitted —
  // checked here at submit time, so a form opened before closing is refused
  // too. Same "Under maintenance · Will open on …" wording the app shows.
  const closedMsg = await ticketTypeClosedMessage(title);
  if (closedMsg) return NextResponse.json({ error: closedMsg, code: 'ticket_type_closed' }, { status: 409 });

  const details = (body.details ?? '').toString().trim().slice(0, 500) || null;

  if (title === 'agent_concern') {
    const issueType = (body.issueType ?? '').toString().trim();
    const agentIds = Array.isArray(body.agentIds) ? body.agentIds.filter((n) => Number.isInteger(n)) : [];
    if (!issueType) {
      return NextResponse.json({ error: 'Issue type is required.' }, { status: 400 });
    }
    if (agentIds.length === 0) {
      return NextResponse.json({ error: 'At least one agent ID is required.' }, { status: 400 });
    }
    if (!(await idsBelongToLeader(agentIds, scope))) {
      return NextResponse.json({ error: 'One or more agent IDs are not in your roster.' }, { status: 403 });
    }
    if (concernNeedsDetails(issueType) && !details) {
      return NextResponse.json({ error: 'Details are required for this issue type.' }, { status: 400 });
    }

    const db = getDb();
    const priority = classifyTicketPriority(title, issueType);
    const [created] = await db
      .insert(tickets)
      .values({ title, issueType, agentIds, details, priority, prioritySource: 'rule', createdBy: session.userId })
      .returning();
    return NextResponse.json({ ticket: created }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (title === 'shop_replacement') {
    const shopIds = Array.isArray(body.shopIds) ? body.shopIds.filter((n) => Number.isInteger(n)) : [];
    if (shopIds.length === 0) {
      return NextResponse.json({ error: 'At least one shop is required.' }, { status: 400 });
    }
    if (!(await idsBelongToLeader(shopIds, scope))) {
      return NextResponse.json({ error: 'One or more shops are not in your roster.' }, { status: 403 });
    }
    // Additive: optional replacement reason (agent app makes it required),
    // stored in the existing issue_type column like Agent concern's issue.
    const reasonRaw = (body.issueType ?? '').toString().trim();
    if (reasonRaw && !(SHOP_REPLACEMENT_REASONS as readonly string[]).includes(reasonRaw)) {
      return NextResponse.json({ error: 'Invalid replacement reason.' }, { status: 400 });
    }
    const issueType = reasonRaw || null;

    const db = getDb();
    const priority = classifyTicketPriority(title, null);
    // Shop codes + line, in the order picked, for the "submitted data" note.
    const shopRows = await db.select({ id: agents.id, code: agents.agentCode, product: agents.product }).from(agents).where(inArray(agents.id, shopIds));
    const byId = new Map(shopRows.map((r) => [r.id, r]));
    let noteId: number | null = null;
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(tickets)
        .values({ title, shopIds, issueType, details, priority, prioritySource: 'rule', createdBy: session.userId })
        .returning();
      const shopsForNote = shopIds.map((id) => {
        const r = byId.get(id);
        return { code: r?.code ?? String(id), line: r?.product === 'cashout' ? ('cashout' as const) : r?.product === 'sendmoney' ? ('sendmoney' as const) : null };
      });
      noteId = await addSubmittedRecord(tx, row.id, session.userId, formatSubmittedReplacement(issueType, shopsForNote));
      return row;
    });
    await markOwnNoteRead(created.id, session.userId, noteId);
    return NextResponse.json({ ticket: created }, { headers: { 'Cache-Control': 'no-store' } });
  }

  // Top-up / settlement request (leader portal): exactly one of the leader's
  // own shops, a positive amount, and a wallet. Status-only workflow —
  // approving never writes wallet_transactions.
  if (isRequestTitle(title)) {
    const shopIds = Array.isArray(body.shopIds) ? body.shopIds.filter((n) => Number.isInteger(n)) : [];
    if (shopIds.length !== 1) {
      return NextResponse.json({ error: 'Pick exactly one shop.' }, { status: 400 });
    }
    if (!(await idsBelongToLeader(shopIds, scope))) {
      return NextResponse.json({ error: 'That shop is not in your roster.' }, { status: 403 });
    }
    const requestAmount = parseRequestAmount(body.amount);
    if (!requestAmount) {
      return NextResponse.json({ error: 'Enter a valid amount greater than 0.' }, { status: 400 });
    }
    const wallet = (body.wallet ?? '').toString().trim();
    if (!(REQUEST_WALLETS as readonly string[]).includes(wallet)) {
      return NextResponse.json({ error: 'Pick a wallet.' }, { status: 400 });
    }

    const db = getDb();
    const priority = classifyTicketPriority(title, null);
    const [created] = await db
      .insert(tickets)
      .values({ title, shopIds, requestAmount, requestWallet: wallet, details, priority, prioritySource: 'rule', createdBy: session.userId })
      .returning();
    return NextResponse.json({ ticket: created }, { headers: { 'Cache-Control': 'no-store' } });
  }

  // adding_new_account
  const dailyLimit = (body.dailyLimit ?? '').toString().trim();
  const limitDuration = (body.limitDuration ?? '').toString().trim();
  const numShopsRaw = (body.numShops ?? '').toString().trim();
  const numShops = Number(numShopsRaw);

  if (!dailyLimit || Number.isNaN(Number(dailyLimit))) {
    return NextResponse.json({ error: 'A valid daily limit is required.' }, { status: 400 });
  }
  if (!VALID_DURATIONS.includes(limitDuration)) {
    return NextResponse.json({ error: 'A valid limit duration is required.' }, { status: 400 });
  }
  if (!numShopsRaw || !Number.isInteger(numShops) || numShops <= 0) {
    return NextResponse.json({ error: 'A valid number of shops is required.' }, { status: 400 });
  }

  // 6+ shops: the filled-in template is required, and checked here again
  // (same rule as the app: header intact, data free). With a file, the shop
  // count is the file's — never the client's number.
  let file: { name: string; bytes: Buffer; rows: number; mime: string; entries: AccountEntry[] } | null = null;
  if (body.shopsFile?.data) {
    const name = (body.shopsFile.name ?? '').toString().slice(0, 200) || 'shops.xlsx';
    const bytes = Buffer.from(body.shopsFile.data.toString(), 'base64');
    const check = await checkNewAccountFile(name, new Uint8Array(bytes));
    if (!check.ok) return NextResponse.json({ error: newAccountFileError(check) }, { status: 400 });
    file = { name, bytes, rows: check.rows, entries: check.entries, mime: check.kind === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  } else if (numShops >= NEW_ACCOUNT_TEMPLATE_FROM) {
    return NextResponse.json({ error: `${NEW_ACCOUNT_TEMPLATE_FROM} or more shops need the filled-in template uploaded.` }, { status: 400 });
  }

  const db = getDb();
  const priority = classifyTicketPriority(title, null);
  let noteId: number | null = null;
  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(tickets)
      .values({
        title: title as 'adding_new_account',
        dailyLimit,
        limitDuration: limitDuration as 'day_shift' | '24_hours',
        numShops: file ? file.rows : numShops,
        details,
        priority,
        prioritySource: 'rule',
        createdBy: session.userId,
      })
      .returning();
    if (file) {
      await tx.insert(ticketFiles).values({
        ticketId: row.id,
        kind: 'new_accounts',
        fileName: file.name,
        mimeType: file.mime,
        sizeBytes: file.bytes.byteLength,
        rowCount: file.rows,
        data: file.bytes,
        uploadedBy: session.userId,
      });
      // Thread record of what was submitted (no PIN) — outlives the file,
      // which is wiped when the ticket closes.
      noteId = await addSubmittedRecord(tx, row.id, session.userId, formatSubmittedAccounts(file.entries));
    }
    return row;
  });
  await markOwnNoteRead(created.id, session.userId, noteId);
  return NextResponse.json({ ticket: created }, { headers: { 'Cache-Control': 'no-store' } });
}
