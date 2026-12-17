# Incident: auth audit log gap (2026-12-06)

**Status:** resolved. Nothing was inserted into `auth_audit_log` to fill the gap.
This note is the record for the missing events.

## Window

- **Start:** 2026-12-06 00:33 PH (2026-12-05 16:33 UTC). The deploy of `24eb9b9` restarted the live server.
- **End:** 2026-12-06 10:25 PH (02:25 UTC). The fix `a145173` was deployed and pm2 restarted.
- **First audit row after the fix:** #1228, `login_success` for stlm.atoz at 10:25:36 PH.
- **Last audit row before the gap:** #1227 (logout, 00:23:16 PH).

## Impact

Logins, logouts, lockouts and sessions all worked normally. The only effect was that
login, failed-login and logout events in the window were not written to `auth_audit_log`.
16 events are missing. No other table was affected.

## Cause

- Commit `b2475aa` ("Notes app login") added an `idleMs` (`idle_ms`) field to the
  `sessions` table in `app/lib/db/schema.ts`. It also added the same field, by mistake,
  to the `authAuditLog` table definition.
- Migration 0061 only added `idle_ms` to `sessions`, which was the intent.
- Drizzle lists every schema column in an insert. So every insert into `auth_audit_log`
  named a column that doesn't exist, and Postgres rejected it.
- `logAudit()` (`app/lib/auth/audit.ts`) catches and logs insert errors on purpose,
  so that a broken audit write never blocks a login. The failures therefore only showed up
  in the pm2 error log, as `[auth audit] insert failed: …`.

## Fix and prevention

- `a145173` removes the stray field from the `authAuditLog` definition. No database change was needed.
- New test: `app/api/auth/login/audit.test.ts`. It runs a real failed login and a real
  successful login through `/api/auth/login` against a local database. It checks that each
  writes an audit row and that no "insert failed" is logged. On the old schema it fails 0/2;
  on the fix it passes 2/2.
  - Run: `npx tsx --env-file=.env.local --test app/api/auth/login/audit.test.ts`

## Missing events (rebuilt)

**Sources:**
- The pm2 error log. Each failed insert logged its event, user id and client.
- The `sessions` table, for session ids, creation times and revocations.
- The nginx access log, for exact request times and HTTP status:
  `POST /api/auth/login` 200 or 401, and `POST /api/auth/logout`.

All three agree for every row. Times are Philippine time (UTC+8) on 2026-12-06.

| # | Time (PH) | Event | User | Client | Evidence |
|---|---|---|---|---|---|
| 1 | 00:55:29 | login_failed (wrong password, attempt 1) | javed.tl | app 1.0.2 | nginx 401 |
| 2 | 00:56:07 | login_success | javed.tl | app 1.0.2 | session 879 |
| 3 | 01:10:11 | login_failed (wrong password, attempt 1) | javed.tl | app 1.0.2 | nginx 401 |
| 4 | 01:10:18 | login_success | javed.tl | app 1.0.2 | session 880 |
| 5 | 01:22:21 | login_success | javed.tl | app 1.0.2 | session 881 |
| 6 | 04:04:56 | login_success | slops-wd | browser | session 882 |
| 7 | 07:52:35 | login_success | stlm.atoz | browser | session 883 |
| 8 | 08:44:04 | login_success | rpt.venus | browser | session 884 |
| 9 | 09:06:11 | login_success | rpt.venus | browser | session 885 |
| 10 | 09:06:14 | logout | rpt.venus | browser | session 885 revoked |
| 11 | 09:06:17 | login_success | rpt.uranus | browser | session 886 |
| 12 | 09:24:35 | login_success | sct.raijin | browser | session 887 |
| 13 | 09:36:08 | login_success | slops-wd | browser | session 888 |
| 14 | 09:38:55 | login_success | slops-wd | browser | session 889 |
| 15 | 09:48:39 | login_success | rpt.sun | browser | session 890 |
| 16 | 10:04:21 | login_success | rpt.neptune | browser | session 891 |

**Notes:**
- The visitor IPs are in the nginx access log and the pm2 error log. They are left out of this file.
- Some sessions also ended inside the window, but those endings never write audit rows, so nothing is missing for them:
  - Sessions 879 and 880 (javed.tl, app) ended at 01:03:38 and 01:15:19.
  - Sessions 864 and 870 were created before the window and ended at 04:19 and 06:07.
  - There was no logout request for any of them. They were revoked by the server's idle or
    expiry check (`verifySessionToken`, `app/lib/auth/session.ts`), which writes no audit event.
