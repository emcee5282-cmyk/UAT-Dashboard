# Operations Dashboard — Feature Inventory

*Prepared for: Internal Tools Reward Program review (Management & HR)*
*Based on a full read of the project's code as of 26 October 2026. Only features found in the code are listed.*

---

## 1. Summary

The Operations Dashboard is the company's internal control room for its cash-out and send-money business. The business runs thousands of agent shops. These shops use mobile wallets (Bkash, Nagad, Rocket, UPay) across several payment gateways and brands. Before this system, staff had to pull numbers from many spreadsheets and back-office screens, then add them up by hand. That was slow and easy to get wrong. The dashboard brings all of this into one secure website. It works out each agent's balance automatically and shows which wallets need money moved. It flags shops whose balances don't add up or haven't moved in days. It also sends ready-made report images and PDFs to each team leader's Telegram group. It also includes a support-ticket system for team leaders and a Telegram bot that approves "make-up" deposits in the back office. The bot does the routine checks and form-filling that staff used to do by hand.

---

## 2. At a glance

| Item | Count / Detail |
|---|---|
| Live screens (pages people use) | **22** (Dashboard, 12 Cashout + Send Money pages, Daily Entry, Pending Balance, Settings, 2 staff ticket screens, 3 leader ticket screens, Login) |
| Prototype / demo screens (not in use) | 8 |
| Features listed in this report | **96** (90 Done, 3 Partial, 3 Not in use) |
| Automations (things that run on their own or with one click) | **22** |
| Integrations / data sources | **10** (see Section 7) |
| Server endpoints (internal APIs) | 91 |
| Database tables | 43 (built up through 43 database change steps) |
| Products covered | 2: Cashout (SSP Line 1) and Send Money (SSP Line 2) |
| Wallet providers | Bkash, Nagad, Rocket, UPay |
| Payment gateways tracked | SSP (channels SSP AG and SSP PS), ESS, AUTOPAY, EXPAY, HKPAY, PHBPAY |
| User roles | 3: Admin, Staff, Team Leader (leaders only see the ticket area) |
| Tech stack | Next.js web app (React, TypeScript), PostgreSQL database, Google Sheets, Telegram, headless Chrome for screenshots/PDFs, Node.js bot |
| Approx. lines of code | **~83,000** (excluding one-off maintenance scripts; ~88,000 including database and style files) |
| Development history | 319 saved versions (commits) since 19 June 2026 |

---

## 3. Feature list per page / module

**Who uses it** codes: **Ops** = operations/finance staff, **Admin** = administrators, **Leader** = agent team leaders, **Settle** = settlement team, **Mgmt** = management.

### 3.1 Login & Access Control

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 1 | Secure login | Only people with an account can open the dashboard. Includes a "remember me" option. | Everyone | Sharing spreadsheet links freely | Done |
| 2 | Role-based access | Admin, Staff and Leader accounts each see only what they are allowed to see. | Everyone | Manually restricting who sees which sheet | Done |
| 3 | Leader lockdown | Team leaders can only reach the ticket area, never the financial pages. | Leader | Separate sheets per leader | Done |
| 4 | Account menu & theme | Shows who is logged in. Users can log out and switch light/dark mode. | Everyone | — | Done |

### 3.2 Dashboard (Operations Overview) — shared by both products

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 5 | Today's Insights | Shows today's Opening, Deposit, Withdrawal, Top Up, Settlement and Ending balance for Cashout and Send Money. | Ops, Mgmt | Adding up totals from several sheets each morning | Done |
| 6 | CashGo quota tracker | Progress bars show how much of each wallet's daily quota is used and how much is left. | Ops, Mgmt | Hand-calculating quota progress | Done |
| 7 | Wallet Breakdown | One tile per wallet type with its total and change. | Ops, Mgmt | Manual per-wallet summaries | Done |
| 8 | Wallet Summary table | Shows Total Deposit, Withdrawal, Top Up/Bundle, Settlement and running balance per wallet. | Ops | Building a summary sheet by hand | Done |
| 9 | Daily volume trend charts | Charts of daily CashGo volume (Cashout) and Bundle Transfer volume (Send Money) for the last week or month. | Ops, Mgmt | Making charts in Excel | Done |
| 10 | Top Performer Wallets | Ranks the wallets with the biggest gains. | Ops, Mgmt | Sorting sheets by hand | Done |
| 11 | High Volume Agents | Lists the agents with the largest activity. | Ops, Mgmt | Sorting sheets by hand | Done |
| 12 | Brand Balance / Cash In Hand | Shows cash in hand per brand, with an Excel download. | Ops, Mgmt | Brand-by-brand manual totals | Done |
| 13 | Running Balance by Brand | Shows the running balance per brand for SSP Line 1 (Cashout) and SSP Line 2 (Send Money). | Ops, Mgmt | Manual reconciliation per brand | Done |
| 14 | One-click "Send to Telegram" | Takes a picture of the key dashboard sections and posts it to the management Telegram group with a date/time caption. | Ops | Taking screenshots by hand, cropping and posting them | Done |
| 15 | Refresh button | Reloads all figures on demand. | Ops | — | Done |

