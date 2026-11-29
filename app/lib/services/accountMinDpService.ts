// Send Money Balance tab "Manage Accounts" upload — stores each account's
// Min DP (see app/lib/accountMinDpParser.ts for the file rules) and serves
// it to getAgentBalances (balanceService.ts reads the table itself), matched
// by Account Name = agents.agent_code.
import { eq, and, inArray, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import * as schema from '../db/schema';
import { formatUploadTimestamp } from '../estimatedOpening';
import { isSendMoneyAccountName } from '../accountMinDpParser';
import { invalidateBalanceCache } from './balanceService';

type Product = 'cashout' | 'sendmoney';

export type AccountMinDpLastImport = { fileName: string; accountCount: number; importedAt: string; importedBy: string };

function isAccount(x: unknown): x is { name: string; minDp: number } {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return typeof o.name === 'string' && o.name.trim() !== '' && typeof o.minDp === 'number' && Number.isFinite(o.minDp) && o.minDp >= 0;
}

export async function getAccountMinDpLastImport(product: Product): Promise<AccountMinDpLastImport | null> {
  const [row] = await getDb()
    .select({
      fileName: sql<string | null>`max(${schema.accountMinDp.fileName})`,
      uploadedBy: sql<string | null>`max(${schema.accountMinDp.uploadedBy})`,
      uploadedAt: sql<string | null>`max(${schema.accountMinDp.uploadedAt})`,
      count: sql<number>`count(*)::int`,
    })
    .from(schema.accountMinDp)
    .where(eq(schema.accountMinDp.product, product));
  if (!row || !row.uploadedAt) return null;
  return {
    fileName: row.fileName ?? '',
    accountCount: row.count,
    importedAt: formatUploadTimestamp(new Date(row.uploadedAt)),
    importedBy: row.uploadedBy ?? '',
  };
}

// Replaces the product's whole Min DP set with this upload's. Returns how
// many accounts were saved and how many of them match a Balance tab shop.
export async function importAccountMinDp(
  product: Product,
  accounts: unknown,
  fileName: string,
  uploadedBy: string
): Promise<{ savedCount: number; matchedCount: number; unmatchedCount: number; importedAt: string }> {
  if (!Array.isArray(accounts) || !accounts.every(isAccount)) throw new Error('Invalid upload data.');
  const list = accounts.map((a) => ({ name: a.name.trim(), minDp: a.minDp }));
  if (list.length === 0) throw new Error('No Send Money accounts found in this file.');
  if (product === 'sendmoney' && list.filter((a) => isSendMoneyAccountName(a.name)).length < list.length / 2) {
    throw new Error('Upload rejected: this doesn\'t look like a Send Money account file.');
  }
  const unique = new Map<string, number>();
  for (const a of list) if (!unique.has(a.name)) unique.set(a.name, a.minDp);

  const uploadedAt = new Date();
  const db = getDb();
  await db.transaction(async (tx) => {
    await tx.delete(schema.accountMinDp).where(eq(schema.accountMinDp.product, product));
    const rows = Array.from(unique.entries()).map(([accountName, minDp]) => ({
      product, accountName, minDp: minDp.toFixed(2), fileName, uploadedBy, uploadedAt,
    }));
    for (let i = 0; i < rows.length; i += 1000) {
      await tx.insert(schema.accountMinDp).values(rows.slice(i, i + 1000));
    }
  });

  const names = Array.from(unique.keys());
  let matchedCount = 0;
  for (let i = 0; i < names.length; i += 1000) {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.agents)
      .where(and(eq(schema.agents.product, product), inArray(schema.agents.agentCode, names.slice(i, i + 1000))));
    matchedCount += r?.n ?? 0;
  }

  invalidateBalanceCache();
  return { savedCount: unique.size, matchedCount, unmatchedCount: unique.size - matchedCount, importedAt: formatUploadTimestamp(uploadedAt) };
}
