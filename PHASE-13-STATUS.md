# Phase 13 — pharmacy inventory on the tablet

**Built: all six sub-phases.** One is read-only by decision: destruction stays
an admin job. Nothing has run on a tablet or against the live server yet.
Phase 13 is optional (Track D) and sits outside Milestones 1 and 2.

| # | Sub-phase | State |
| --- | --- | --- |
| 13.1 | Scan-driven goods receipt | **Done**: GS1 pack codes fill medicine, lot and expiry from one scan |
| 13.2 | Stock transfer | **Done**: uses the `/stock-transfers` send → in transit → receive workflow, not the instant move |
| 13.3 | Stock / cycle count | **Done**: blind count, scan-to-line, found stock; approval stays on the desktop |
| 13.4 | Near-expiry quarantine | **Done**: sweep on demand, release with a reason; expired lots cannot be released |
| 13.5 | Recall sweeps | **Done**: lots pulled, patient count (no names), forward-only status moves |
| 13.6 | Destruction records | **Read-only**: the destroyed log; recording one stays admin-only |

New rail item: **Stock**, between Verify and Reports.

---

## The role decision

Up to now the pharmacist could *read* all inventory but write none of it.
Phase 0.5 kept stock writes admin-only on purpose, and `src/api/inventory.js`
said Phase 13 would decide. The decision was: **shelf work yes, destruction no.**

| Action | Pharmacist | How it was opened |
| --- | --- | --- |
| Receive stock (`POST /drug-inventory/receive`) | ✅ | `role_access.php` grant |
| Quarantine sweep and release | ✅ | `role_access.php` grant |
| Recall status (`POST /drug-inventory/recalls/status`) | ✅ | `role_access.php` grant |
| Start / enter / cancel a stock count | ✅ | `StockCountService::COUNTER_ROLES` + `'pharmacist'` |
| Make / send / receive a transfer | ✅ | already open: `StockTransferService::STAFF_ROLES` |
| **Approve or reject a count** | ❌ | unchanged: admin or accountant, never the counter |
| **Destroy stock** | ❌ | not granted: admin-only on the desktop |
| Instant `/drug-inventory/transfer`, raise a recall, edit the catalog | ❌ | not granted |

Stock counts were opened through the role constant, not a grant. That is the
pattern `StockTransferService` already uses, and the service checks the role
inside its own methods (`in_array($user['role'], COUNTER_ROLES)`), which a
route grant would not reach.

**Verified** with a 38-case check against the real `RoleAccess` class and the
real role constants, in the same style as the Phase 0.5 check: every grant
above allows, every refusal above denies, and receptionist, doctor, nurse,
patient and accountant are unchanged. **ALL 38 PASS.** It touches no database.

---

## 13.1 Receiving

One receipt is one lot of one medicine into one location, which is what
`receiveStock()` takes. A delivery is several boxes, so after a save the
location, supplier and invoice stay filled and only the pack clears.

**The scan.** Most medicine packs carry a GS1 DataMatrix holding the product
number, expiry and lot in one code. `parseGs1()` reads both forms a scanner
hands over (raw with FNC1 separators, and the bracketed `(01)…(17)…(10)…`), and
reads expiry day `00` as the last day of the month, as GS1 specifies. The product
number is looked up through the existing `/dispensing/scan/lot`, trying the
GTIN-14 and the EAN-13 inside it, because the catalog usually stores the EAN.

A code that is not GS1 (a plain EAN, or a lot number) goes to the same lookup.
A lot it already knows fills the medicine and expiry and says the receipt adds
to that lot. A code nothing recognises is offered as the lot number, with a
warning to check it against the box. The tablet never guesses a medicine from a
number on its own.

**A plain number like `10ABC` is not read as GS1.** Without a symbology prefix,
a code only counts as GS1 if it starts with a GTIN. Otherwise a lot number
starting with `10` would be read as "lot = ABC".

The form re-checks what `receiveStock()` checks, so problems show next to the
field. The server still checks everything. One difference: stock expiring today
or earlier is refused here **and** by the server, with a message that says not
to shelve it. There is a confirm step, and the button stays busy until the
server answers. Writes are never retried, so one box cannot be received twice.

## 13.2 Transfers

Built on `/stock-transfers`, deliberately not the instant
`/drug-inventory/transfer`. The sender sends, the stock is in transit, and the
receiver confirms what arrived. Each lot defaults to "arrived in full". A lower
figure needs a short reason, and "other" needs an explanation. So a box lost
between the store room and the counter becomes a recorded loss rather than a
number that quietly stops adding up.