### 3.3 Balance (Agent Balance) — Cashout and Send Money versions

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 16 | Automatic balance calculation | Works out each shop's Company Balance (Opening + Deposits + Top Ups − Withdrawals − Settlements). | Ops | Spreadsheet formulas maintained by hand for thousands of shops | Done |
| 17 | Balance Inside & Agent Withdrawal | Compares what the company thinks a shop holds with what is actually inside its wallets. The difference is the gap to chase. | Ops, Settle | Manual cross-checking of two data sets | Done |
| 18 | SDP vs Balance check | Flags shops whose balance is far above their security deposit (SDP). | Ops | Manual risk review | Done |
| 19 | Automatic Wallet Status | Labels each wallet DP+WD, DP Only, WD Only, Top Up Acc., Disconnected, etc. from its real login and group status. | Ops | Reading raw status codes one by one | Done |
| 20 | Upload Balance Limit file | Imports the gateway's balance-limit file with a step-by-step check. Bad rows are shown before anything is saved. | Ops | Copy-pasting the file into a spreadsheet | Done |
| 21 | Auto-create missing shops | Creates a shop record and assigns its leader when a shop shows real activity but was never on the roster. | Ops | Noticing and adding missing shops by hand | Done |
| 22 | Filters, search, sort, columns | Filter by Leader, Brand, Wallet Type and Wallet Status. Users can search, sort and choose which columns show. | Ops | Manual spreadsheet filtering | Done |
| 23 | Excel export | Downloads exactly what is on screen. | Ops, Mgmt | Copying data out by hand | Done |

### 3.4 Opening (Opening Balance) — Cashout and Send Money versions

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 24 | Shop roster | Master list of every shop with Leader, Brand, Opening Balance and Security Deposit. | Ops | Roster spreadsheet | Done |
| 25 | Bulk upload with checks | Uploads an Excel file. Wrong formats, duplicates, new shops and missing shops are flagged before saving. | Ops | Manual data entry and checking | Done |
| 26 | Add / edit / delete shops | Users can add a new shop or add a wallet to an existing brand. They can edit one row or many at once, and delete rows with a confirmation step. | Ops | Editing cells by hand | Done |
| 27 | Estimated Balance upload | Uploads the daily estimated-balance file that feeds the next day's opening figures and the "stagnant shop" tracker. | Ops | Manual carry-forward of balances | Done |
| 28 | Automatic duplicate-shop clean-up | When the same shop exists twice under slightly different names, it merges the data into the correct record. | Ops | Fixing duplicate shops one at a time by hand | Done |
| 29 | Last upload info | Shows when and by whom the last file was uploaded. | Ops | Asking around | Done |
| 30 | Filters, search, export | Leader, Brand and Wallet Type filters, search, column choice and Excel export. | Ops | — | Done |
| 31 | Copy row / delete-selected menu items | Two menu shortcuts are shown but switched off ("Coming soon"). | Ops | — | Not in use |

### 3.5 Settlement — Cashout and Send Money versions

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 32 | Settlement log | Lists every settlement (money taken back from agents) with Brand, Agent, Wallet, Amount, Remarks and Date. | Ops, Settle | Settlement spreadsheet | Done |
| 33 | Date filter | Only shows dates that actually have records. | Ops | Scrolling through sheets | Done |
| 34 | Bulk upload with validation | Excel upload with checks for wrong agent names, bad amounts, bad dates and duplicate rows. | Ops | Manual entry and double-checking | Done |
| 35 | New / edit / bulk edit / delete | Full record management, all-or-nothing saves. | Ops | Editing cells by hand | Done |
| 36 | Automatic brand lookup | Brand fills in automatically from the agent, so it can't be typed wrong. | Ops | Manual brand tagging | Done |
| 37 | Summary header, filters, export | Totals, Leader/Brand/Wallet filters, search and Excel export. | Ops, Mgmt | — | Done |

### 3.6 Top Up — Cashout and Send Money versions

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 38 | Top Up log | Lists every top-up / bundle transfer with Brand, Agent, Wallet, Amount, Type and Date. | Ops | Top Up spreadsheet | Done |
| 39 | Bulk upload with validation | Same checking process as Settlement. | Ops | Manual entry | Done |
| 40 | New / edit / bulk edit / delete | Full record management. | Ops | Editing cells by hand | Done |
| 41 | Date filter, summary, filters, export | Same tools as Settlement. | Ops | — | Done |

