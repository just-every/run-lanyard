# Upgrade an adapted installation

Keep your adaptations in their own commits and put business-specific inputs in a
dedicated folder. Keep a private copy of the setup answers and the exact commit
running the business. Setup applies `APP_NAME`, `PRIMARY_COLOR` and optional
`APP_SCHEDULE_LABEL` (the Schedule tab and its browser title) to the installed app.
These overrides live in ignored local state. Settings created through the app
travel with the data backup. Earlier releases wrote branding directly to
`src/branding.json`. Save those values as setup answers before upgrading and
use the incoming seed defaults for that file.

## Rehearse with data

### Back up and merge the seed release

Stop the installation and make a [private backup](BACKUP-RESTORE.md).
Restart it after the backup. Work in a separate checkout from this point.

Read the changelog and inspect the changes between your last merged seed tag
and the target tag. Use a pinned tag or commit for both the rehearsal and
installation. This example assumes a remote named `seed` points to the
original seed and the adapted checkout incorporates `v0.1.4`. Add the
remote once if needed and substitute your tags and paths.

```sh
git fetch seed --tags
git diff --stat v0.1.4 v0.1.5
git worktree add -b upgrade-rehearsal ../lanyard-upgrade HEAD
cd ../lanyard-upgrade
git merge --no-commit --no-ff v0.1.5
git status --short
```

### Resolve conflicts and lock the rehearsal commit

Review the diff and resolve overlapping source edits. Files in a dedicated
business folder normally merge cleanly. Installer hooks and source edits can
conflict when a release changes the same lines. Preserve the incoming migration
history and dependencies. If a local migration has the same number as an
incoming migration and has already run anywhere, keep its history intact and
review a forward migration plan before starting the app.

If you change `rer-setup.json`, use `sha256sum rer-setup.json` to update
`setup.sha256` in `rer-project.json`. Stage the resolved source files.
Regenerate `sources.lock.json` with `node scripts/edition-authoring/cli.mjs lock`,
stage the lock and run `node scripts/edition-authoring/cli.mjs check`.
Review the staged diff and commit the rehearsal merge. Use `git merge --abort`
if you need to abandon the merge before committing.

### Upgrade the restored checkout

Restore the archive into an empty checkout of the **pre-upgrade** adapted
commit, finish setup as the archived owner and stop it. In that checkout,
switch to the rehearsal commit to keep the restored data in place.
Use the private copy of the answers from the restore step.

```sh
rer install
rer setup --answers exports/setup.json --non-interactive
rer dev
```

Setup applies pending local migrations. Check your restored records,
business-specific screens and each role you rely on. Stop dev and run
`rer verify`.

### Apply the tested commit

Stop the working installation and take a fresh backup. Apply the tested
commit and repeat the install, setup and spot checks. To roll back after a
migration, restore the pre-upgrade archive into an empty checkout of the
pre-upgrade revision. Keep the upgraded data available to reconcile work
recorded after cutover.

The Harbour & Vine rehearsal merged the example folder from `v0.1.4` into
`v0.1.5` cleanly. A deliberate edit to the same installer lines conflicted
with the release's mail-off support. Keeping the release installer and
reapplying the saved answers preserved the branding. The restored rehearsal
database kept its crew record after setup applied migration `0037`.
