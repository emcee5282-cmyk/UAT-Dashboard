// Agent app's 3-state shop status, from the Balance page's Wallet Status
// rollup (balanceEngine.computeWalletStatus / computeSendMoneyWalletStatus).
// Mapping agreed with the user: Disconnected, Wallet With Issue and
// No Record → disconnected; Disable → disabled; every other value
// (DP + WD, DP Only, WD Only, Top Up Acc., Account Problem, Daily/Monthly
// Reach Limit) → active.
export type AgentShopStatus = 'active' | 'disconnected' | 'disabled';

export function toAgentShopStatus(walletStatus: string | null | undefined): AgentShopStatus {
  const s = (walletStatus ?? '').trim();
  if (s === 'Disable') return 'disabled';
  if (s === '' || s === 'Disconnected' || s === 'Wallet With Issue' || s === 'No Record') return 'disconnected';
  return 'active';
}

// Wallet type codes (wallet_types.code) → the design's wallet names.
const WALLET_NAME: Record<string, string> = { BKASH: 'Bkash', NAGAD: 'Nagad', ROCKET: 'Rocket', UPAY: 'UPay' };
export function walletName(code: string): string {
  return WALLET_NAME[code.toUpperCase()] ?? code;
}
