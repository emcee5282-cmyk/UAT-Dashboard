import { NextResponse } from 'next/server';
import { updateSendMoneyWalletSettings, type MainReason, type ClosureType, type AffectedService } from '@/app/lib/walletStatus';
import { updateWalletSettingsPg } from '@/app/lib/services/walletStatusConfigService';
import { authorizeApi } from '@/app/lib/auth/guard';

// Send Money-only flag — see app/api/sendmoney/wallet-status/route.ts's
// own comment.
function isPostgresSourceEnabled(): boolean {
  return process.env.NEXT_PUBLIC_WALLET_STATUS_SOURCE_SENDMONEY === 'postgres';
}

const MAX_REMARK_LENGTH = 500;
const VALID_MAIN_REASONS: MainReason[] = ['', 'Closed by Operations', 'High Running Balance', 'Reduce as per Leader', 'Wallet Issue', 'Blocked by Wallet Office', 'Locked Wallet - Reported by Member', 'Others'];
const VALID_CLOSURE_TYPES: ClosureType[] = ['', 'Temporary Close', 'Permanent Close'];
const VALID_AFFECTED_SERVICES: AffectedService[] = ['Deposit', 'Withdrawal'];

// Single-wallet save for the unified Edit Wallet Settings modal — one
// request for all fields (Remarks, Main Reason, Closure Type, Affected
// Services, Minimum Amount Can Take). Priority, Balance Limit, and
// Schedule are NOT part of this route — the modal doesn't edit any of the
// three (Balance Limit/Daily Limit is now always the Balance Limit
// upload's own real per-wallet "DP Limit" value, and Schedule is derived
// from that same upload's own Group text — neither is staff-editable).
// Mirrors app/api/wallet-status/update-settings/route.ts exactly,
// targeting Send Money's own separated column block instead.
export async function POST(request: Request) {
  const auth = await authorizeApi(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json();
    const shopName = String(body?.shopName ?? '').trim();
    const remark = String(body?.remark ?? '').trim();
    const mainReason = String(body?.mainReason ?? '') as MainReason;
    const closureType = String(body?.closureType ?? '') as ClosureType;
    const rawAffectedServices = Array.isArray(body?.affectedServices) ? body.affectedServices : [];
    const affectedServices = rawAffectedServices.filter((s: unknown): s is AffectedService => VALID_AFFECTED_SERVICES.includes(s as AffectedService));

    const parseAmount = (raw: unknown): number | null | undefined => {
      if (raw === null || raw === undefined || raw === '') return null;
      const num = Number(raw);
      return isNaN(num) ? undefined : num;
    };
    const minimumAmountCanTake = parseAmount(body?.minimumAmountCanTake);

    if (!shopName || remark.length > MAX_REMARK_LENGTH) {
      return NextResponse.json({ error: 'Missing or invalid shopName/remark.' }, { status: 400 });
    }
    if (!VALID_MAIN_REASONS.includes(mainReason) || !VALID_CLOSURE_TYPES.includes(closureType)) {
      return NextResponse.json({ error: 'Invalid mainReason/closureType.' }, { status: 400 });
    }
    if (minimumAmountCanTake === undefined) {
      return NextResponse.json({ error: 'Invalid minimumAmountCanTake.' }, { status: 400 });
    }

    const update = { remark, mainReason, closureType, affectedServices, minimumAmountCanTake };
    const { updatedBy, updatedAt } = isPostgresSourceEnabled()
      ? await updateWalletSettingsPg('sendmoney', shopName, update)
      : await updateSendMoneyWalletSettings(shopName, update);
    return NextResponse.json({ ok: true, updatedBy, updatedAt }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error updating wallet settings';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