### 3.7 Transfer Queue — Cashout and Send Money versions

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 42 | Automatic group assignment | Decides which processing group each wallet *should* be in (e.g. "24/7 DP+WD" or "WD Only"), based on balance rules. | Ops | Staff checking every wallet against rules by hand | Done |
| 43 | "Needs moving" list | Shows only wallets whose current group is wrong, with current group, correct group and reason. | Ops | Searching for mismatches by hand | Done |
| 44 | Live count badge in menu | The side menu shows how many wallets are waiting to be moved. It refreshes every 3 minutes. | Ops | Re-checking the list manually | Done |
| 45 | Search, columns, export | Search, column choice and Excel export. | Ops | — | Done |

### 3.8 Wallet Status — Cashout and Send Money versions

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 46 | Wallet status board | One row per shop showing Deposit, Withdrawal and overall wallet status, daily limit, available limit and schedule. | Ops | Checking each wallet in the gateway | Done |
| 47 | Limit Used panel | One card per wallet type with a usage bar and status breakdown. Can switch between "deposit accounts only" and "all wallets". | Ops, Mgmt | Manual limit tracking | Done |
| 48 | Edit wallet settings | Record main reason, closure type, affected services, minimum amount, schedule override and remarks. Shows who changed it and when. | Ops | Notes in chat/sheets | Done |
| 49 | Bulk edit | Change settings for many shops at once. | Ops | Editing one by one | Done |
| 50 | Change history | Every change is logged field by field. | Ops, Admin | No audit trail before | Done |
| 51 | Filters, export selected rows | Leader/Type/Status/Schedule filters and Excel export of selected rows. | Ops | — | Done |
| 52 | Delete-selected menu item | Shown but switched off ("Coming soon"). | Ops | — | Not in use |

### 3.9 Daily Entry (Daily Transaction Entry)

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 53 | Operations ledgers | Daily entry grids per gateway (SSP Line 1, SSP Line 2, ESS, AUTOPAY, EXPAY, HKPAY, PHBPAY) and per brand: Opening, Deposit, Withdrawal, Adjustment. | Ops | Daily ledger spreadsheet | Done |
| 54 | Paste from Excel | Paste many rows at once. Numbers are formatted as you type. | Ops | Typing every cell | Done |
| 55 | Auto closing totals | Closing balance per brand/gateway is calculated automatically. | Ops | Manual formulas | Done |
| 56 | Report tab (PG balances) | Records closing balances per payment gateway and per wallet. These become the next day's opening. Shows a "catch-up" note if days were missed. | Ops | Separate closing-balance sheet | Done |
| 57 | CashGo tab | Daily/hourly CashGo entry per wallet (Bkash, Nagad), feeding the Dashboard quota and trend. | Ops | CashGo sheet | Done |
| 58 | Estimated Line 1 / Line 2 tabs | Estimated wallet breakdown per line, with opening figures worked out automatically from the latest available data. | Ops | Manual estimation | Done |
| 59 | Nightly carry-forward | Each midnight, yesterday's closing becomes today's opening automatically (see Automations). | Ops | Copying totals forward every night | Done (needs scheduler — see Section 8) |
| 60 | Download | Excel download of entered data. | Ops | — | Done |

### 3.10 Pending Balance (Monitoring)

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 61 | Discrepancy Summary | Per leader, lists shops where money is missing (positive Agent Withdrawal). Each leader expands to show their shops. Can view Cashout, Send Money or Group Total. | Ops, Mgmt | Building per-leader discrepancy lists by hand | Done |
| 62 | Unreconciled Balance | One row per leader with total company balance, balance inside and gap, for Cashout, Send Money or combined. | Ops, Settle, Mgmt | Manual reconciliation report | Done |
| 63 | Stagnant Balances | Finds shops with no withdrawals for 3+ days in a row and groups them into 3–6, 7–9, 10–14 and 15+ day buckets with balance totals. | Ops, Mgmt | Nobody tracked this before | Done |
| 64 | Excel export (each tab) | Formatted Excel export of each view. | Ops, Mgmt | Manual report building | Done |
| 65 | Send Discrepancy report to Telegram | Sends each leader their own discrepancy photos and a full-shop-list PDF in their own Telegram group. Shows a preview first. | Ops, Admin | Making and sending per-leader reports by hand | Done |
| 66 | Send Unreconciled report to Telegram | Broadcasts the unreconciled-balance report images to the settlement team's Telegram groups. Shows a preview first. | Ops, Admin | Making and posting reports by hand | Done |

