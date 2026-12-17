// Response webhook for Missing cases: what the app POSTs back to the sender
// system when an agent answers a case, or when its countdown runs out with
// no answer (No Response). Pure — the sending lives in
// app/lib/services/missingWebhookService.ts. Format agreed with the user
// 2026-12-17 (status + reason in one field, " | " separator; No Response has
// no answeredBy / closedAt).

export type MissingWebhookCase = {
  reference: string;
  brand: string | null;
  kind: string; // 'missing' | 'video'
  method: string; // 'cashout' | 'sendmoney'
  walletType: string | null;
  leader: string;
  shopName: string;
  amount: number;
  createdAt: Date;
  answerStatus: string | null; // null = No Response
  answerReason: string | null;
  correctReference: string | null;
  remark: string | null;
  answeredAt: Date | null;
  answeredBy: string | null; // username
};

export type MissingWebhookPayload = {
  event: 'missing_case.answered' | 'missing_case.no_response';
  reference: string;
  brand: string | null;
  type: string;
  method: string;
  walletType: string | null;
  leader: string;
  shopName: string;
  amount: number;
  status: string;
  correctReference: string | null;
  remark: string | null;
  answeredBy?: string | null;
  createdAt: string;
  closedAt?: string;
  sentAt: string;
};

export function missingWebhookStatus(answerStatus: string | null, reason: string | null): string {
  if (answerStatus === 'received') return '✅ Received';
  if (answerStatus === 'not_received') return reason ? `❌ Not Received | ${reason}` : '❌ Not Received';
  return '⏰ No Response';
}

export function buildMissingWebhookPayload(c: MissingWebhookCase, sentAt: Date): MissingWebhookPayload {
  const answered = c.answerStatus === 'received' || c.answerStatus === 'not_received';
  const base = {
    reference: c.reference,
    brand: c.brand,
    type: c.kind,
    method: c.method,
    walletType: c.walletType,
    leader: c.leader,
    shopName: c.shopName,
    amount: c.amount,
    status: missingWebhookStatus(answered ? c.answerStatus : null, c.answerReason),
    correctReference: answered ? c.correctReference : null,
    remark: answered ? c.remark : null,
  };
  if (!answered) {
    return { event: 'missing_case.no_response', ...base, createdAt: c.createdAt.toISOString(), sentAt: sentAt.toISOString() };
  }
  return {
    event: 'missing_case.answered',
    ...base,
    answeredBy: c.answeredBy,
    createdAt: c.createdAt.toISOString(),
    closedAt: (c.answeredAt ?? sentAt).toISOString(),
    sentAt: sentAt.toISOString(),
  };
}
