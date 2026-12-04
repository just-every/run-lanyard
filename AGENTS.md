# Lanyard: agent instructions

Lanyard is a Run Edit Run seed at just-every/run-lanyard with the run site run-lanyard.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Lanyard

Read [README.md](README.md) and [ACCEPTANCE.md](ACCEPTANCE.md). Use the Node
and pnpm versions pinned by the checkout. Keep the deployment, Worker, D1,
package and edition identities stable.

Supply the approved owner mailbox and company profile via private setup answers.
Use `BUSINESS_COUNTRY` for the country whose pay rules apply and a currency with
two decimal places. Explicit `VENUE_TIMEZONE` and `BUSINESS_CURRENCY` take
precedence. In `company.people`, give each person a name and work email. Keep
the company checkout private because setup writes these details into it.
Only the owner can activate and invite the candidates prepared by setup.

Check the live native session, role and ownership in each private handler.
Agent credentials prepare drafts. Preserve explicit human approval, exact
revisions, comparison consent, audit and erasure. Hours export once and
corrections export signed differences. Reinvite staff after archive restore.

Run the affected public-door journeys with `pnpm run test:lanyard`,
`pnpm run test:archive` or `pnpm run test:site`. Run `pnpm run typecheck`
after a build and `rer verify` for the full check. Keep tests within the budget.
Run Base's publication scan against the exact tree before every public push.

Lander-Regenerate: node scripts/contract-docs.mjs write

Run `node scripts/contract-docs.mjs check` after regenerating contract documents.
Stage the final source changes, then regenerate and check `sources.lock.json`
with `node scripts/edition-authoring/cli.mjs lock` and
`node scripts/edition-authoring/cli.mjs check`.
