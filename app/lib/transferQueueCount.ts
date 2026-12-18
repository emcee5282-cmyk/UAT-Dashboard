// Sidebar badge counts for both Transfer Queue pages. The server
// (/api/v2/transfer-queue, transferQueueService.ts) applies the rules saved
// on Settings → Transfer Queue Settings — the only source; no Google Sheet.
// countOnly: the server sends just the number, not every row.

export const BRAND_CODES = ['M1', 'M2', 'B1', 'B2', 'B3', 'B4', 'B5', 'K1', 'J1', 'T1', 'F1'];

async function fetchCount(product: 'cashout' | 'sendmoney'): Promise<number> {
  const res = await fetch(`/api/v2/transfer-queue?product=${product}&countOnly=1&t=${Date.now()}`);
  if (!res.ok) throw new Error('Failed to fetch Transfer Queue count');
  const data: { count: number } = await res.json();
  return data.count;
}

export function fetchTransferQueueCount(): Promise<number> {
  return fetchCount('cashout');
}

export function fetchSendMoneyTransferQueueCount(): Promise<number> {
  return fetchCount('sendmoney');
}