### 3.11 Settings (Admin)

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 67 | Transfer Queue rules | Admins change the balance thresholds that decide wallet groups, without a programmer. | Admin | Asking IT to change formulas | Done |
| 68 | Bundle settings & mode | Controls bundle-transfer settings and the queue mode. | Admin | — | Done |
| 69 | Linked accounts | Links accounts that should be treated together in the queue. | Admin | — | Done |
| 70 | Rule change history | Records every rule change with who and when. | Admin | No audit trail before | Done |
| 71 | Discrepancy TG setup | Map each leader to their Telegram group(s), set the bot token and the alert thresholds (default 20,000 Cashout / 10,000 Send Money). | Admin | — | Done |
| 72 | Unreconciled TG setup | List the Telegram groups that receive the unreconciled broadcast. | Admin | — | Done |

### 3.12 Support Tickets (Leaders ↔ Staff)

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 73 | Create ticket (mobile-friendly) | Leaders raise a ticket: Adding new account, Agent concern or Shop replacement. They pick agents/shops from their own roster only. | Leader | Requests lost in chat groups | Done |
| 74 | English / Bangla toggle | Ticket screens can switch language for leaders. | Leader | — | Done |
| 75 | Automatic priority | Tickets mentioning words like "blocked", "frozen", "hacked" or "negative balance" are marked Urgent. "Delay" or "stuck" are marked Moderate. | Staff | Staff reading and triaging every request | Done |
| 76 | Staff ticket queue | Table of all tickets, filterable by status (Pending / Ongoing / Settled / Rejected), with unread tickets shown first. | Staff, Admin | Tracking requests in chat | Done |
| 77 | Chat thread per ticket | Messenger-style conversation between leader and staff, with photo attachments. | Leader, Staff | Scattered chat messages | Done |
| 78 | Workflow rules | A staff reply moves a ticket from Pending to Ongoing automatically. "Settled" needs confirmation and locks the ticket. Status changes are logged in the thread. | Staff | Manual status tracking | Done |
| 79 | Reject with reason | Staff can reject a ticket. | Staff | — | Done |
| 80 | Live updates | Ticket lists refresh every 9 seconds and open chats every 4.5 seconds. Updates pause when the tab is hidden. | Leader, Staff | Refreshing manually | Done |
| 81 | Document attachments | Users can pick a document, but it is not saved yet (only photos are saved). | Leader, Staff | — | Partial |

### 3.13 Approve Deposit Bot (Telegram → back office)

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 82 | Telegram-triggered approval | A user posts RefCode, Amount and Transaction ID in a Telegram group. The bot does the rest. | Ops | Staff logging into the back office for each request | Done (separate program; confirm it is running) |
| 83 | Automatic checks | The bot searches the SBO back office by RefCode and Transaction ID. It skips deposits that are already approved and reports ones it can't find. | Ops | Manual searching | Done |
| 84 | Automatic "make-up deposit" | Fills in and submits the back-office make-up deposit form, then confirms it was approved. | Ops | Manual form filling | Done |
| 85 | Clear replies | Replies ✅ Approved / ⏭️ Already approved / ❌ Not found / ❌ Failed (with the back-office reason). | Ops | Staff typing back results | Done |
| 86 | Security controls | Only approved chats can use it, a secret key is required, and a test ("dry-run") mode is available. | Admin | — | Done |
| 87 | Audit log & webhook | Every request is written to a log file. It can also notify another system after each approval. | Admin | No record before | Done |
| 88 | Direct HTTP trigger | Lets other bots send approval requests directly (Telegram blocks bot-to-bot messages). | Ops | — | Done |

### 3.14 Behind-the-scenes data services

| # | Feature | What it does | Who uses it | Manual work it replaces | Status |
|---|---|---|---|---|---|
| 89 | Central database | All balances, uploads, settings, tickets and logs live in one database. Spreadsheets are no longer the only record. | All | Many separate spreadsheets | Done |
| 90 | Sheets → database sync | Copies data from Google Sheets into the database in "fast" and "slow" groups. Repeated runs never create duplicates. | System | Manual copying | Partial (production schedule to be confirmed) |
| 91 | Sheets fallback mode | Some pages can still read straight from Google Sheets if switched over. | System | — | Partial (switch-over setting) |
| 92 | Reconciliation checker | A tool that compares every agent's balance in Sheets vs the database and reports differences. | Admin/IT | Manual spot checks | Done (run by hand) |
| 93 | Speed cache | Remembers heavy balance calculations for a short time so monitoring pages load faster. | System | — | Done |
| 94 | Connection error screens | A clear message with a retry option when a data source can't be reached. | All | — | Done |
| 95 | Mobile layouts | Main tables switch to card lists on phones. | All | — | Done |
| 96 | Prototype screens | 8 design demos/mockups (old dashboard demo, design experiments, a ticket-settlement prototype with sample data, a settings sandbox). | — | — | Not in use |

