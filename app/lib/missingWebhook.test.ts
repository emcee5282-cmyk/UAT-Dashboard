// Run: npx tsx --test app/lib/missingWebhook.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMissingWebhookPayload, missingWebhookStatus, type MissingWebhookCase } from './missingWebhook';

const sentAt = new Date('2026-12-17T05:20:01.000Z');
const base: MissingWebhookCase = {
  reference: 'DLA4NKMLSK',
  brand: 'M1',
  kind: 'missing',
  method: 'cashout',
  walletType: 'nagad',
  leader: 'MIR',
  shopName: 'RIAN015',
  amount: 1000,
  createdAt: new Date('2026-12-17T05:00:00.000Z'),
  answerStatus: null,
  answerReason: null,
  correctReference: null,
  remark: null,
  answeredAt: null,
  answeredBy: null,
};
const answeredAt = new Date('2026-12-17T05:20:00.000Z');

test('status texts', () => {
  assert.equal(missingWebhookStatus('received', null), '✅ Received');
  assert.equal(missingWebhookStatus('not_received', 'Incorrect Reference'), '❌ Not Received | Incorrect Reference');
  assert.equal(missingWebhookStatus('not_received', 'No Statement / No SMS'), '❌ Not Received | No Statement / No SMS');
  assert.equal(missingWebhookStatus(null, null), '⏰ No Response');
});

test('received payload', () => {
  const p = buildMissingWebhookPayload({ ...base, answerStatus: 'received', answeredAt, answeredBy: 'mir' }, sentAt);
  assert.deepEqual(p, {
    event: 'missing_case.answered',
    reference: 'DLA4NKMLSK',
    brand: 'M1',
    type: 'missing',
    method: 'cashout',
    walletType: 'nagad',
    leader: 'MIR',
    shopName: 'RIAN015',
    amount: 1000,
    status: '✅ Received',
    correctReference: null,
    remark: null,
    answeredBy: 'mir',
    createdAt: '2026-12-17T05:00:00.000Z',
    closedAt: '2026-12-17T05:20:00.000Z',
    sentAt: '2026-12-17T05:20:01.000Z',
  });
  assert.deepEqual(Object.keys(p).slice(-4), ['answeredBy', 'createdAt', 'closedAt', 'sentAt']);
});

test('not received keeps correct reference', () => {
  const p = buildMissingWebhookPayload(
    { ...base, kind: 'video', answerStatus: 'not_received', answerReason: 'Incorrect Reference', correctReference: 'DLA4NKMLSX', answeredAt, answeredBy: 'mir' },
    sentAt
  );
  assert.equal(p.status, '❌ Not Received | Incorrect Reference');
  assert.equal(p.correctReference, 'DLA4NKMLSX');
  assert.equal(p.type, 'video');
  assert.equal('reason' in p, false);
});

test('no response has no answeredBy / closedAt', () => {
  const p = buildMissingWebhookPayload(base, sentAt);
  assert.equal(p.event, 'missing_case.no_response');
  assert.equal(p.status, '⏰ No Response');
  assert.equal('answeredBy' in p, false);
  assert.equal('closedAt' in p, false);
  assert.equal(p.correctReference, null);
  assert.equal(p.remark, null);
});
