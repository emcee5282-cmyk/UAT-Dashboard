@AGENTS.md

# Operations Dashboard — Claude Context

## Project Info
- Location: C:\Users\ejboy\Desktop\dashbaord_project
- Live site: https://mcwpay062026.com (self-hosted VPS; see scripts/DEPLOY.md). Vercel is no longer used.
- Tech stack: Next.js 16, TypeScript, Tailwind CSS v4, Postgres (Drizzle), GitHub; hosted on a VPS (mcwpay062026.com)
- Font: Inter (next/font/google) — NEVER use font-mono anywhere

## Pages
- / → Cash Out Wallets — app/page.tsx
- /summary → Opening Balance — app/summary/page.tsx
- /agentbal → Agent Balance — app/agentbal/page.tsx
- /stlm → Settlement — app/stlm/page.tsx
- /topup → Top Up — app/topup/page.tsx
- Sidebar: app/components/Sidebar.tsx
- Shared utils: app/lib/format.ts (rawVal, fmtNum, displayNum)
- Fetch errors: app/lib/errors.ts (classifyFetchError, assertAllOk) + app/components/ConnectionErrorState.tsx — every fetching page (all Cashout + built-out /sendmoney/*) uses these instead of a hand-rolled error box. Reuse for any new fetching page.

## API Routes (Google Sheets CSV proxy)
- /api/sheet → Dashboard data, scoped `Dashboard Overview!A1:H6` (Cashout's block only — unscoped fetch would blend in Send Money's rows, see /sendmoney note)
- /api/opening → Opening Balance
- /api/agentbal → Agent Balance
- /api/stlm → **Legacy, superseded** by /api/agstlmtopup. Safe to remove once confirmed unused.
- /api/agstlmtopup → Cashout's Settlement + Top Up ("AG BD STLM + TOPUP")
- /api/sendmoney/opening → reads "Opening AG" cols L:O — separate ~9,983-row roster, not related row-by-row to Cashout's
- /api/sendmoney/balances → reads "SSP PS BalanceLimit", lines up column-for-column with Cashout's "SSP AG BalanceLimit" from index 4 on (no leading "Reference" col)
- /api/sendmoney/stlmtopup → "PS BD STLM + TOPUP"
- /api/sendmoney/sheet → Send Money Dashboard, scoped `Dashboard Overview!A8:H13` (same tab as /api/sheet, different row block)

## Cashout Settlement + Top Up (app/stlm, app/topup, app/agentbal, app/transfer-queue, app/lib/transferQueueCount.ts)
- All read "AG BD STLM + TOPUP" via /api/agstlmtopup. Cols B-F = Top Up (To Agent/Amount/Date/Wallet/Type, **positive**, Type "BUNDLE TRANSFER"); cols H-L = Settlement (same fields, **negative** — abs() before use, Type "INTERNAL TRANSFER"); cols Q-AA = last-month archive, unused. Type labels are the opposite pairing from Send Money's equivalent sheet — the two sheets share no labeling convention.
- Header row mislabels cols D/E as "Wallet"/"Date" — actual order is Date then Wallet; code reads by data pattern, not header text.
- Brand is not a column here (removed by user) — resolved by cross-referencing the bare agent code against "SSP AG BalanceLimit" (same computeBrand/resolveBrand logic as Agent Balance page).
- "To Agent" sometimes carries a trailing "-<brand>" suffix (e.g. "KONAN001-M1") — `stripBrandSuffix()` strips it for display/lookup keys; the suffix itself is never trusted as brand, brand is always re-resolved from SSP AG BalanceLimit.

## Send Money (multi-product)
- Product switcher in sidebar (indigo=Cashout, teal=Send Money), routes under /sendmoney/*, mapped via app/lib/productRoutes.ts.
- **/sendmoney/opening is the design reference** for every future Send Money page — match its patterns, don't reinvent. Structural duplicate of Cashout's Opening page: legacy compact table style, Accounts-count pill + search (no KPI cards), single Filter button = column visibility only, per-column dropdown filters in Brand/Leader headers, only Agent Name/Opening Bal/SDP sortable, page-counter pagination, 50 rows/page, mobile card list, sticky header, skeleton re-shown every refresh (page-scoped override of the app-wide first-load-only rule), Export respects visibility. Deviations: teal accent via --product-accent, 600ms min-spin on Refresh. Nullable Opening Bal/SDP (blank≠0) is Send Money's own data model.
- googleapis + google-auth-library version override in package.json: stable (c0c1bca), not an open issue.
- /api/sendmoney/stlmtopup reads "PS BD STLM + TOPUP": cols B-F = Top Up (positive, PS wallets, "INTERNAL TRANSFER"); cols H-L = Settlement (negative→abs(), BD wallets, "BUNDLE TRANSFER"); cols Q-AA archive, unused. Feeds /balances, /settlement, /transfer-queue.
- **/sendmoney/balances** duplicates Agent Balance. Sources: "Opening AG" L-O (roster/SDP/Opening/Leader), "SSP PS BalanceLimit" (wallet activity), stlmtopup (Settlement+TopUp). Diffs from Cashout: no SDP-exclusion list; Type read from wallet-name suffix not Bank field (every shop solo; suffixes always NG/RK/UP/BK); brand includes 'SH'. Cutoff-date filtering (col I) same as Cashout — a total can legitimately show 0, not a bug.
- **Send Money Total DP / Total WD (Balance tab)** come ONLY from the raw Deposit (DP) / Payout (WD) transaction exports, never the Balance Limit file. Upload modal asks Balance Limit / Deposit (DP) / Withdrawal (WD) first (BalanceUploadKindPicker; DP/WD = BulkImportModal `estimateVariant="balanceTotals"`, same parsing as Estimated Balance but counts the CURRENT business day). Latest upload per kind lives in `balance_txn_wallet_sums` (migration 0050), applied onto agent_wallets.total_dp/total_wd + total_dp_count/total_wd_count by app/lib/services/balanceTxnService.ts, and re-applied after every Balance Limit upload (a never-uploaded side keeps its previous values). No auto-reset — values stay until the next upload. Balance page shows DP Count / WD Count next to the totals. Cashout unchanged.
- **Send Money Min DP (Balance tab, column after Shop Name)** comes from Upload > "Manage Accounts" (4th picker option, same wizard as Balance Limit): the Account-Ebanking export for CPS_G3, "Min DP Amount Limit" col; blank/N/A = 300. Matched by Account Name = agent_code; duplicate names keep the Active row; Cashout ("…AG…") rows skipped and a mostly-Cashout file rejected. Stored in `account_min_dp` (migration 0051), whole set replaced per upload; shop not in the file shows "−".
- **/sendmoney/settlement** duplicates Settlement page. Sourced from stlmtopup cols H-L, no cutoff filtering (transaction log, lists every row). Brand = wallet-name segment after first "-" (not col-M mapping).
- **/sendmoney/topup** duplicates Top Up page. Sourced from stlmtopup cols B-F. Brand = same wallet-name-segment convention (not Cashout's last-hyphen-segment, which would return the NG/RK/UP/BK suffix instead). Leader from "Opening AG" L-O.
- **/sendmoney (dashboard)** duplicates Cashout Dashboard. Data: Send Money block on the same "Dashboard Overview" tab, rows 8-13, via /api/sendmoney/sheet (`A8:H13`) — required re-scoping /api/sheet to `A1:H6` to stop Send Money's rows contaminating Cashout's Wallet Summary (same lowercase wallet-name keys). Wallet-type grouping by wallet-suffix. Actual Balance/Opening seed read as-is (manual, no live equivalent). **Bundle Transfer Trend is a standalone implementation, NOT the shared TrendChart component** — briefly wired to it, reverted per explicit user scope correction; don't re-link without being told. Sourced from stlmtopup cols H-L unioned with W-AA archive, filtered to TYPE="BUNDLE TRANSFER", grouped by literal Wallet field (nagad/rocket/upay only, no bkash). Stacked bars, Today-as-last-bar, static legend. Recharts gotcha: LabelList never fires for a series' zero-value day and renumbers `index` when it happens — match by `value` instead, attach to every bar and let each check if it's the topmost non-zero segment. Wallet Summary has 6 cols not 7 (Settlement omitted as a duplicate of Bundle Transfer's own source; `stlm` field still feeds Running Balance's math). Bundle Transfer shows native sign, neutral color.
- **/sendmoney/transfer-queue** duplicates Transfer Queue. Same sources as /balances. Ruleset genuinely differs: no DAY variant; every brand has exactly 2 groups ("{Brand} 24/7 DP+WD" / "{Brand} 24/7 WD Only"). WD Only triggers (checked in order): SDP VS Balance>50k, Discrepancy>10k, Company Balance>45k. DP+WD trigger: Company Balance<20k. 'SH' never queued. SDP VS Balance here is raw/unfloored (`computeSdpVsBalanceRaw`), unlike Agent Balance page's floored version. 87% of agents (8,671/9,983) have no SDP and fall back to full Company Balance as the gap. Shops with "BD" in the wallet name are excluded entirely (Transfer-Queue-specific only).

## Shared TrendChart component (app/components/TrendChart.tsx)
- Used ONLY by Cashout's CashGo Trend (app/page.tsx). Briefly shared with Send Money's Bundle Transfer Trend, reverted (scope over-reach) — don't re-link without explicit instruction. All colors via `var(--product-accent)`, no hardcoded hex. Root-level `components/` is dead code (orphaned `Sidebar.tsx`) — use `app/components/*`.
- Owns its own `period` (week/month) and per-series visibility state. Props: `title`, `seriesDefs` (stack/ramp order), `weekData` (6 history + Today), `monthData` (29 history + Today).
- Color ramp: single `fill="var(--product-accent)"`, `fillOpacity` stepped by series index (`[1, 0.6, 0.35]`). Today's segments get an accent `stroke` + extra `×0.55` opacity cut.
- Week: no Y-axis, every bar labeled. Month: 3-tick Y-axis (0/mid/max), only peak-day + Today labeled, dashed avg line (over historical points only, excludes partial Today). X-axis `interval="preserveStartEnd"` in month mode so Today's tick can't be skipped.
- The **last-declared series renders as the topmost stack segment** (bottom = base/touches axis), confirmed by real tooltip data — a 7x-larger first series still rendered as the larger BASE, not on top. Radius and label-host detection must target the last VISIBLE series, not the first.
- Toggling a chip is a real filter: it zeroes that series' value in the data (not remove the `<Bar>` — unmounting/remounting reorders recharts' internal stack registration, a real bug hit and fixed). Dot signal (solid/hollow) reflects today's data independent of toggle state.
- Today strip: `Today {total}` + `▲/▼ {pct}% vs 30-day avg` only (hidden if avg is 0). Per-series amounts live in the tooltip only (`—` for zero).
- Recharts gotcha: a stacked Bar's `LabelList` never fires for a zero-value day and renumbers `index` when it happens (no `payload` fallback in this version) — match the label's `value` against the data array instead of trusting `index`.

## Staff Tickets queue (app/staff/tickets, app/api/tickets/*)
- `tickets.assigned_to` (migration 0052) is the assignee — set by POST .../claim (conditional on assigned_to IS NULL → 409 for the loser), PATCH .../status → ongoing, and a staff reply's auto-claim. The 'assigned' ticket_messages row is still logged alongside it.
- Status `waiting_on_leader` is automatic now (no button): app/lib/services/ticketAutoStatusService.ts — Ongoing + last chat msg is staff + 5 min with no leader reply (anchored to the last leader msg or 'reopened' row) → Waiting (`waiting_since`); +10 min → one 'close_warning' row (leader-visible = their unread badge, `close_warning_sent_at`); +30 min → final `closed_no_response` ('auto_closed' row, leaders get "Ticket closed — no response."). Leader reply → Ongoing, timers cleared, spell banked into `waiting_accum_seconds` (queue Overdue subtracts it). Leader can Reopen (POST .../reopen). Runs as idempotent single-statement UPDATEs on every ticket GET (throttled 5s/process) AND `/api/cron/ticket-auto-status` (CRON_SECRET; needs a 1-min VPS crontab line). Leaders are served Waiting as 'ongoing' and never see LEADER_HIDDEN_KINDS rows, `assignedTo` or the waiting timers (app/lib/ticketKinds.ts).
- Detail page (migration 0053): images upload first to `ticket_attachments` (POST .../attachments, XHR progress) then send by `attachmentId`; thread JSON carries `attachmentUrl` only (`/api/tickets/attachments/<id>` or legacy `m<msgId>` for old inline base64), served `private, max-age=31536000, immutable`. Receipts: see read-state bullet below. `ticket_notes`: settlers only, author-only edit, no delete. Reassign = PATCH .../assignee ('reassigned' row, hidden from leaders). Messages/notes DELETE → 405. Spec asked for monospace IDs — uses tabular-nums instead (no font-mono rule).
- Read state is by message id (migration 0055, app/lib/ticketReadState.ts): per person `ticket_reads.last_delivered_message_id` / `last_read_message_id` (forward-only, capped at the ticket's max id — beware LEAST() ignoring NULLs); per team `tickets.staff_read_message_id` + `staff_read_by/at` (queue dot = leader msg id > team pointer; 'Seen by <name>' on the row). All written ONLY by the recipient's client via batched POST /api/tickets/ack {ticketId, delivered?, read?, opened?} — GETs never write receipts. delivered = rendered (thread, or leader list rows via useListDeliveredAck); read = newest msg on screen ~1s (bottom, tab visible); opened = staff thread loaded (settlers only). Posting / status / reject / reopen also advance the actor's pointers. /view is legacy (old tabs). Ticks: sending (outbox spinner/upload %) → ✓ stored → ✓✓ delivered → blue/Seen; failed → Retry (reuses finished upload).
- Chat send (both pages): optimistic outbox, sequential; images via app/lib/ticketImageUpload.ts — compress in browser (≤1600px, WebP 0.8 / JPEG fallback, GIF untouched), thumbnail, upload first (fail on 30s without progress or 3 min total), then post (30s). Own just-sent images render from the local blob. 'Unread messages' divider: my read pointer snapshot at open (staff with no row falls back to the team pointer), scroll to it, frozen while open; new msgs while scrolled up → '↓ New message' pill. Leader page now uses upload-first too (inline base64 path kept server-side for stale tabs only).
- Staff chat is paged (migration 0054, index ticket_messages(ticket_id,id)): GET /api/tickets/:id/messages?limit / before_id / after_id → {messages oldest→newest, has_more}, id cursors only, shared query app/lib/ticketMessagesQuery.ts (no image bytes ever selected; leader redaction in SQL). The staff page polls GET /api/tickets/:id?messages=none (ticket/readers/notes/system `events` for status history) + after_id every 4s; per-ticket cache in app/staff/tickets/threadCache.ts; the view is keyed by ticket id (remount + AbortController on switch). Prepend scroll restore relies on `overflow-anchor:none` and the older-page spinner being an overlay (an in-flow spinner caused 30px jumps). Thumbnails are made in the browser at upload (WebP ≤600px, + width/height) because the VPS gets a Windows-built bundle — no sharp. Leader page still loads the full thread.
- Chat header presence (migration 0056, app/lib/presence.ts): `users.last_active_at` — NOT account status, NOT sessions.last_active_at. Written by app/components/PresenceHeartbeat.tsx (root layout; POST /api/me/presence on visible + every 60s + final ping on hide/close, sent as a background request so it never extends the 2h idle logout), plus ticket message POST and /api/tickets/ack (20s write throttle). Online = within 2 min. Staff header shows the submitting leader's GROUP (all active leader accounts with the same leader_id; most recent wins, tooltip "Active via @username"); labels in app/lib/presenceLabel.ts. Leaders never get the field.
- Migrations 0038+ are not in drizzle-kit's tracker and snapshots stop at 0028 — `db:migrate` would re-run them all and `db:generate` stops on a rename prompt. Apply new migrations with a `scripts/_apply-*.ts` script (0052: `_apply-ticket-waiting-assigned-migration.ts`, 0053: `_apply-ticket-detail-redesign-migration.ts`, 0054: `_apply-ticket-messages-cursor-migration.ts`, 0055: `_apply-ticket-read-ids-migration.ts`, 0056: `_apply-user-presence-migration.ts`).

## Pending Balance > Stagnant Balances (app/lib/services/stagnantBalanceService.ts)
- Send Money shops at Wallet Status "Monthly Limit Reach" (all wallets logged in + computeSendMoneyWalletStatus → 'Monthly Reach Limit') are excluded entirely — page, export, Telegram.
- Main Reason "Locked Wallet - Reported by Member" (Edit Wallet Settings) → shop name red on the page and in the export. Export's last column "Remarks" = "<Main Reason>: <remark>" from wallet_status_overrides (Cashout per wallet line; unsplit line takes all its wallets' notes).

## Data source gotchas
- "Opening AG" is mirrored via IMPORTRANGE — blank cells/`#REF!` are a known link failure mode (range shift, permission lapse); check sheet-side before assuming a parsing bug.
- **`rawVal()` never returns `''` — blanks become `'-'`, which is truthy.** A roster filter like `row.agentName && row.agentName !== 'OLD'` silently passes blank rows. Fixed everywhere via `&& row.agentName !== '-'` (app/agentbal, app/page, app/summary, app/transfer-queue, app/lib/transferQueueCount.ts, app/lib/sendMoneyOpening.ts, app/sendmoney/balances, app/sendmoney/transfer-queue). Copy the 3-part version if this filter is copied again.

## Design System v2 (current standard; migrate legacy pages opportunistically)
- Font: Inter — never font-mono
- Tokens (app/globals.css `:root`/`.dark`, mapped in tailwind.config.js): `--background`, `--foreground`, `--border`, `--muted`, `--muted-foreground`
- KPI cards: `flex gap-4 mb-6`; card `bg-white rounded-xl border border-border p-5 flex-1 min-w-0`; title `text-xs text-muted-foreground font-medium mb-1`; value `text-[28px] font-bold text-foreground mb-1`; change `text-[11px] font-medium` + rose/emerald/foreground
- Table container: `bg-white rounded-xl border border-border overflow-hidden`; toolbar `px-4 py-3 border-b border-border bg-muted/20 flex items-center justify-between`
- Single "Filter" button (funnel + label) replaces per-column icons
- Header row: `border-b border-border bg-muted/10`; header cell `px-4 py-3 text-xs font-semibold text-muted-foreground whitespace-nowrap` + alignment
- Body row: `border-b border-border last:border-0 hover:bg-muted/10 transition-colors`; body cell `px-4 py-3 text-xs text-foreground whitespace-nowrap`
- Status badges: `inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-medium border` + semantic color pair
- Zero/empty: "−" (U+2212). Page title: `text-lg font-bold text-foreground`. Header controls: `text-sm border border-border rounded-lg`

- Legacy style (still used by /, /summary, /stlm, /topup): th `text-[10px] font-semibold text-slate-500 dark:text-slate-400 text-center whitespace-nowrap px-3 py-2`; td `text-[9px] text-center px-3 py-1 text-slate-700 dark:text-slate-300`; no row borders/zebra; sticky thead `sticky top-0 z-[50] bg-white dark:bg-[#2a2a2d]`; page bg `bg-[#f5f5f7] dark:bg-[#1c1c1e]`; card `bg-white dark:bg-[#2a2a2d]`; border `border-[#e5e5e7] dark:border-[#3a3a3d]`; header controls `text-[11px]`, compact `px-2 py-1.5`

## Column Colors & Orders
- Company Balance: bold, negative=rose, positive=neutral bold. Wallet/Agent Name: bold slate-900/white. Total DP: emerald. Total WD: rose. Top Up: teal. Settlement: orange. Leader: neutral. All others: neutral slate-700/300.
- STLM: Brand | Agent Name | Wallet | Amount | Remarks | Date. Top Up: Brand | Agent Name | Wallet | Amount | Type | Date. Opening Balance: Leader | Agent Name | Opening Bal. | SDP

## Agent Balance Page (/agentbal)
- Columns: Leader, Wallet Name, SDP, Opening, Total DP, Total WD, Top Up, Settlement, Company Balance, Balance Inside, Agent Withdrawal, SDP VS Balance, Wallet Status
- Master list: Opening sheet (~3,486 agents). 50 rows/page. Single Filter button (Leader/Brand/Wallet Status/Type). Separate column-visibility funnel. Export respects visibility. Sort arrows always visible on sortable columns. Default sort: Company Balance desc. Skeleton: first load only. Uses Design System v2.
- Computed: Company Balance = Opening + Total DP + Top Up − Total WD − Settlement. Balance Inside = Σ Balance where Login="Yes". Agent Withdrawal = Company Balance − Balance Inside. SDP VS Balance = Company Balance − SDP (only if positive & >30,000, abs, excluded leaders show "−"). Wallet Status from Account Status priority rules below.
- SDP VS Balance excluded leaders: AFF JAR, AIMAN, ALADDIN, JISAN, MIR, MR LEE, MUNIM, NIHJUM, NURNOBY, ONEMEN, OSMAN, MOTIN, ROSE, SAM, XYZ, SHAKIL, SHARIF, SVEN, TANVIR, ZUBAIR
- Wallet Status priority: DP+WD > (DP Only & WD Only)→DP+WD > DP Only > WD Only > Top Up (any variant)→"Top Up Acc." > Wallet With Issue > Disconnected/X Group→Disconnected > Check Account Problem→Account Problem > zero rows→No Record > else→Disconnected

## Important Rules (ALWAYS FOLLOW)
- Show summary before applying changes. Never change data logic when fixing UI. Never add auto-refresh (fetch on open + manual refresh only). Always Inter, never font-mono. Shared formatting in app/lib/format.ts. Test locally before git push. One concern at a time. Never expose phone numbers or sensitive agent data. Skeleton loader must match exact td padding (px-3 py-1) and row height.
- Phased work (plan → go → implement → verify → one commit): each new phase's plan opens with current `git status` and any unanswered questions carried from the previous phase.
- Verification reports must state HOW each item was tested (exact steps/tool) — a checkmark alone doesn't prove the interaction was exercised end-to-end (learned the hard way: chip-removal and Refresh were marked verified from transient-state checks only).
- **Token discipline**: for visual/chart debugging, dump geometry/DOM as JSON via evaluate scripts instead of screenshots; screenshots only as a last resort, tightly clipped. Don't re-read whole files at the start of a request — use Grep/offset reads; edits persist.

## Subagents (.claude/agents/) & Git Workflow
- Subagents ONLY for major tasks (security audit, deep bug investigation) — NOT for regular edits/fixes. code-reader (haiku): unfamiliar code only. code-auditor (sonnet): before major deployments only. code-checker (sonnet): after major refactors only. ui-reviewer (sonnet): full UI audit sessions only. DEFAULT: skip all subagents for routine fixes, UI changes, column updates.
- Git: edit locally → test on localhost:3000 → git add . → git commit → git push. Deploy to mcwpay062026.com with scripts/DEPLOY.md (build locally + upload + pm2 restart).