---

## 4. Automations

"Trigger" = what starts it. Some run fully on their own (schedule or timer). Others run the moment a person uploads a file or clicks one button, and then do all the work automatically.

| # | Automation | Trigger | What it does | Output |
|---|---|---|---|---|
| A1 | Nightly Daily Entry carry-forward | Scheduled call around 12:00 AM (Manila), built for a server timer (cron). Skips if already run for that day. | Copies each brand/gateway's closing balance into the next day's opening. Catches up on missed nights. | New opening figures; run history viewable |
| A2 | Sheets → database sync | Scheduled call (designed: slow group every 2 hours, plus a fast group). Built for a server timer. | Reads Google Sheets and updates the database without creating duplicates. Blocks overlapping runs. | Up-to-date database; sync history with success/failure |
| A3 | Discrepancy report auto-send | A person clicks "Send to Telegram" on the Dashboard inside the 12 PM / 3 PM / 6 PM / 9 PM window (20 min before to 30 min after), after a fresh Balance Limit upload. | Also sends the full per-leader Discrepancy report automatically, once per time slot. | Telegram photos + PDF to every leader group |
| A4 | Per-leader Discrepancy report | One click (or A3). | Picks shops above each line's threshold and builds report images (30 shops per image) plus a full-list PDF. Sends each to the right leader's group in albums of up to 10. Prevents double-sending and retries on network errors. | Telegram images + PDF; send log |
| A5 | Unreconciled Balance broadcast | One click. | Builds Cashout, Send Money and Group Total images and sends the same set to every configured group. | Telegram image albums; send log |
| A6 | Dashboard snapshot to Telegram | One click. | Opens the dashboard in a hidden browser and captures the key sections. Posts them with a date/time caption. | Telegram photo(s) |
| A7 | Stagnant shop tracking | Every Estimated Balance upload. | Counts how many days in a row each shop or wallet has had zero withdrawals. Resets on any withdrawal and ignores same-day re-uploads. | Stagnant Balances list with day buckets |
| A8 | Balance calculation | Every page open / refresh. | Calculates Company Balance, Balance Inside, Agent Withdrawal and SDP vs Balance for every shop. | Balance, Monitoring and Dashboard figures |
| A9 | Wallet status labelling | Every page open / refresh. | Turns raw login and group codes into clear statuses using a fixed priority order. | Status badges |
| A10 | Transfer Queue group assignment | Every page open / refresh. | Applies admin-set threshold rules to decide each wallet's correct group and why. | Transfer Queue list |
| A11 | Transfer Queue menu badge | Every 3 minutes while the dashboard is open. | Re-counts wallets waiting to be moved. | Number badge in side menu |
| A12 | Ticket auto-priority | New ticket created. | Reads the ticket text for urgent/moderate keywords. | Urgent / Moderate / Normal tag |
| A13 | Ticket auto-status | Staff replies to a Pending ticket. | Moves the ticket to Ongoing and adds a system note. | Updated status + timeline entry |
| A14 | Ticket live refresh | Every 4.5–9 seconds while visible. | Pulls new tickets and messages. | Live lists and chats |
| A15 | Upload validation | Every file upload. | Checks every row for format, missing fields, unknown agents, bad amounts/dates and duplicates. Checked twice: once in the browser and again on the server. | Error table; only clean rows saved |
| A16 | Missing-shop auto-creation | Balance Limit upload. | Creates shops that have real activity but no roster entry and assigns their leader. | New roster entries |
| A17 | Duplicate shop merge | Opening upload or manual "Add Shop". | Moves data from a duplicate ("ghost") shop record to the real one and retires the ghost. | Cleaner roster, correct balances |
| A18 | Estimated opening cascade | Opening Daily Entry's Estimated tabs. | Picks the best available opening figure per wallet, walking back day by day if needed. | Estimated wallet breakdown |
| A19 | Opening from estimated balance | Estimated Balance upload. | Calculates the next opening figures per shop and wallet from the uploaded file. | Updated opening data |
| A20 | Approve Deposit Bot | A Telegram message in the agreed format (or an HTTP call). | Searches the back office, skips duplicates and submits make-up deposits. Confirms the result and logs it. | Telegram reply, audit log, optional webhook |
| A21 | Telegram retry & safety lock | During any Telegram send. | Retries network failures and stops two people sending the same report at once. A stuck lock is cleared after 10 minutes. | Reliable delivery, no duplicates |
| A22 | Local test scheduler | Started by hand on a developer's PC. | Runs the sync on a timer for testing only. | Console log |

