# Changelog

## Unreleased

## 0.1.16 (2026-12-30)

Saving or approving a weekly pattern no longer warns about a published shift that the person's dated availability already covers.

**What was wrong.** Someone could be available for a whole day by date and have a weekly pattern that covered only the morning. The roster accepted the shift, but saving the pattern said it collided with that shift. The warning and the roster now follow the same rule.

**What still warns.** A shift that touches time the pattern marks unavailable is still listed, and publishing it is still refused. A shift that takes the week past the maximum hours is still listed. So is a shift that neither the pattern nor dated availability covers in full.

**Limits.** Tried with fictional people and shifts, not on a live roster. A warning you already saw does not change. Save or approve the pattern again to see the new answer.

**Updating.** Back up first. There are no new migrations from 0.1.15 and no settings to change.

**Going back.** Stop 0.1.16 and take a private backup. Run the signed v0.1.15 on a separate copy of the current database with the same settings, so later shifts, patterns and approvals stay. The unneeded warnings return. Do not rewind the database.

## 0.1.15 (2026-12-16)

Schedule puts the weekly roster directly below Today. Managers can switch weeks, check publication status and open the inbox or editor above the grid. On phones, pick a day to see its shifts and coverage. Schedule changes are grouped by shift.

Back up before updating. There are no new migrations from 0.1.14. Legacy offers without a recorded shift revision still require a refreshed case, fresh acceptance and approval.

## 0.1.14 (2026-12-12)

Pins RER CLI 0.2.245 so native owner Open in local preview and demo follows the app’s sign-in destination. The installation and recovery check uses two independent fresh clones with complete Git objects so local upload-pack does not trigger recursive fetches.

Business can verify the active owner and revoke individual access tokens. Back up first and keep settings and unexpired denials. For upgrades from 0.1.12, apply migrations 0040 and 0041 in order. Keep any existing entries in the migration ledger.

## 0.1.13 (2026-12-12)

Business can now check that the active owner matches the installation before opening Lanyard. Lanyard also honors individual Business access token revocations and keeps those denials in backups.

Back up first. Preserve settings and data, apply migrations 0040 and 0041 in order and rebuild with rer 0.2.238. Keep unexpired token denials during recovery as described in docs/BACKUP-RESTORE.md.

## 0.1.12

- In a fresh installation without company answers, the owner can use **Morning coverage** from Schedule's template picker to draft an unassigned Monday shift from 9 am to 1 pm. Publishing still requires the existing review and approval.
- Explicit company setup answers can prepare inactive staff records in People for the owner to review. The owner still activates people and invites them separately.
- Pins `@runeditrun/rer` to `0.2.208`. No migrations.

## 0.1.11

Lanyard reads right for any business, and its brand colour drives the shell accent.

