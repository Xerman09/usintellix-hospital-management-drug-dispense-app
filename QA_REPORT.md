# QA Report: Pharmacy Tablet App + HMS pharmacy endpoints

## 1. Executive Summary

**Date:** 2026-11-30
**Scope:** `pharmacy_tablet_app` at commit `598c4a1`: all of `src/`, `App.js`, `app.json`, `plugins/`, `tools/`, `tests/` and the configs. HMS backend at commit `c801cc2`: the Dispensing, DrugInventory, StockCounts, StockTransfers, PharmacyReports and Auth modules, `config/role_access.php`, and the `app/Core` classes they depend on (Cors, Session, RoleAccess, Database).
**Constraint:** the HMS database is the **remote live database** (`backend/.env`). No request that writes to it was sent. No login with real credentials was attempted, and no password was reset. See §2 for what this left untested.

### Checks

| Check | Result |
|---|---|
| `npm test` (`tests/inventoryViews.test.mjs`) | **PASS**: 39/39, 0 fail. Node prints a `MODULE_TYPELESS_PACKAGE_JSON` warning (BUG-027). |
| `npx expo export --platform android` | **PASS**: one Hermes bundle (2.86 MB) and 17 assets, exit 0. |
| `php -l` on every PHP file in the six modules, `config/role_access.php` and `app/Core/*.php` | **PASS**: no syntax errors. |
| `php tools/check_phase13_roles.php` | **PASS**: 38/38. |
| ESLint / TypeScript / other lint | **N/A**: the project has no lint or typecheck configuration (BUG-026). |
| Expo dev server (Metro, `expo start --port 8090`) | **PASS for Android**: `packager-status:running`, and the dev Android bundle was served (HTTP 200, 7.0 MB). Expo printed a version-mismatch warning (BUG-025). |
| Expo web | **FAIL**: `Unable to resolve "react-native-web/dist/exports/View"`, web bundle HTTP 500 (BUG-024). |
| XAMPP PHP API (`/backend/public`) | **PASS**: boots, answers JSON, and every protected route returns 401 without a session. |

### Bug counts by severity

| Severity | Count |
|---|---|
| Critical / Security | 9 |
| High (broken features) | 3 |
| Medium (UX, edge cases, reliability) | 12 |
| Lint / Build / Code quality | 5 |
| **Total** | **29** |

The three facts already recorded in `PHASE-13-STATUS.md` and `PHASE-10-STATUS.md` are not repeated as new bugs: no AuditLogger calls in DrugInventory, `updateRecallStatus()` not checking that the recall exists, and the broken audit hash chain. BUG-006 builds on the second one.

---

## 2. Live System Test Coverage

### Tested live, against the local Apache/PHP in front of the remote database (reads, unauthenticated calls and validation paths only)

| Area | What was sent | Result |
|---|---|---|
| Auth gate on 38 tablet endpoints: dispensing, scan, clinical verifications, charge slip, labels, void, check, payment, drug-inventory (list, options, catalog, receive, quarantine, scan, release, recalls, recall status, destroyed), `/warehouses/stock`, stock-counts (GET, POST, PUT, cancel), stock-transfers (GET, POST, receive), pharmacy-reports, pharmacy-dashboard, `/auth/me`, `/logout`, `/auth/first-login`, `/auth/npp-acknowledge` | No cookie, plus `{}` bodies | All **401** with `{"success":false,"message":"Unauthorized"}`. Correct. |
| Unknown route | `GET /nonexistent-route` | 404 JSON. Correct. |
| Forged session | `Cookie: PHPSESSID=deadbeef…` → `/auth/me` | 401. Correct. |
| `POST /login` validation | `{}`, malformed JSON, username only | 401 with field `errors`, which the tablet's `authFlow` handles. Correct. |
| `POST /login` type confusion | `{"username":["a"],"password":""}` | **500** (BUG-017). |
| `POST /verify-2fa` with no pending login | `{}` and `{"code":"123456"}` | 401, "No pending verification". Correct. |
| `POST /resend-2fa` with no pending login | no body | **429** with "No pending verification" (BUG-018). |
| `POST /auth/check-password-breach` | `{}` | 200, `breached:false`. Correct. |
| `PUT /auth/expired-password`, `PUT /auth/breached-password` | `{}` | 422 with field errors. Correct. |
| CORS | `Origin: https://evil.example` | Origin reflected, with `Allow-Credentials: true` (BUG-002). |
| CORS preflight as the tablet would send it | `Access-Control-Request-Headers: x-client-channel` | Allow-Headers is only `Content-Type, X-Display-Key` (BUG-024). |
| Security headers | any response | `nosniff`, `X-Frame-Options`, `no-store` all present. The cookie is `Secure; HttpOnly; SameSite=None` even over plain HTTP. |
| Path traversal | `/public/../../.env` and the `%2e%2e` form | 404. Correct. |
| Direct access to backend files | `backend/.env`, `backend/config/database.php`, `backend/storage/` | 403. Correct. |
| Web-root exposure | `/ims/usintellix-hospital-management-system/.git/config`, `.git/HEAD`, `/ims/pharmacy_tablet_app/.git/config`, `package.json`, `fixtures/dev_fixtures.sql` | All **200** (BUG-001). |
| Metro dev server | `/status` and the Android dev bundle | Both 200. |
| Expo web | web bundle | 500 (BUG-024). |
| Build-time env inlining | `babel-preset-expo` run in production mode on the exact `config.js` expression | `process.env?.EXPO_PUBLIC_API_URL` is **not** inlined, `process.env.EXPO_PUBLIC_API_URL` is (BUG-010). |
| `crashLog.redact()` | names, phone numbers, Rx and patient numbers | Names and spaced phone numbers pass through unmasked (BUG-020). |
| `reportViews.rangeFor('today')` with `TZ=Asia/Manila` at 07:30 local | | Returns the previous day (BUG-016). |