---

## 5. Match to the reward program categories

| Category | Covered? | Which features cover it | Short explanation |
|---|---|---|---|
| **Real-time monitoring dashboard** | **Yes** | Dashboard (5–15), Balance (16–19), Transfer Queue (42–44), Wallet Status (46–47), Pending Balance (61–63), live ticket queue (76, 80) | One screen shows today's money position across both products, all wallets and brands. Figures are recalculated every time a page is opened or refreshed. The Transfer Queue badge refreshes every 3 minutes and tickets every few seconds. Note: financial figures are as fresh as the latest upload/sync. They do not stream second by second. |
| **Bot auto vs manual processing** | **Yes** | Approve Deposit Bot (82–88), automatic Transfer Queue grouping (42), automatic wallet status (19), upload validation and clean-up (25, 28, 34, A15–A17), nightly carry-forward (59) | The bot replaces a staff member logging into the back office, searching two ways and filling in the make-up form. Inside the dashboard, rules replace manual checking of thousands of wallets. Note: the system does not yet keep a count of "handled by bot vs handled by hand". That comparison would need to be measured separately (see Section 8). |
| **Bot alert on unusual activities** | **Yes (one-click / time-slot triggered)** | Discrepancy Telegram report (65, A3–A4), Unreconciled broadcast (66, A5), Stagnant Balances (63, A7), urgent ticket tagging (75), SDP vs Balance flag (18) | The system detects unusual situations automatically: missing money above a threshold, shops with no withdrawals for 3+ days, balances far above the security deposit, and urgent ticket wording. It then sends alerts to the right leader's Telegram group. Note: alerts go out when staff click Send, or automatically at the 12/3/6/9 PM slots when the Dashboard snapshot is sent. There is no fully unattended alert timer yet. Stagnant shops are shown on screen but not pushed to Telegram. |
| **Automated report** | **Yes** | Dashboard snapshot to Telegram (14), per-leader Discrepancy images + PDF (65), Unreconciled report (66), Excel exports on every page, nightly carry-forward (59) | Reports that staff used to build and screenshot by hand are now created and delivered in one click (or automatically at set time slots). They are formatted, split into pages and routed to the correct group with a fixed caption. |

---

## 6. Complexity breakdown

| Module | Rating | Reason |
|---|---|---|
| Dashboard | **High** | Combines about 10 data sources across 2 products, 4 wallets, 6+ gateways and all brands. Includes business-day/timezone rules, trends and Telegram capture. |
| Balance (Agent Balance) | **High** | Core money formulas for thousands of shops, wallet-status priority rules, a leader exclusion list, and file upload with auto-creation of missing shops. |
| Opening | **Medium–High** | Bulk upload with validation, duplicate detection and automatic merge of duplicate shops. Two estimate pipelines. |
| Settlement / Top Up | **Medium** | Transaction logs with validation, duplicate checks, all-or-nothing edits and automatic brand lookup. |
| Transfer Queue | **High** | Rule engine with different rule sets per product and brand. Admins can change the thresholds. Linked accounts and exclusions. |
| Wallet Status | **Medium–High** | Status priority logic, limit-usage panel, bulk edit and field-by-field change history. |
| Daily Entry | **High** | 7 gateways × brands of editable grids, paste distribution, nightly carry-forward with catch-up, PG closing balances and estimate cascade. |
| Pending Balance (Monitoring) | **High** | Three reconciliation views, a day-by-day stagnant tracker per wallet and formatted Excel exports. |
| Telegram reporting & alerts | **High** | Hidden-browser rendering of images and PDFs, per-leader routing, thresholds, time-slot auto-send, send locks, retries and send logs. |
| Support Tickets | **Medium** | 3 roles, leader-scoped data, auto-priority, workflow rules, live chat and two languages. |
| Approve Deposit Bot | **Medium–High** | Drives a third-party back office automatically, with multi-step checks, safety controls and an audit log. |
| Data platform (database, sync, access control) | **High** | 43 tables, migration from Google Sheets with duplicate-safe re-runs, reconciliation tooling and role-based security. |

**Overall complexity: High.** The system joins about 10 data sources across 2 business lines, 4 wallet providers, 6+ payment gateways and 10+ brands. It encodes many detailed money rules: balance formulas, wallet-status priority, transfer-queue thresholds and stagnant-day streaks. It also includes automated Telegram reporting with rendering and routing, a deposit-approval bot that operates another company system, a ticketing workflow and a full database migration. That is roughly 83,000 lines of code across 22 live screens and 91 server endpoints.

---

## 7. Integrations & data sources