A new transfer is a request or a send. Lots can be named or left to the sender,
oldest expiry first. The source list leaves out expired lots and caps each
quantity at what is there.

## 13.3 Counts

- **Blind count.** The quantity on file is hidden until a number has been
  entered for that line. Showing it first invites counting to the expected
  figure, which is how shrinkage goes unnoticed. After entry the difference
  shows, so a typo is caught there and then.
- **Reasons fit the direction.** A loss offers only loss reasons and a gain only
  gain reasons, as `normalizeLine()` enforces. "Other" needs a note.
- **Scan to find the line.** The lot number on the sheet is tried first, then
  the server's lookup. Several lots of the same drug jump to the first one not
  yet counted.
- **Found stock.** Stock on the shelf but not on the sheet can be added: drug,
  lot, expiry, quantity and a gain reason.

**A data-loss trap, found and avoided.** `saveCounts()` deletes a count's
found-stock lines and re-inserts whatever the request's `added` holds. A client
that sent only the lines it edited would **silently erase found stock entered on
the desktop.** `countSaveBody()` always re-sends every existing found line, with
any edit applied, and a test covers it. Sheet lines are the opposite: only
touched ones are sent, so pressing Save does not restamp `counted_by` on lines
someone else counted.

Submitting needs every line counted and every difference explained. Approval
happens on the desktop, by an admin or the accountant. A sent-back count shows
the approver's reason and can be recounted.

## 13.4 Quarantine

Lists the locked lots, with the server's own urgency buckets and its threshold
setting. The sweep can be run on demand instead of waiting for the nightly one,
with a confirm step because it locks lots everywhere. A release needs a reason,
which the backend stores on the lot and in `pharmacy_quarantine_logs`. It is not
written to `hipaa_audit_logs`; see the findings below.

**An expired lot has no Release button.** The backend only asks for a reason.
But an expired lot back in the dispensable pool is exactly what the lock exists
to prevent, so the tablet does not offer it. An expired lot leaves the shelf by
destruction or return, both desktop jobs.

## 13.5 Recalls

Recalls are raised on the desktop, where the advisory and the patient outreach
live. On the tablet you see which lots are pulled and move the recall on, forward
only: active → quarantined → returned to supplier → closed. Closing needs a
note. Re-opening is a desktop correction.

The detail shows **how many** patients received the lot, never **who**. A
counter tablet is seen by whoever is at the counter, and the outreach list
belongs on the desktop.

## 13.6 Destruction

Read-only list with the date presets the reports use. A note says recording a
destruction is an admin job, done with the witness present.

---

## Verification

| | |
| --- | --- |
| Role check | **38/38 pass** against the real `RoleAccess` and role constants: `php tools/check_phase13_roles.php` |
| PHP lint | `role_access.php`, `StockCountService.php`: no syntax errors |
| New JS suite | `tests/inventoryViews.test.mjs`: **39 tests, all passing** (`npm test`) |
| Bundle | clean, exit 0, **2.73 MB** Android bundle (2.72 MB before) |
| Imports / theme | every named import and every `THEME.x.y` used by the new screens resolves |

**Not verified:**

- **Nothing was exercised against the live database.** Every write here moves
  real stock, and the test pharmacist's password is still not mine to reset. Run
  `docs/UAT-SCRIPT.md`-style cases for receive / transfer / count / release on
  the test database before anyone uses this at a shelf.
- **No device.** Camera decoding of GS1 DataMatrix is untested on hardware,
  like every scan in this app (still the biggest unknown since Phase 1).
- **The earlier suites are not in this repository.** PHASE-10-STATUS.md
  reports 13 suites / 467 assertions, but those test files were never committed,
  so they could not be re-run here. This phase's suite is committed under
  `tests/`.

## Findings worth raising (not fixed here)

1. **`updateRecallStatus()` writes no audit row and does not check the recall
   exists.** An unknown id returns "updated". The recall is a safety record,
   so its status changes belong in `hipaa_audit_logs` like dispensing's do
   since Phase 10.6.
2. **Nothing in the DrugInventory module calls `AuditLogger`.** Receiving,
   quarantine sweeps and releases, and recall moves are traceable through the
   stock ledger and `pharmacy_quarantine_logs`, but none of them reach
   `hipaa_audit_logs`. That is the same gap Phase 10.6 closed for Dispensing.
3. **Approval separation is only as strong as the accounts.** The rule that the
   counter never approves holds by role (pharmacists cannot approve at all) and,
   for admin or accountant counters, by the service's own same-person check. If
   one person holds both an admin and a pharmacist login, that is a staffing
   question, not a code one.
