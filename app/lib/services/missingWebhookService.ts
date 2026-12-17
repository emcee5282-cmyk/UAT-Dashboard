// Sends the Missing response webhook (payload: app/lib/missingWebhook.ts) to
// MISSING_WEBHOOK_URL (env; unset = nothing is sent, cases stay pending).
//
// When: right after an agent answers (answer route, via after()), and from
// the every-minute cron POST /api/cron/missing-webhook, which also sends No
// Response cases and retries failures. Each case is sent once: a send first
// claims the row (webhook_claimed_at, stale after 2 min), success stamps
// webhook_sent_at. A 2xx reply = delivered. Up to MAX_ATTEMPTS tries, one
// per minute, then it stops (webhook_last_error says why).
import { sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { buildMissingWebhookPayload } from '@/app/lib/missingWebhook';
import { missingNoResponseSql, syncMissingMaintenance } from '@/app/lib/services/missingTimerService';

const MAX_ATTEMPTS = 30;
const TIMEOUT_MS = 10_000;
const SWEEP_LIMIT = 100;

const webhookUrl = () => (process.env.MISSING_WEBHOOK_URL ?? '').trim();

// Closed = answered, or No Response (unanswered, not paused, deadline passed).
const closedSql = (nowIso: string) => sql`(m.answer_status is not null or ${missingNoResponseSql(nowIso, 'm')})`;

type Row = {
  id: number;
  reference: string;
  brand: string | null;
  kind: string;
  method: string;
  wallet_type: string | null;
  leader: string;
  shop_name: string;
  amount: string;
  created_at: string | Date;
  answer_status: string | null;
  answer_reason: string | null;
  correct_reference: string | null;
  remark: string | null;
  answered_at: string | Date | null;
  answered_by: string | null;
};

const toDate = (v: string | Date) => (v instanceof Date ? v : new Date(v));

// Claims, sends and records one case. Returns 'sent' | 'failed' | 'skipped'
// (not closed yet, already sent, claimed by another send, or no URL).
export async function sendMissingWebhook(id: number, now = new Date()): Promise<'sent' | 'failed' | 'skipped'> {
  const url = webhookUrl();
  if (!url) return 'skipped';
  const db = getDb();
  const nowIso = now.toISOString();
  const claimed = await db.execute(sql`
    update missing_cases m set webhook_claimed_at = now()
    where m.id = ${id} and m.webhook_sent_at is null and m.webhook_attempts < ${MAX_ATTEMPTS}
      and (m.webhook_claimed_at is null or m.webhook_claimed_at < now() - interval '2 minutes')
      and ${closedSql(nowIso)}
    returning m.id`);
  if (!claimed.rows.length) return 'skipped';

  const res = await db.execute(sql`
    select m.id, m.reference, m.brand, m.kind, m.method, m.wallet_type, l.name as leader, m.shop_name,
           m.amount, m.created_at, m.answer_status, m.answer_reason, m.correct_reference, m.remark,
           m.answered_at, u.username as answered_by
    from missing_cases m
    join leaders l on l.id = m.leader_id
    left join users u on u.id = m.answered_by
    where m.id = ${id}`);
  const r = res.rows[0] as Row | undefined;
  if (!r) return 'skipped';

  const payload = buildMissingWebhookPayload(
    {
      reference: r.reference,
      brand: r.brand,
      kind: r.kind,
      method: r.method,
      walletType: r.wallet_type,
      leader: r.leader,
      shopName: r.shop_name,
      amount: Number(r.amount),
      createdAt: toDate(r.created_at),
      answerStatus: r.answer_status,
      answerReason: r.answer_reason,
      correctReference: r.correct_reference,
      remark: r.remark,
      answeredAt: r.answered_at ? toDate(r.answered_at) : null,
      answeredBy: r.answered_by,
    },
    new Date()
  );

  let error: string | null = null;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', 'user-agent': 'MissingCasesWebhook/1.0' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) error = `HTTP ${resp.status}`;
  } catch (err) {
    error = err instanceof Error ? err.message : 'send failed';
  }

  if (error) {
    await db.execute(sql`
      update missing_cases set webhook_attempts = webhook_attempts + 1, webhook_claimed_at = null,
        webhook_last_error = ${error.slice(0, 300)}
      where id = ${id}`);
    console.error(`[MISSING_WEBHOOK_FAIL] case=${id} ref=${r.reference} ${error}`);
    return 'failed';
  }
  await db.execute(sql`
    update missing_cases set webhook_sent_at = now(), webhook_attempts = webhook_attempts + 1,
      webhook_claimed_at = null, webhook_last_error = null
    where id = ${id}`);
  return 'sent';
}

// Every closed case not yet delivered (No Response included), oldest first.
export async function runMissingWebhookSweep(now = new Date()): Promise<{ sent: number; failed: number; skipped: number; disabled?: true }> {
  if (!webhookUrl()) return { sent: 0, failed: 0, skipped: 0, disabled: true };
  // Replays wallet-maintenance pauses first so No Response is exact.
  await syncMissingMaintenance(now);
  const nowIso = now.toISOString();
  const res = await getDb().execute(sql`
    select m.id from missing_cases m
    where m.webhook_sent_at is null and m.webhook_attempts < ${MAX_ATTEMPTS}
      and (m.webhook_claimed_at is null or m.webhook_claimed_at < now() - interval '2 minutes')
      and ${closedSql(nowIso)}
    order by m.id
    limit ${SWEEP_LIMIT}`);
  const out = { sent: 0, failed: 0, skipped: 0 };
  for (const row of res.rows as { id: number }[]) {
    out[await sendMissingWebhook(Number(row.id), now)] += 1;
  }
  return out;
}