### Not live-tested, and why

- **Every authenticated screen, tab, modal and form**: Queue, Prescription detail, Dispense sheet, Payment, Charge slip, Second check, Verify, Reports, the six Stock tabs, Diagnostics and the Lock screen. The only database is the live remote one. Signing in needs real staff credentials, and a failed attempt writes `failed_login_attempts` and can lock the account (BUG-007). Expo web cannot run either (BUG-024). These were code-audited only.
- **Every write path**: dispense, void, check, payment, close, refills, receive, quarantine scan and release, recall status, counts, transfers. All of them write to the live database. The backend bugs in this area (BUG-004, -005, -006, -008, -011, -012, -021) come from reading the service code. Confirming them live needs a test database or test credentials. Ask the owner first.
- **Camera / barcode scanner, kiosk lock-task mode, Android immersive mode, SecureStore, hardware Back**: no physical tablet or emulator was available. These were code-audited only (`ScanButton.js`, `plugins/withKioskAndroid.js`, `AppShell.js`, `client.js`).
- **2FA email delivery and the `dev_code` fallback**: reaching them needs a real login (BUG-003 is from code).
- **Rate limiting under load**: not attempted, because brute-force traffic against the live login would lock real accounts.

### Servers started and stopped

- Metro on :8090 was started for this audit and stopped afterwards (node PID 12452 killed, port free).
- Apache and MySQL in XAMPP were **already running** before the audit and were left running.

---

## 3. Bug List

### Critical / Security

- [x] **BUG-001**: `[Live Test]` `[Code Audit]` Both git repositories are served over HTTP, and the HMS history still holds the current mail password
  - **Fixed:** HMS `827e561` + tablet `bf9f442` (code). **Still manual:** rotate MAIL_PASSWORD; purge `backend/.env` from history if the repo is ever shared.
  - **Where:** `http://<host>/ims/usintellix-hospital-management-system/.git/*` and `http://<host>/ims/pharmacy_tablet_app/.git/*`. Apache `Listen 80` (`C:\xampp\apache\conf\httpd.conf:60`) binds every interface. Commits `a88f32a` and `535a9e0` contain `backend/.env`.
  - **Issue / root cause:** both repos sit inside `htdocs`, and nothing denies `/.git`. Commit `5fcf108` ("stop tracking backend/.env, it leaked the mail password") removed the file from the tree but not from history. `MAIL_PASSWORD` in that historical `.env` is **identical** to the one in the current `backend/.env`, compared by hash with no value printed. It was never rotated. `fixtures/dev_fixtures.sql` and the whole tablet source are downloadable too.
  - **Repro:** `curl http://localhost/ims/usintellix-hospital-management-system/.git/config` returns 200. From any machine that can reach port 80, a git-dumper tool rebuilds the repo, then `git show 535a9e0:backend/.env` prints the credentials.
  - **Impact:** anyone on the network gets the full source of both apps and a working SMTP credential. That SMTP account sends the 2FA codes, so it can be used to read or spoof them. **Rotate the mail password**, deny `/.git` (or move the repos out of the web root), and purge history if the repo is shared.

