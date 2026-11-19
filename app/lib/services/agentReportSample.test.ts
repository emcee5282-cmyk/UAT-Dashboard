// Run: npx tsx --test app/lib/services/agentReportSample.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToBucket, emptyBucket } from './agentReportSample';

test('Top Up types → INTERNAL IN / ADJUSTMENT (+) / SDP REFUND (−)', () => {
  const b = emptyBucket();
  addToBucket(b, 'topup', 'Internal Transfer In', 100);
  addToBucket(b, 'topup', 'BUNDLE TRANSFER IN', 10);
  addToBucket(b, 'topup', 'TOPUP', 1);
  addToBucket(b, 'topup', 'Adjustment', 5);
  addToBucket(b, 'topup', 'SDP REFUND', 7);
  assert.deepEqual(b, { internalIn: 111, internalOut: 0, settlement: 0, sdpRefund: -7, specialPayment: 0, adjustment: 5 });
});

test('Settlement remarks → INTERNAL OUT / SPECIAL PAYMENT / ADJUSTMENT (−) / SDP REFUND (+) / SETTLEMENT', () => {
  const b = emptyBucket();
  addToBucket(b, 'settlement', 'Internal Transfer Out', 100);
  addToBucket(b, 'settlement', 'SPC TL Comm', 20);
  addToBucket(b, 'settlement', 'spc', 2);
  addToBucket(b, 'settlement', 'SPC Banking Comm', 3);
  addToBucket(b, 'settlement', 'Adjustment', 4);
  addToBucket(b, 'settlement', 'SDP Refund', 9);
  addToBucket(b, 'settlement', 'Settlement', 50);
  addToBucket(b, 'settlement', 'STLM To MC', 5);
  addToBucket(b, 'settlement', 'Bundle Transfer Out', 6);
  addToBucket(b, 'settlement', null, 1);
  assert.deepEqual(b, { internalIn: 0, internalOut: 100, settlement: 62, sdpRefund: 9, specialPayment: 25, adjustment: -4 });
});