- **Location everywhere a person reads a site.** Replaced user-facing `Cafe` / `cafe` wording with `Location` / `location` across UI labels, headings, empty states, messages, incident/print exports, and the Spanish staff catalog (`Ubicación`), while leaving internal identifiers, database columns, migrations, query parameters, and API field names unchanged. Replaced cafe-specific placeholders (`Baristas and counter`, `Ocean Beach`, `Barista`, `Dinner`) with industry-neutral examples.
- **Brand colour drives the main shell accent.** Wired `PRIMARY_COLOR` (and `src/branding.json`'s `primaryColor`) through `--rer-brand-accent` / `--rer-brand-accent-text` to drive `--accent`, `--accent-button`, `--accent-deep`, and `--accent-ink` in `public/fonts/fonts.css` and `public/app/*.css`, keeping crimson as the fallback when no brand colour is set (and keeping semantic error/alert states in claret).
- **Setup pending for the rer operator.** The operator sees a waiting page while the owner finishes setup. After setup, reopening the workspace with the same session gives the operator read-only access. This release pins rer 0.2.180.

## 0.1.10

One pay fix to 0.1.8, found in review, and two smaller ones. Install this instead of 0.1.8 or 0.1.9.

- **On a policy-classified template, a week outside the US no longer gains a US weekly overtime premium from how 0.1.7 exported it.** 0.1.8 decides from 0.1.7's exported files whether a policy-classified workweek had the United States weekly threshold, and it took a file that left the week over 40 hours with at most 40 of them regular as proof, even when an employer's daily, double-time, seventh-day or consecutive overtime rule had produced that overtime. A company outside the US with such a rule could then be paid half-time on the week's regular hours above 40 on the next export after the update (for example 5 hours at 20.00: AUD 50.00). This happened to a week 0.1.7 exported all regular, corrected to daily overtime and corrected back, to a week whose first file already held daily overtime and that a 0.1.7 correction left all regular (a long Monday corrected, a missed Saturday added), and to such a week when hours were added to it after the update. Now a week's 0.1.7 files show the US threshold only where the week's own policy cannot explain their overtime: the first exported file after which the week stood over 40 hours and showed either way decides (more than 40 regular: not US; 40 or fewer, where the time exported by then would have more than 40 regular hours without the threshold: US), and a file whose overtime the week's own daily, double-time, seventh-day or consecutive rules explain decides nothing. Overtime still paid that way at the last 0.1.7 export is kept, and a week the files do not show either way follows the country in force when it ended (a US company's week whose only overtime came from its daily rule stays under the US weekly threshold). A US week whose overtime 0.1.7 reversed after a change of country is still put back once, and overtime 0.1.7 paid after a change to the US is never taken back. A week a company outside the US exported all regular, that 0.1.7 then paid US overtime on after a change to the US and took back after a change back, keeps 0.1.7's final pay: no overtime. Pay 0.1.8 already exported stands: overtime 0.1.8 paid is not taken back. Where 0.1.8 read such a week as a US week without paying anything for it, the week now follows its own policy. A week kept under the US weekly threshold so that overtime already paid is not taken back stays under it for hours added to it later. Hours-only templates with a `weekly overtime premium` line are unchanged: a week whose premium 0.1.7 paid after a change to the US and took back after a change back is paid again once.
- **Lanyard starts on a fresh checkout again.** 0.1.8 reads setup's country list from `rer-setup.json`, which the local development server was not allowed to serve, so `rer setup` and `rer dev` on a new checkout stopped with "Failed to load url /rer-setup.json". The file is now on the server's allow list.
- **Amounts outside the US are not labelled USD.** The labor-cost card read "published schedule · USD estimates" beside A$ amounts; it now names the company's currency, as do the messages for approved pay inputs, burden per hour and tip pool totals.

## 0.1.9

- `rer signin --as operator` opens Schedule, People, Time, Payroll and Settings in read-only mode. Lanyard adds the reserved member as staff on its first workspace visit. The account cannot make changes, receive email, download payroll or approve work.

## 0.1.8

Two fixes to 0.1.7's country and currency, found in review. Install this instead of 0.1.7.

- **A change of country no longer reverses overtime that was already paid.** In 0.1.7, changing a US company's country (in People, or by a setup answer on an installation already in use) made the next pay export carry a negative `weekly overtime premium` line for every past week whose premium had been exported, and a policy-classified template moved those weeks' overtime back to regular hours. A change now starts on the day it is saved: once any pay has been exported, workweeks that ended earlier keep the rules they were paid under, and the People card lists those dates. With nothing exported yet the change covers the company's hours from the start. One migration, 0039_lanyard_region_history.sql, adds the list of earlier regions to the company settings. 0.1.7 recorded no date when it changed a country, so on those installations a workweek's own exported pay decides: a week whose overtime premium was exported stays a US week, and a classified week that any exported file left over 40 hours with overtime keeps its overtime. If 0.1.7 already reversed a premium in a file you exported (a negative `weekly overtime premium` line, or classified overtime moved back to regular), the next export after this update puts it back once. A week that 0.1.7 moved off US before any file showed its overtime (the premium not yet exported, or a classified week exported at 40 hours or less) follows the company's current country. A payroll draft prepared under 0.1.7 with a policy-classified template is refused at export after the update; prepare it again.
- **Setup's country and currency seed a new installation only, and a bad answer no longer takes Lanyard down.** In 0.1.7 an answer such as `USA`, `United States`, `Australia`, `JPY` or `KRW` made every page, the shared clock and the scheduled reminders fail until the answer was corrected. Setup now offers the ISO country codes and the ISO currencies that have cents, and refuses anything else. In the app an answer that is no country or currency is never applied: the owner's Country and currency card in People says what setup answered, and everything else works. A country's English name (`United States`, `Australia`, also `USA` and `UK`) is read as its code. Once anything has been saved, setup's answers no longer change the country or currency; the same card says when they differ, and the owner saves the change there. Seeding from setup and every owner change are recorded in the audit history.

US owners: since 0.1.7 a pay export that carries money (premium, paid leave, differential or holiday amounts) ends with a `currency` column (`USD`). It is the last column; a payroll provider that checks the number of columns needs it added to the import.

Job-segment rates on shift and time rows, and the scheduled-cost comparison data, use the company's currency.

## 0.1.7

My hours and pay (EARN-001) shows each day's approved hours and pay, and tip shares by cafe.

A company outside the United States. Setup asks for the company's country and currency (`BUSINESS_COUNTRY`, `BUSINESS_CURRENCY`, filled from the business profile; defaults `US`, `USD`), and the owner can change them in People. Money everywhere shows in that currency (`A$20.00`), and pay exports with money columns carry a `currency` column (mapped templates offer it as a field). Lanyard's maintained United States pay rules (federal weekly overtime, state overtime, premium and sick-leave presets, tip credits, federal holidays) apply only to a US company; elsewhere no weekly overtime premium is added and those presets are refused. The roster's shift location field is labelled Location, not Cafe. One migration: 0038_lanyard_region.sql adds the country and currency to the company settings; existing installations keep US and USD until setup or the owner says otherwise.

Updates the pinned RER CLI from 0.2.160 to 0.2.176 (its release scan reads blobs in batches).

## 0.1.6

The staff app, shared clock and report emails use the company name entered during setup, with long names wrapping on desktop and mobile. Updates the pinned RER CLI to 0.2.160.

The SCHEDULE-001 browser journey reopens a saved draft while its live preview is still loading, and names every request in flight when it times out.


## 0.1.5

Lanyard 0.1.5 moves the RER CLI pin from 0.2.98 to 0.2.144 so a business can set Lanyard up without a mail provider, and adopts Base's current agent door. **Back up first** (`rer export`, or the authenticated transfer client for a hosted copy), then `pnpm install --frozen-lockfile` and `rer setup` locally or `rer deploy --environment <name>` hosted. One migration: 0037_agent_door_relay_privacy.sql.

- **Mail off.** `MAIL_PROVIDER=none` needs no sender or key and sends nothing: the sign-in page offers no email form, `/auth/magic-link` refuses as `mail_unavailable`, and the owner signs in with `rer signin` from the deployment checkout. Setup offers "Turn off outbound email" (MAILOFF-001).
- **Hosted mail settings reach the Worker.** `deploy.json` now declares `MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_RELAY_URL` and `MAIL_ACCOUNT_ID` as optional public settings, and `MAIL_API_KEY` is optional. Before, a hosted `rer deploy` never bound `MAIL_PROVIDER` or `MAIL_FROM`, so hosted sign-in mail and invitations could not send. A staff invitation without a working sender is refused before it is recorded.
- **The agent door.** Base rer-v0.2.144's door runtime: no Business token is admitted before a signed policy binds the installation's Business; Business authority needs a positive, durable "not stopped" read; a detached Business's tokens, held calls and relay pulls are refused. Migration 0037 removes only provably cross-Business relay memberships and recreates the two relay audit triggers (Base default-seed 0043). Agent erasure stays on the 0.2.98 copy.

## 0.1.4

Lanyard's work since 0.1.3 (25 Oct), released so its demo opens current code. 10 migrations are added (0027_report_delivery_approvals.sql … 0036_agent_door_upgrade.sql, all listed in RELEASE.json); the RER CLI pin is 0.2.98.

- CLOCK-004: managers see a live attendance board (scheduled, present, on break, late, not in, no-show, offline captures, wrong-cafe networks and open conflicts) and per-cafe late and no-show alerts they record handling, call out for cover, and that close only on a received punch or approved time.
- CLOCK-006: owners set clock-in and clock-out questions (breaks, injury, cash tips, custom yes-no or number) with Spanish text and versioned wording; answers stay on the punch, a missed break or flagged answer opens an exception, an injury a private safety follow-up for the cafe's managers, and declared tips are listed for managers.
- SCHEDULE-006: managers move, reassign or cancel a published shift with a reason as a new week revision; each shift's history (who, when, why, acknowledgments, notice state) is readable by managers and the employees on it, two revisions compare by person and cafe, and the week's change log exports as CSV.
- COST-002: managers see each person's in-week overtime projection from recorded time plus remaining shifts, with the premium estimate and substitutes they can give a remaining shift to; pending pickups and swaps show projected overtime before approval.
- BREAK-001: staff time paid rest and unpaid meal breaks on the clock; a per-cafe break policy turns missed, short or late meals and missed or short rests into exceptions with optional meal/rest premium lines in payroll, employee waivers and break attestations.
- TIME-003: flagged time stays an open exception until a manager resolves it with a reason; employees request missing or corrected time with an attestation and confirm time entered for them.
- TIME-009: the approval list shows each waiting timesheet's scheduled, captured and payable times, variance, breaks, network, job, cost and running week; approvers edit with a reason or send time back to the employee.
- COVER-002: managers post open shifts to eligible staff or a pool with approved pickup or manager approval; one approval assigns the shift and closes the other requests; template position-only rows post as open shifts.
- CLOCK-007: owners limit a cafe's clock-in and clock-out to approved IP ranges or enrolled store browsers, refusing or flagging other networks; each punch records only its network address and which approval matched.
- TIME-007: owners set a clock-out reminder and longest punch per cafe; a forgotten clock-out stops counting at the scheduled end (or the cap), is held from approval and payroll, and is confirmed or corrected by the employee or a manager.
- COVER-001: staff offer a shift to an eligible coworker or propose an exchange; the coworker agrees and a manager of the shift's cafe approves, with every check rerun and overtime shown first.
- AVAIL-001: weekly availability patterns with available, preferred and unavailable blocks, effective dates, one-off dates and weekly hours, optional manager approval, and collision lists.
- SCHEDULE-002: managers copy days between weeks, save and apply week templates and add recurring shifts with end dates and skipped dates, each as a rechecked draft.
- BREAK-002: owners turn on an automatic meal deduction per cafe; staff confirm or report the meal at clock-out, and reported or unanswered meals are flagged for approval.
- SCHEDULE-005: managers print the published week as a PDF by cafe, position or person, each copy recorded and marked superseded when the week changes, and open a read-only wall display.
- LEAVE-002: blackout dates and absence limits per cafe or position refuse or flag time-off requests, conflicting approvals need an override reason, and managers see a team leave calendar.
- TIME-006: owner clock-in rules per cafe and position refuse or flag early clock-ins and refuse, flag or allow clock-ins without a shift; flagged time waits for a manager.
- TIME-008: managers filter waiting timesheets by cafe, position, dates and state and approve the shown revisions at once; changed, flagged, foreign or own items are skipped with reasons.
- ROSTER-004: staff see who's working at their cafe (name, position and times of published shifts); managers set each cafe to whole team or own position and hide people for safety.
- Run the hosted demo on rer 0.2.30's native Worker Loader host: refresh every recorded Base copy from `rer-v0.2.30`, take Base's run-demo workflow, and drop the container observer and instance type.
- Carry the woven green Lanyard style through the run site, sign-in, setup and app, with shared tokens and self-hosted Piazzolla and Work Sans.
- Build the marketing homepage, installation page and Markdown owner guides as a static run site; keep publishing disabled by default.
- Reflect the durable owner claim in the installed Lobby before the first-run review.
- Update the pinned rer package to 0.2.21.