- [x] **BUG-002**: `[Live Test]` `[Code Audit]` CORS reflects any Origin with credentials allowed
  - **Fixed:** HMS `4b5e5b8`
  - **Where:** `backend/app/Core/Cors.php:9-16`, with `backend/app/Core/Session.php:14-20` (`SameSite=None; Secure`).
  - **Issue / root cause:** `Access-Control-Allow-Origin` is set to whatever `Origin` the request sends, together with `Access-Control-Allow-Credentials: true`. There is no allow-list. The session cookie is `SameSite=None`, so browsers attach it to cross-site requests.
  - **Repro:** `curl -H 'Origin: https://evil.example' …/ping -D -` returns `Access-Control-Allow-Origin: https://evil.example` and `Access-Control-Allow-Credentials: true`.
  - **Impact:** any web page visited by a staff member who is signed into the HMS in that browser (desktop HMS over HTTPS) can read API responses, such as patient lists and prescriptions, and send writes as that user. The native tablet is not exposed through CORS, but it shares this backend and these endpoints.

- [x] **BUG-003**: `[Code Audit]` Staff 2FA collapses to one factor whenever the email send fails
  - **Fixed:** HMS `cd3f626`
  - **Where:** `backend/app/Modules/Auth/Services/AuthService.php:911-913`, shown by the tablet at `src/api/authFlow.js:138` and `src/components/AuthFlow.js:343-347`.
  - **Issue / root cause:** for any non-patient account, if `Mailer::send()` returns false (SMTP down, address bouncing) or the 2FA method is not `email`, the code is put into the `/login` response as `dev_code`. This is not gated on `APP_ENV`. The tablet then displays it. The UI text calls it "not secure, and must be fixed before the pilot", so it is known but still live.
  - **Repro (code path):** with MAIL unreachable, `POST /login` with a valid staff password returns `data.requires_2fa`, `data.dev_mode=true` and `data.dev_code=<6 digits>`.
  - **Impact:** someone holding only a pharmacist's password can finish 2FA. Combined with BUG-001, SMTP failure is easy to bring about.

- [x] **BUG-004**: `[Code Audit]` Quarantine release has no server-side checks: expired lots and recall-locked lots can be released
  - **Fixed:** HMS `4614aa2`
  - **Where:** `backend/app/Modules/DrugInventory/Services/NearExpiryQuarantineService.php:367-417` (`releaseQuarantine`), route granted to pharmacists in `backend/config/role_access.php:104`.
  - **Issue / root cause:** the only checks are that the reason is not empty and the lot exists. The service then sets `is_quarantined=0, is_active=1` on **any** lot id. It does not check whether the lot is expired, whether it was quarantined at all, or whether a recall made it inactive (a recall sets `is_active=0` and leaves `is_quarantined` alone; `PharmacyBatchRecallService.php:201-206`). The tablet's "an expired lot can never be released" rule lives only in `src/api/inventoryViews.js` (tested in `tests/inventoryViews.test.mjs`). Any API client gets past it.
  - **Repro (code path):** as a pharmacist, `POST /drug-inventory/quarantine/release {"lot_id":<expired or recalled lot>,"reason":"x"}` returns 200 "released", and the lot is active again.
  - **Impact:** stock that is locked for safety reasons is reactivated with a one-word reason. Combined with BUG-006 and BUG-012, recalled stock can become dispensable again.

- [x] **BUG-005**: `[Code Audit]` The quarantine scan accepts an unbounded `threshold_days`, so one request can lock every lot in the hospital
  - **Fixed:** HMS `c0082f8`
  - **Where:** `backend/app/Modules/DrugInventory/Controllers/NearExpiryQuarantineController.php:42` and `NearExpiryQuarantineService.php:107-109`. Pharmacist grant at `config/role_access.php:104`.
  - **Issue / root cause:** `threshold_days` is any positive int from the request. The cutoff becomes `+N days`, and every lot expiring before it gets `is_quarantined=1, is_active=0` across all locations. There is no upper bound and no admin-only gate. The tablet always sends no threshold, but the endpoint does not depend on that.
  - **Repro (code path):** `POST /drug-inventory/quarantine/scan {"threshold_days":36500}` as a pharmacist.
  - **Impact:** dispensing stops hospital-wide until every lot is released by hand, one lot at a time.

