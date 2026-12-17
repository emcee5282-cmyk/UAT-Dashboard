// Inbound: the sender system posts Missing cases here (agent app → Missing).
//
//   POST /api/integrations/missing-cases
//   Authorization: Bearer <MISSING_API_KEY>
//   Content-Type: application/json
//   { "leader": "JAVED", "brand": "M1", "shopName": "FADE014", "reference": "7777777",
//     "amount": 1000, "link": "https://…/slip.jpg",
//     "method": "cashout" | "sendmoney", "type": "missing" | "video",
//     "walletType": "nagad" | "bkash" | "rocket" | "upay" }   (required, any letter case)
//
// brand (required since migration 0071, max 20) is stored and echoed in the
// response webhook (app/lib/services/missingWebhookService.ts) — never shown
// in the app.
// Also accepts an array of up to 100 such objects (one result per item).
// The 2-hour timer starts at the moment the case is stored. A Reference is
// unique per type (migration 0069): the same reference may come once as
// "missing" and once as "video"; the same reference + same type again is
// ignored ("duplicate") — its timer is NOT restarted.
// Only the link is stored; the slip file is never downloaded by us.
//
// Not behind a session: proxy.ts lets it through only with a Bearer header
// (SECRET_API_PREFIXES) and this route checks the key itself, failing closed
// when MISSING_API_KEY is unset.
import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { newCaseTimer, syncMissingMaintenance } from '@/app/lib/services/missingTimerService';
import { leaders, missingCases } from '@/app/lib/db/schema';
import { parseMissingWalletType, type MissingKind, type MissingMethod, type MissingWalletType } from '@/app/lib/missingCases';

const MAX_BATCH = 100;

function checkAuth(request: Request): NextResponse | null {
  const key = process.env.MISSING_API_KEY;
  if (!key) return NextResponse.json({ error: 'MISSING_API_KEY not configured on the server' }, { status: 500 });
  const got = Buffer.from(request.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${key}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }
  return null;
}

type Parsed = { leader: string; brand: string; shopName: string; reference: string; amount: number; link: string; method: MissingMethod; kind: MissingKind; walletType: MissingWalletType };
type Fail = { error: string; field: string };

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const pick = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

function parseItem(raw: unknown): Parsed | Fail {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Each case must be a JSON object', field: '' };
  const o = raw as Record<string, unknown>;

  const leader = str(pick(o, 'leader', 'Leader'));
  if (!leader) return { error: 'leader is required', field: 'leader' };

  const brand = str(pick(o, 'brand', 'Brand'));
  if (!brand || brand.length > 20) return { error: 'brand is required (max 20 characters)', field: 'brand' };

  const shopName = str(pick(o, 'shopName', 'shop_name', 'Shop Name'));
  if (!shopName || shopName.length > 120) return { error: 'shopName is required (max 120 characters)', field: 'shopName' };

  const reference = str(pick(o, 'reference', 'Reference'));
  if (!reference || reference.length > 100) return { error: 'reference is required (max 100 characters)', field: 'reference' };

  const amountRaw = pick(o, 'amount', 'Amount');
  const amount = typeof amountRaw === 'number' ? amountRaw : Number(str(amountRaw).replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e12) return { error: 'amount must be a positive number', field: 'amount' };

  const link = str(pick(o, 'link', 'Link', 'proofUrl'));
  let url: URL | null = null;
  try {
    url = new URL(link);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== 'https:' || link.length > 2048) return { error: 'link must be a valid https URL (max 2048 characters)', field: 'link' };

  const m = str(pick(o, 'method', 'Method')).toLowerCase().replace(/[\s_-]+/g, '');
  const method: MissingMethod | null = m === 'cashout' ? 'cashout' : m === 'sendmoney' ? 'sendmoney' : null;
  if (!method) return { error: 'method must be "cashout" or "sendmoney"', field: 'method' };

  const t = str(pick(o, 'type', 'Type')).toLowerCase().replace(/[\s_-]+/g, '');
  const kind: MissingKind | null = t === 'missing' ? 'missing' : t === 'video' || t === 'videocase' ? 'video' : null;
  if (!kind) return { error: 'type must be "missing" or "video"', field: 'type' };

  const walletType = parseMissingWalletType(str(pick(o, 'walletType', 'wallet_type', 'Wallet Type', 'wallet', 'Wallet')));
  if (!walletType) return { error: 'walletType must be "nagad", "bkash", "rocket" or "upay"', field: 'walletType' };

  return { leader, brand, shopName, reference, amount, link, method, kind, walletType };
}

type Result = { reference: string; status: 'created' | 'duplicate'; id: number } | ({ reference: string; status: 'rejected' } & Fail);

export async function POST(request: Request) {
  const authError = checkAuth(request);
  if (authError) return authError;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const batch = Array.isArray(body);
  const items = batch ? (body as unknown[]) : [body];
  if (items.length === 0) return NextResponse.json({ error: 'No cases in the body' }, { status: 400 });
  if (items.length > MAX_BATCH) return NextResponse.json({ error: `At most ${MAX_BATCH} cases per request` }, { status: 400 });

  const db = getDb();
  // Leader names → ids, case-insensitive ("javed" = "JAVED").
  const leaderRows = await db.select({ id: leaders.id, name: leaders.name }).from(leaders);
  const leaderId = new Map(leaderRows.map((l) => [l.name.trim().toUpperCase(), l.id]));

  // Countdown (Settings → Agent App → Missing): length per case type, frozen
  // from the start if its wallet is under maintenance right now.
  await syncMissingMaintenance();

  const results: Result[] = [];
  for (const raw of items) {
    const p = parseItem(raw);
    const refForReport = raw && typeof raw === 'object' ? str((raw as Record<string, unknown>).reference) : '';
    if ('error' in p) {
      results.push({ reference: refForReport, status: 'rejected', ...p });
      continue;
    }
    const lid = leaderId.get(p.leader.toUpperCase());
    if (!lid) {
      results.push({ reference: p.reference, status: 'rejected', error: `Unknown leader "${p.leader}"`, field: 'leader' });
      continue;
    }
    const timer = await newCaseTimer(p.kind, p.walletType);
    const createdAt = new Date();
    const inserted = await db
      .insert(missingCases)
      .values({
        leaderId: lid,
        brand: p.brand,
        shopName: p.shopName,
        reference: p.reference,
        amount: p.amount.toFixed(2),
        method: p.method,
        kind: p.kind,
        walletType: p.walletType,
        proofUrl: p.link,
        createdAt,
        windowMs: timer.windowMs,
        pausedSince: timer.paused ? createdAt : null,
      })
      .onConflictDoNothing({ target: [missingCases.reference, missingCases.kind] })
      .returning({ id: missingCases.id });
    if (inserted.length) {
      results.push({ reference: p.reference, status: 'created', id: inserted[0].id });
    } else {
      const existing = await db.select({ id: missingCases.id }).from(missingCases).where(sql`${missingCases.reference} = ${p.reference} and ${missingCases.kind} = ${p.kind}`).limit(1);
      results.push({ reference: p.reference, status: 'duplicate', id: existing[0]?.id ?? 0 });
    }
  }

  if (!batch) {
    const r = results[0];
    const code = r.status === 'created' ? 201 : r.status === 'duplicate' ? 200 : r.status === 'rejected' && r.field === 'leader' ? 422 : 400;
    return NextResponse.json(r, { status: code });
  }
  return NextResponse.json({ results }, { status: 200 });
}