| # | System | What it is used for |
|---|---|---|
| 1 | **Google Sheets** (read-only, via a secure service account) | Original data source: Opening roster, balance-limit sheets (SSP AG / SSP PS), Settlement + Top Up sheets, Dashboard overview, Brand Balance / Cash In Hand, CashGo, Transfer Queue and Wallet Status settings. Still feeds the sync and some fallback pages. |
| 2 | **PostgreSQL database** (cloud-hosted, encrypted connection) | Main record for balances, uploads, transactions, wallet settings, transfer rules, daily entries, Telegram settings and logs, tickets and users. |
| 3 | **Telegram Bot service** | Sends dashboard snapshots, per-leader discrepancy reports (photos + PDF) and unreconciled broadcasts. Receives deposit-approval requests for the bot. |
| 4 | **SBO back office** (deposit management website) | Operated automatically by the Approve Deposit Bot to search and approve make-up deposits. |
| 5 | **Headless Chrome browser** (hidden, automated) | Takes screenshots of dashboard sections and renders report images/PDFs for Telegram. The bot also uses one to operate the SBO back office. |
| 6 | **Excel files — import** | Uploads for Opening, Estimated Balance, Balance Limit, Settlement and Top Up. |
| 7 | **Excel files — export** | Downloads from every main page and monitoring tab. |
| 8 | **PDF generation** | Full shop list PDF attached to each leader's discrepancy report. |
| 9 | **Hosting** | Live company server (with process manager and web gateway) running the dashboard and scheduled triggers. Vercel is also used for a hosted copy. Code is stored on GitHub. |
| 10 | **Optional outgoing webhook / incoming HTTP trigger** (bot) | Notifies another system after each bot approval. Lets other bots submit approval requests. |

---

## 8. Items for me to fill in

**Usage**
- Number of daily users: [___]
- Number of team leaders using Tickets: [___]
- Number of shops/agents covered: Cashout [___], Send Money [___]
- Tickets handled per week: [___]

**Time saved**
- Hours saved per day (balance and reconciliation work): [___]
- Hours saved per day (making and sending Telegram reports): [___]
- Hours saved per day (Daily Entry / carry-forward): [___]
- Minutes per deposit approval before the bot: [___] → with the bot: [___]
- Deposit approvals handled by the bot per day: [___] vs handled by hand: [___]

**Errors & risk**
- Errors or mismatches caught per week (discrepancy / unreconciled / stagnant): [___]
- Value of discrepancies flagged per month: [___]
- Example incidents prevented: [___]

**Rollout facts to confirm**
- Is the nightly carry-forward timer (cron) active on the live server? [Yes / No]
- Is the Sheets → database sync timer active on the live server? How often? [___]
- Is the Approve Deposit Bot running in production, and since when? [___]
- Which pages currently read from the database vs Google Sheets in production? [___]
- Go-live date of the system: [___]
- People who built / maintain it: [___]

---

## Appendix: Technical details

*For reviewers who want to verify claims. Paths are relative to the project folder.*

### A. Pages (screens)

| Screen | File |
|---|---|
| Dashboard (Operations Overview) | `app/page.tsx` (data: `app/api/dashboard/route.ts`) |
| Balance — Cashout / Send Money | `app/agentbal/page.tsx`, `app/sendmoney/balances/page.tsx` |
| Opening — Cashout / Send Money | `app/summary/page.tsx`, `app/sendmoney/opening/page.tsx` |
| Settlement — Cashout / Send Money | `app/stlm/page.tsx`, `app/sendmoney/settlement/page.tsx` |
| Top Up — Cashout / Send Money | `app/topup/page.tsx`, `app/sendmoney/topup/page.tsx` |
| Transfer Queue — Cashout / Send Money | `app/transfer-queue/page.tsx`, `app/sendmoney/transfer-queue/page.tsx` |
| Wallet Status — Cashout / Send Money | `app/wallet-status/page.tsx`, `app/sendmoney/wallet-status/page.tsx` |
| Daily Entry | `app/daily-txn-entry/page.tsx` |
| Pending Balance | `app/monitoring/pending-balance/*` |
| Settings | `app/settings/page.tsx`, `DiscrepancyTgTab.tsx`, `UnreconciledTgTab.tsx` |
| Staff tickets | `app/staff/tickets/page.tsx`, `app/staff/tickets/[id]/page.tsx` |
| Leader tickets | `app/tickets/page.tsx`, `app/tickets/create/page.tsx`, `app/tickets/[id]/page.tsx` |
| Login | `app/login/page.tsx`; access rules in `middleware.ts` |
| Internal render pages (used by Telegram automation) | `app/internal/discrepancy-tg-image`, `discrepancy-tg-pdf`, `unreconciled-tg-image` |
| Not in use (prototypes) | `app/dashboard-demo`, `app/shadcn-demo/*` (3), `app/mockup/balances`, `app/wallet-status-demo`, `app/settings/demo`, `app/ticket-settlement` (mock data only) |