- [x] **BUG-006**: `[Code Audit]` Recall status transitions are not enforced server-side
  - **Fixed:** HMS `c01e518`
  - **Where:** `backend/app/Modules/DrugInventory/Services/PharmacyBatchRecallService.php:423-454`, `Controllers/PharmacyBatchRecallController.php:84-104`.
  - **Issue / root cause:** any status in the valid set is written, from any current status: `closed → active`, `returned_to_supplier → active`, and closing without a note are all accepted. The "only forward" and "closing needs a note" rules exist only in the tablet (`nextRecallStatuses` / `recallNeedsNote` in `src/api/inventoryViews.js`). `notes = COALESCE(:notes, notes)` overwrites the previous note, so the history of why a recall moved is lost. The missing existence check is already documented.
  - **Repro (code path):** `POST /drug-inventory/recalls/status {"id":<closed recall>,"status":"active"}` returns 200.
  - **Impact:** a pharmacist, newly granted this route in Phase 13, can reopen or close recalls outside the intended workflow with no audit trail (DrugInventory has no AuditLogger calls).

- [x] **BUG-007**: `[Code Audit]` Login leaks which usernames exist and their account status, and any known account can be locked out by anyone
  - **Fixed:** HMS `286b8b4` (the 5-failure / 30-minute account lockout is unchanged policy; a per-address limit now caps how fast it can be triggered)
  - **Where:** `backend/app/Modules/Auth/Services/AuthService.php:70-160` (suspended, decommissioned and locked branches) and `:205-219`.
  - **Issue / root cause:** the suspended, decommissioned and locked replies, including the admin's free-text `status_reason`, are returned **before** `password_verify`, so they need no password. A wrong password on a real account says "Warning: N attempt(s) remaining", while an unknown username gets the plain message. The comment at line 61 says the opposite. Five bad attempts lock the account for 30 minutes, and there is no rate limit by IP or device on `/login`.
  - **Repro (code path):** `POST /login {"username":"<real>","password":"x"}` returns the "attempt(s) remaining" text. For an unknown name it does not. Five such calls lock the account. (Not run live, because it writes to the live users table.)
  - **Impact:** username enumeration, disclosure of the HR reason for a suspension, and denial of service against named pharmacists at shift change.

- [x] **BUG-008**: `[Code Audit]` The high-alert second check is not limited to pharmacists on the server
  - **Fixed:** HMS `27adfd8`
  - **Where:** `backend/app/Modules/Dispensing/Services/DispensingService.php:52` (`ROLES = ['admin','receptionist','doctor']`, used by every `/dispensing*` route) and `check()` at `:934-958`.
  - **Issue / root cause:** `check()` only requires that the checker is not the preparer. Receptionist and doctor accounts can call `POST /dispensing/check` and also `/dispensing`, `/void` and `/payment`. Only the tablet refuses non-pharmacist checkers (`CheckerService.login` → `stepForUser`).
  - **Repro (code path):** a pharmacist dispenses a high-alert item, then a receptionist session posts `/dispensing/check {"id":…,"confirmed":true}` and gets 200 "checked. It can be handed over".
  - **Impact:** the independent pharmacist double-check for high-alert drugs can be satisfied by non-clinical staff from the desktop HMS or any HTTP client.

- [x] **BUG-009**: `[Code Audit]` The patient-scan endpoint lets anyone look up patients by number, with no PHI audit and no throttle
  - **Fixed:** HMS `fbfdff4`
  - **Where:** `backend/app/Modules/Dispensing/Controllers/ScanController.php:30-41`, `Services/ScanLookupService.php:102-146`.
  - **Issue / root cause:** `GET /dispensing/scan/patient?code=PAT-000123` returns name, sex and age for any patient number. Patient numbers are sequential (`PatientService.php:804`, `PAT-` plus 6 digits). Unlike `show`, `chargeSlip` and `labels` in `DispensingController`, the scan controller writes no PHI-access audit entry, and nothing limits the request rate.
  - **Repro (code path):** loop `code=PAT-000001…PAT-0NNNNN` with any dispensing-role session.
  - **Impact:** bulk patient enumeration by receptionist, doctor or pharmacist accounts, invisible in the audit log.

### High (broken features)

