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

1. Stop the installation and make a [private backup](BACKUP-RESTORE.md). Restart
   it after the backup. Work in a separate checkout from this point.
2. Fetch tags from the seed remote. Read the changelog and inspect the changes
   between your last merged seed tag and the target tag. Use a pinned tag
   or commit so the rehearsal and installation use the same version.
3. Merge into a rehearsal checkout of your adapted commit. The example assumes
   a remote named `seed` points to the original seed and the adapted checkout
   incorporates `v0.1.4`. Add the remote once if needed. Replace the tags and
   paths with yours.

   ```sh
   git fetch seed --tags
   git diff --stat v0.1.4 v0.1.5
   git worktree add -b upgrade-rehearsal ../lanyard-upgrade HEAD
   cd ../lanyard-upgrade
   git merge --no-commit --no-ff v0.1.5
   git status --short
   ```

4. Resolve overlapping source edits and review the diff. Files in a dedicated
   business folder normally merge cleanly. Installer hooks and source edits
   can conflict when a release changes the same lines. Preserve the incoming
   migration history and dependencies. If a local migration has the same
   number as an incoming migration and has already run anywhere, keep its
   history intact and review a forward migration plan before starting the app.
   If you change `rer-setup.json`, update its SHA-256 in the `setup.sha256`
   entry in `rer-project.json` using `sha256sum rer-setup.json`.
   Stage the resolved source files, then regenerate `sources.lock.json` using
   `node scripts/edition-authoring/cli.mjs lock`. Stage the resulting lock,
   run `node scripts/edition-authoring/cli.mjs check`,
   review the staged diff and commit the rehearsal merge.
   If you need to abandon the rehearsal merge, use `git merge --abort`.
5. For an in-place upgrade rehearsal, restore the archive into an empty checkout
   of the **pre-upgrade** adapted commit, finish setup as the archived owner
   and stop it. From that same checkout, check out the resolved rehearsal
   commit so the restored data stays in place, then run `rer install` and
   `rer setup --answers exports/setup.json --non-interactive` before
   `rer dev`. Use the private copy of the answers from the restore step.
   Setup applies pending local migrations. Use the restored data
   to check your records, business-specific screens and each role you rely on.
   Run `rer verify` with dev stopped.
6. Stop the working installation and take a fresh backup. Apply the tested
   commit, then repeat the install, setup and spot checks. To roll back after a
   migration, restore the pre-upgrade archive into an empty checkout of the
   pre-upgrade revision. Keep the upgraded data available if you need to
   reconcile work recorded after cutover.

The Harbour & Vine rehearsal merged the example folder from `v0.1.4` into
`v0.1.5` cleanly. A deliberate edit to the same installer lines conflicted
with the release's mail-off support. Keeping the release installer and
reapplying the saved answers preserved the branding. The restored rehearsal
database kept its crew record after setup applied migration `0037`.