### B. Automation evidence

| Automation | Where |
|---|---|
| Nightly rollover | `app/api/admin/daily-txn-rollover/route.ts`, `app/lib/services/dailyTxnRolloverService.ts` (secret-protected, run history in `daily_txn_rollover_runs`) |
| Sheets → Postgres sync | `app/api/admin/sync-postgres/route.ts`, `scripts/migrate-data.ts` (`sync_runs` table); local timer `scripts/local-scheduler.ts` (localhost only) |
| Discrepancy auto-send slots | `app/lib/discrepancyTgAutoSlot.ts` (slots 12/15/18/21 Manila, −20/+30 min), called from `app/api/telegram/screenshot/route.ts` |
| Discrepancy send | `app/lib/server/discrepancyTgSendService.ts`, `app/lib/discrepancyTgSendPlan.ts`, `app/lib/discrepancyTgRouting.ts`, `app/lib/server/discrepancyTgTelegramClient.ts` |
| Unreconciled send | `app/lib/server/unreconciledTgSendService.ts`, `app/lib/unreconciledTgSendPlan.ts` |
| Screenshot / rendering | `app/lib/server/puppeteerCapture.ts`, `*ImageRenderer.ts`, `discrepancyTgPdfRenderer.ts` (pdf-lib) |
| Stagnant tracking | `app/lib/stagnantBalanceTracking.ts`, `app/lib/services/stagnantBalanceService.ts`, `app/lib/services/estimatedOpeningService.ts` |
| Ticket priority | `app/lib/ticketPriorityClassifier.ts` |
| Live polling | `app/lib/useVisibilityPolling.ts` (tickets 9 s / 4.5 s); Sidebar badge `setInterval` 3 min in `app/components/Sidebar.tsx` |
| Balance formulas | `app/lib/balanceEngine.ts`, `app/lib/services/balanceService.ts` |
| Transfer Queue rules | `app/lib/transferQueueRules.ts`, `app/lib/services/transferQueueService.ts`, `transferQueueConfigService.ts` |
| Imports & validation | `app/lib/services/importService.ts`, `balanceLimitService.ts`, `settlementValidation.ts`, `topupValidation.ts`, `openingValidation.ts`, `duplicateDetector.ts`, `app/components/BulkImportModal.tsx`, `BalanceLimitUploadModal.tsx` |
| Ghost-shop merge | `app/lib/services/shopIdentityReconciliation.ts` |
| Cache | `app/lib/server/memoCache.ts` |
| Approve Deposit Bot | `bots/approve-deposit-bot/` (`bot.js`, `sbo.js` uses Playwright, `config.js`, `README.md`); run via `npm run bot:approve` |

### C. Data & infrastructure

- Database schema: `app/lib/db/schema.ts` (43 tables); migrations `drizzle/0000–0042`.
- Google Sheets client: `app/lib/googleSheets.ts`; legacy Sheets routes under `app/api/{sheet,opening,agentbal,agstlmtopup,sendmoney/*,cashgo,brand-*}`. `/api/stlm` is legacy/superseded.
- Per-page source switches (env): `NEXT_PUBLIC_AGENTBAL_SOURCE`, `NEXT_PUBLIC_SENDMONEY_BALANCES_SOURCE`, `NEXT_PUBLIC_TRANSFER_QUEUE_SOURCE`, `TRANSFER_QUEUE_CONFIG_SOURCE`, `NEXT_PUBLIC_WALLET_STATUS_SOURCE_*`. `app/lib/dataSource.ts` is defined but not used.
- Auth: `app/lib/auth/*` (session cookie, hashed passwords, roles admin/staff/leader). Note: `middleware.ts` deliberately leaves `/settings` and its Transfer Queue settings API ungated ("production parity").
- Deployment: `scripts/deploy.sh`, `scripts/DEPLOY.md` (VPS + PM2); `next.config.ts` (standalone build, redirects `/balance-overview` and `/sendmoney` → `/`).
- Code size: ~83,000 lines TS/JS excluding `scripts/_*` one-offs (app/lib ≈ 18,500; app/api ≈ 5,300; bot ≈ 1,300; scripts ≈ 5,400). 91 API route files; 319 commits since 2026-06-19.
- Partial items: document attachments in tickets (photos only persisted); "Coming soon" menu items on Opening and Wallet Status; `app/lib/services/importService.ts` header comment says "not wired" but it is used by `/api/v2/import/{opening,settlement,topup}`; `/api/v2/import/existing-records` has no UI caller.