- [x] **BUG-010**: `[Live Test]` `[Code Audit]` `EXPO_PUBLIC_API_URL` is never applied, so the BUG-06 fix (commit `61cbcac`) does nothing
  - **Fixed:** tablet `3281680`
  - **Where:** `src/constants/config.js:22`.
  - **Issue / root cause:** Expo only inlines `EXPO_PUBLIC_*` on a plain `MemberExpression` (`node_modules/babel-preset-expo/build/inline-env-vars.js:23`). The code uses optional chaining (`process.env?.EXPO_PUBLIC_API_URL`), an `OptionalMemberExpression`, so the reference is left as a runtime lookup. React Native's runtime `process.env` has no such key.
  - **Repro:** `EXPO_PUBLIC_API_URL=https://example.test NODE_ENV=production`, then transform with `babel-preset-expo`. The optional form stays `process.env?.EXPO_PUBLIC_API_URL`, while the plain form becomes `"https://example.test"`.
  - **Impact:** an APK built with `EXPO_PUBLIC_API_URL` set still points at `http://10.0.2.2/...`. On a physical tablet every request fails with "Cannot reach the hospital server". Only `app.json → extra.apiBaseUrl` works.

- [x] **BUG-011**: `[Code Audit]` Releasing a near-expiry lot from quarantine has no lasting effect
  - **Fixed:** HMS `6955adb`
  - **Where:** `backend/app/Modules/Dispensing/Services/DispensingService.php:645` and `:654-660` (`isLotBlocked`, `NearExpiryQuarantineService.php:461-470`), and the rescan filter at `NearExpiryQuarantineService.php:131`.
  - **Issue / root cause:** `dispense()` drops every lot expiring within 60 days **by date**, whatever `is_quarantined` says. FEFO allocation uses `expires_date > today + 60`, and a pinned lot is refused by `isLotBlocked`. A released lot (`is_quarantined=0, is_active=1`) also matches the scan's `(is_quarantined = 0 OR is_active = 1)` condition, so the next manual or nightly scan quarantines it again.
  - **Repro (code path):** Quarantine tab, release a lot with 30 days left. Success is shown, but the lot is not offered in the Dispense sheet, and it is back in quarantine after the next scan.
  - **Impact:** the Quarantine → Release flow on the tablet reports success for something that cannot happen. The only lots a release actually unlocks are the wrong ones (BUG-004).

- [x] **BUG-012**: `[Code Audit]` Receiving into an existing lot number reactivates a lot that a recall locked
  - **Fixed:** HMS `3549a34`
  - **Where:** `backend/app/Modules/DrugInventory/Services/DrugInventoryService.php:513-521` (`receiveStock`, existing-lot branch), with `PharmacyBatchRecallService.php:201-206` and `:423-454`.
  - **Issue / root cause:** if the delivered lot number already exists at that location, the row is updated with `is_active => 1` and the new quantity is **added** to the old `quantity_on_hand`. A recall deactivates lots without zeroing them, and moving a recall to `returned_to_supplier` or `closed` does not zero stock either. Once the recall is out of `active`/`quarantined`, `isLotRecalled()` stops blocking. Receiving the same lot number then puts the recalled units back on the shelf with the new ones.
  - **Repro (code path):** recall lot L (lots locked, stock still on hand), then mark it `returned_to_supplier`, then Receive tab: same drug, lot L, same location. The lot is active and its old quantity is dispensable.
  - **Impact:** recalled stock can be dispensed to patients.

### Medium (UX, edge cases, reliability)

- [x] **BUG-013**: `[Code Audit]` The React Query cache is not cleared at sign-out, on a 401, or when the user changes
  - **Fixed:** tablet `b2f7ce4`
  - **Where:** `src/store/session.js:75-79` and `:92-97`, `src/query/queryClient.js:19-23`. There is no `queryClient.clear()` anywhere in `src/`.
  - **Issue / root cause:** the queue, prescription details (patient names, medicines) and reports stay in memory for `gcTime` (5 minutes) after sign-out. The queue also uses `placeholderData: prev`.
  - **Repro:** pharmacist A opens the queue and a prescription, then signs out. Pharmacist B signs in within 5 minutes and sees A's cached queue and details before the refetch lands. If B's fetch fails (Wi-Fi drop), A's data stays on screen.
  - **Impact:** PHI is carried across users on a shared device, and one person's results can be shown under another's name.

