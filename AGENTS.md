# Agent instructions

## Launch for review

When asked to launch, run or review this app, run this from the checkout root
and nothing else:

```sh
rer dev
```

- It installs and sets up a fresh checkout by itself and prints progress; a
  first launch can take several minutes. Give the shell tool at least 10
  minutes. If the tool times out, run the same `rer dev` again: it resumes.
- Never run install, setup, reset or deploy for this, and never ask for an
  email, port, password or answers file.
- Give the owner the `RER_READY` address and the `RER_OPEN` link, and ask
  nothing. `RER_OPEN` is a credential: share it only with the owner, in this
  chat. A seed without dev identity prints `RER_SIGN_IN` (its local outbox)
  instead.
- Stop the app with `rer dev --stop`. If a start is refused, the message names
  the cause and the next command: run that command.

Without `rer` on PATH, install it once with `npx -y @runeditrun/rer cli install`
or the installer script: `curl -fsSL https://runeditrun.com/install.sh | sh`.
For the current shell, run `export PATH="$HOME/.local/bin:$PATH"` after installing.

## Work on Lanyard

Read README.md and ACCEPTANCE.md. This is package mode: use the exact pinned
@runeditrun/rer and its exports. Do not add vendored CLI copies.

For a business adaptation, start with [docs/ADAPTING.md](docs/ADAPTING.md).
It names the file and settings entry points and links to a runnable example.
For failed automatic Node or pnpm acquisition, use the pinned recovery commands
in [RUN-LOCALLY.md](RUN-LOCALLY.md#recover-a-tool-download).

For a real owner installation: `rer install`, `rer setup --owner-email EMAIL`,
then `rer dev`. Local email stays in the development outbox. Stop dev before
build, verification or archive transfer. `rer export --output exports/data.rer`
backs up supported data; `rer import --input FILE --yes` requires an empty
destination. `rer reset --yes` removes local data and settings. `rer deploy`
uses the declared owner-account resources; `--dry-run` has no provider effect.

Every private handler checks the current native session, role and ownership.
Agent credentials only prepare drafts. Preserve explicit human approval and
exact revisions. Hours export once; corrections export signed differences.
Do not change deployment, package, Worker, D1 or edition identities.

Keep modules small and tests through public HTTP or CLI doors. Use
`pnpm run test:lanyard` for the product, `pnpm run typecheck` after a build,
and `rer verify` for the full check. Tests never run during build/deploy.
Use the existing test budget. No mock application code or silent fallbacks.

Before heavy work check `sysctl -n vm.loadavg` on macOS; wait if one-minute load
is over 36. Use nice -n 15 and at most two workers, one heavy job at a time.
Stop only processes you started. Never read ~/.env or print secrets.
Keep research outside this public repository. Run Base's publication scan
on the exact tree before every public push; no exclusions or force pushes.
The pinned package ships the scanner at
`node_modules/@runeditrun/rer/scripts/publish-check.mjs`. Run it with `--repo`
pointing at a clean copy of the tree, `--ref HEAD`, and `--public-base
https://github.com/just-every/run-lanyard.git#main`. It also needs pinned
Gitleaks and GitHub repository-visibility access. Treat `INCOMPLETE` as a
partial result and report the missing check.

## Contract documents

Lander-Regenerate: node scripts/contract-docs.mjs write
Lander-Check: node scripts/contract-docs.mjs check

After changing CONTRACT.md, run `node scripts/contract-docs.mjs write CLAUSE-ID`, then
`node scripts/contract-docs.mjs check CLAUSE-ID` for the changed clauses.
Omit the identifiers to refresh every metadata row. Existing journey wording is
preserved; this command synchronizes status, evidence and gaps only. Commit both generated documents with
the contract, then regenerate the edition source lock last.

For `sources.lock.json`, regenerate last with `node scripts/edition-authoring/cli.mjs lock`,
then run `node scripts/edition-authoring/cli.mjs check`. This is the same freshness
check used by Verify; keep the current Base selection when refreshing the lock.

## Agent door verification

`agent-surface.json` declares the native preparation journey included in normal
`rer verify`. Its owner initializer and native identity fixture use production
HTTP handlers, real account admission and D1; fixture signing and mail receipts
stay outside the production dependency graph. For a focused native identity,
approval, replay and Pause diagnosis, run:

```sh
node --input-type=module -e "import {identityProof} from './tests/agent-native.mjs'; await identityProof()"
```

Retain native overlapping-time and insufficient-history refusals. The isolated
`verification.history` fixture supplies only dated native sales and forecasts;
it never writes protocol, account, audit, approval or receipt state. Regenerate
its JavaScript from current native calculation code with
`node scripts/build-agent-history.mjs`. The held round decides the preceding
proposal through the native human door before proposing again. Keep the normal
verification failure exit; never introduce a production verification route.