- [x] **BUG-014**: `[Code Audit]` The checker's second session is not ended when the check sheet is torn down by an idle lock, a 401 or a sign-out
  - **Fixed:** tablet `488846c`
  - **Where:** `src/components/CheckSheet.js:53-70` (sign-out happens only in `close()` and after `confirm`), `src/api/client.js:46`.
  - **Issue / root cause:** there is no unmount cleanup. If the idle lock fires (`App.js` swaps in `LockScreen` and AppShell unmounts) while a checker is signed in, `secondaryCookie` stays in module memory and the checker's PHP session stays live on the server. The comment says no live session is left behind.
  - **Repro:** open Second check, sign in as checker B, leave the tablet for 3 minutes. The lock screen appears, and B's server session is never logged out.
  - **Impact:** a stray authenticated session, and the documented guarantee does not hold.

- [x] **BUG-015**: `[Code Audit]` The scan modal can be dismissed during a lookup, and the result is applied anyway
  - **Fixed:** tablet `36db0e1`
  - **Where:** `src/components/ScanButton.js:161` (`onRequestClose`), `:95-125`, `:244`.
  - **Issue / root cause:** the Close button is disabled while busy, but the Android Back button (`onRequestClose`) is not. When the in-flight `onResolve` returns, `onVerdict` and `onAccept` still run. On the Queue this opens the scanned prescription after the pharmacist backed out. In the Dispense sheet it records a patient or lot verdict the pharmacist never saw. "Continue anyway" also always reports `source = 'manual'`, even after a camera scan.
  - **Repro:** Queue, Scan Rx, type a code, Check code, then press Back immediately. The prescription opens about a second later.
  - **Impact:** unexpected navigation, and the scan source is wrongly attributed.

- [x] **BUG-016**: `[Live Test]` `[Code Audit]` Report date presets and the refill-period check use UTC, not local time
  - **Fixed:** tablet `53a8bc9`
  - **Where:** `src/api/reportViews.js:16`, `src/api/refills.js:60`. (`src/api/inventoryViews.js:25` uses local time, so the app is inconsistent with itself.)
  - **Issue / root cause:** `toISOString().slice(0,10)` is the UTC date. In UTC+8 (Manila), from 00:00 to 07:59 it is still yesterday.
  - **Repro:** `TZ=Asia/Manila` at 07:30 on 2026-11-30, `rangeFor('today')` returns `2026-11-29`.
  - **Impact:** Reports "Today" shows the wrong day for the first 8 hours, and a refill whose period ended yesterday is still offered.

- [x] **BUG-017**: `[Live Test]` A non-string `username` on `/login` causes a 500
  - **Fixed:** HMS `8729df0`
  - **Where:** `backend/app/Modules/Auth/Controllers/AuthController.php:28` (`trim($request->input('username',''))` under `strict_types`). The same pattern appears in `PharmacyBatchRecallController.php:92` (`notes` passed to `trim()` in the service).
  - **Issue / root cause:** the input type is not checked before string functions run, so a TypeError reaches the global handler.
  - **Repro:** `POST /login {"username":["a"],"password":""}` returns HTTP 500 "Something went wrong".
  - **Impact:** a validation case surfaces as a server error. The tablet maps it to "server reported an error", and the error log fills with noise.

- [x] **BUG-018**: `[Live Test]` `/resend-2fa` answers 429 when there is no pending login
  - **Fixed:** HMS `9a80761`
  - **Where:** `backend/app/Modules/Auth/Controllers/AuthController.php:93`.
  - **Issue / root cause:** every failure is sent as 429 (cooldown), including "No pending verification. Please log in again."
  - **Repro:** `POST /resend-2fa` with no session returns 429.
  - **Impact:** clients that treat 429 as "wait and retry" (the tablet's resend countdown) keep the user waiting instead of sending them back to sign-in.

- [x] **BUG-019**: `[Code Audit]` Dispensing writes do not refresh the stock, dashboard, report or charge-slip caches
  - **Fixed:** tablet `9bfb851`
  - **Where:** `src/query/dispensingQueries.js:66-69` and `:83`.
  - **Issue / root cause:** after a dispense, void or close, only `['dispensing','queue']` and the prescription detail are invalidated. Lot quantities in the Stock tabs (transfer and count options, 30 s staleTime), the dashboard and the charge slip (`slipKey`, refreshed only after a payment) keep their old values.
  - **Repro:** dispense 10 units, open Stock → Transfers → New. The source lot still shows the old quantity, and the client-side "within stock" check passes for stock that is gone. After a void, the cached charge slip still reads `completed` until it goes stale.
  - **Impact:** stale numbers lead to server-side rejections and confuse users.

- [x] **BUG-020**: `[Live Test]` `[Code Audit]` Crash-log redaction misses names and phone numbers, and the component stack is stored unredacted
  - **Fixed:** tablet `d6f655c`
  - **Where:** `src/api/crashLog.js:33-41`, `src/components/ErrorBoundary.js:42`.
  - **Issue / root cause:** masking is regex-only. Running `redact()` leaves `"Patient Juan Dela Cruz allergy to penicillin"` and `"0917 123 4567"` unchanged. `componentStack` is attached **after** `record()` without `redact()`, although the comment says record() redacted it.
  - **Impact:** the header promises the log "should not be the thing that leaks a patient", but a photographed Diagnostics screen can still show names.

- [x] **BUG-021**: `[Code Audit]` Any counter role can cancel a submitted stock count that is waiting for approval, including someone else's
  - **Fixed:** HMS `2f94d05`
  - **Where:** `backend/app/Modules/StockCounts/Services/StockCountService.php:41` (`OPEN_STATUSES` includes `submitted`) and `:991-1024`. Route `POST /stock-counts/cancel` uses `$countView` (`StockCounts/routes.php`).
  - **Issue / root cause:** there is no ownership check and no separation between counting and cancelling once a count is submitted. Pharmacist, receptionist and doctor accounts can all cancel.
  - **Impact:** a count showing a loss can be discarded before the approver sees it. The reason is required, but nothing ties it to the counter who submitted.

- [x] **BUG-022**: `[Live Test]` `[Code Audit]` The backend never sets a timezone, so "today" for expiry and receiving checks follows `php.ini`
  - **Fixed:** HMS `ff649c7` (PHP only; MySQL NOW()/CURDATE() still follow the DB server)
  - **Where:** no `date_default_timezone_set` anywhere in `backend/app`, `config` or `public`. On this host `php -r 'echo date_default_timezone_get();'` prints `Europe/Berlin` (`C:\xampp\php\php.ini:1996`). Affected: `DrugInventoryService.php:443` and `:449`, `DispensingService.php:645`, `NearExpiryQuarantineService.php:108`.
  - **Issue / root cause:** `GeneralSettingService` stores a timezone, but nothing applies it globally.
  - **Impact:** from 00:00 to 06:59 Manila time, stock expiring "today" is accepted at receiving, the near-expiry window is off by a day, and the server and tablet disagree on dates (see BUG-016).

- [x] **BUG-023**: `[Code Audit]` Switching Stock tabs silently discards unsaved work
  - **Fixed:** tablet `0ab70ee`
  - **Where:** `src/screens/InventoryScreen.js:70` (`<Panel key={tab} />`).
  - **Issue / root cause:** the remount on tab change is deliberate, but a half-filled receipt or count edits are dropped with no "discard changes?" prompt.
  - **Repro:** Receive tab, fill drug, lot, expiry and quantity, tap Counts, tap Receive. The form is empty.
  - **Impact:** lost work at the shelf, which is likely when a tablet is carried around.

- [x] **BUG-024**: `[Live Test]` The app cannot run on web, and the API's CORS would block it anyway
  - **Fixed:** HMS `ae9dee3` + tablet `8a834db`
  - **Where:** `package.json` (no `react-native-web` or `react-dom`), `backend/app/Core/Cors.php:19`.
  - **Issue / root cause:** Metro: `Unable to resolve "react-native-web/dist/exports/View" from "App.js"` (web bundle HTTP 500). Separately, every tablet request carries `X-Client-Channel` (`src/api/client.js:200`), which is missing from `Access-Control-Allow-Headers`. A live preflight confirmed it is not allowed.
  - **Impact:** no browser-based QA or demo is possible, and any future web build fails every API call at preflight.

### Lint / Build / Code Quality

- [x] **BUG-025**: `[Live Test]` React has drifted away from the version React Native 0.81 is built for
  - **Fixed:** tablet `d6c4ff5`
  - **Where:** `package.json:18` (`"react": "^19.1.0"` resolved to **19.3.1**; `react-native` resolved to 0.81.6).
  - **Issue / root cause:** `expo start` warns `react@19.3.1 - expected version: 19.1.0`. The bundled renderer is 19.1.4. `ReactNativeRenderer-prod.js:10606` throws "Incompatible React versions" when they differ. That is the legacy-architecture renderer; Fabric, the default, has no such guard, so the app may still run, but this has not been verified on a device.
  - **Impact:** possible runtime crash or subtle hook failures. Pin with `npx expo install react react-native`.

- [x] **BUG-026**: `[Code Audit]` No lint or typecheck, and tests cover one module
  - **Fixed:** tablet `9df0601` (lint exits 0; 25 warnings left for review)
  - **Where:** repo root (no ESLint, Prettier, tsconfig or jsconfig), `tests/` (only `inventoryViews.test.mjs`).
  - **Issue:** the pure logic other phases depend on has no committed tests in this repo: `authFlow.js`, `dispenseDraft.js`, `scanVerdict.js`, `payment.js`, `secondCheck.js`, `crashLog.js`, `refills.js`, `reportViews.js`. The Phase 10 suites were never committed, as already noted. BUG-010, -016 and -020 would each have been caught by a one-line test.

- [x] **BUG-027**: `[Live Test]` `npm test` prints `MODULE_TYPELESS_PACKAGE_JSON` warnings
  - **Fixed:** tablet `49ba982`
  - **Where:** `package.json` (no `"type"`), `src/**/*.js` imported from `.mjs` tests.
  - **Issue:** Node re-parses each ES-module source as ESM, with the warning and a performance cost. This is harmless today, but it hides real warnings in the test output.

- [x] **BUG-028**: `[Code Audit]` `apiRequest` leaks an abort listener, and the timeout does not cover reading the response body
  - **Fixed:** tablet `3c85d79`
  - **Where:** `src/api/client.js:184`, `:212` and `:227`.
  - **Issue / root cause:** the listener added to a caller's `signal` is never removed. `clearTimeout(timer)` runs as soon as the headers arrive, so a stalled body in `response.text()` has no timeout, which contradicts header comment #4 ("Requests time out").
  - **Impact:** a slow body can leave a spinner (for example the Dispense submit) hanging with no timeout message.

- [x] **BUG-029**: `[Code Audit]` Inventory controllers attribute actions to user #1 when the session has no id
  - **Fixed:** HMS `37c0e87` (same `?? 1` pattern remains in LotRecallTrace, Compounding and NarcoticsVault controllers, outside this audit)
  - **Where:** `NearExpiryQuarantineController.php:40` and `:61`, `PharmacyBatchRecallController.php:62` and `:88` (`$user['id'] ?? 1`), `PharmacyBatchRecallService.php:219`, `:252` and `:449` (`$userId ?: 1`).
  - **Issue:** a missing id is silently recorded as the first user, usually the seeded admin, instead of being refused.
  - **Impact:** quarantine releases, scans and recall changes can be logged under the wrong person.

---

## 4. Fix Log (2026-11-30)

Each bug was fixed in its own commit, on `main` in the repo that owns the code. One commit per bug and repo; BUG-001 and BUG-024 needed a change in both repos. **Nothing has been pushed.**

**Re-verification after the fixes:**

| Check | Result |
|---|---|
| `npm test` | **PASS**: 72/72 (was 39). New: `config`, `localDates`, `crashLog`, `client`, `authFlow`, `scanVerdict`, `dispensing`. No warnings. |
| `npx eslint .` (new) | **PASS**: exit 0, 0 errors, 25 warnings. |
| `npx expo export --platform android` | **PASS**: 2.87 MB Hermes bundle. |
| `npx expo export --platform web` | **PASS** (was FAIL). `expo start --web` serves the sign-in screen with no console errors. |
| `php -l` on all 15 changed PHP files | **PASS** |
| `php tools/check_phase13_roles.php` | **PASS**: 38/38 |
| Live reads | Every protected route still returns 401. `/.git` returns 404. The tablet folder returns 403. An evil `Origin` gets no CORS headers. `/login` with array fields returns 401 (was 500). `/resend-2fa` with no login returns 401 (was 429). |

**Not verified live, because they need a test database or credentials:** the write paths behind BUG-003 to -009, -011, -012, -021 and -029. They were checked with `php -l`, with unit runs against an in-memory SQLite database or by reflection (release refusals, the release-log SQL, recall transitions, the per-address limiter, `mayCancel`, timezone resolution), and by reading the code.

**Actions that code cannot do:**
1. Rotate the SMTP password (BUG-001). Optionally purge `backend/.env` from git history.
2. Production `.env`: with `APP_ENV` not `development` or `APP_DEBUG` off, a failed 2FA email now **stops** a staff sign-in (BUG-003). Make sure mail works before deploying. Set `APP_TIMEZONE` if the hospital is not in Asia/Manila, and `CORS_ALLOWED_ORIGINS` for any extra browser origin.
3. Pull the new npm packages before the next build (`npm install` in the tablet repo).
