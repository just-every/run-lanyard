# Backup and restore

Use a private archive to move or restore a local Lanyard installation. Payroll CSV and incident text downloads serve individual workflows. The archive is the installation-level export.

## Create a backup

From the installation's checkout root:

```sh
rer dev --stop
rer export --output exports/lanyard.rer
```

Stop preview too if you ran it, and let staff sync any punches still queued on their devices before taking the backup. Store the archive privately. It contains staff identity details and work records. Restart the app with `rer dev` when the export is complete. Keep the exact app commit and your setup answers with your recovery instructions.

## Verify and inspect the archive

With the checkout's dependencies installed, run the inventory command.

```sh
node scripts/archive-inventory.mjs exports/lanyard.rer
```

This command reads the entire archive and checks its integrity before printing
row counts by table, the number of stored objects and payloads, and the
exclusions. D1 attachments count as table rows, and R2 attachments count as
objects. The command leaves the live installation untouched and prints no
staff records or filenames. Save its output beside the archive and compare it
with your expectations before removing the source or upgrading.

For a move to another product, the archive is newline-delimited JSON. Its
manifest gives table names and column definitions. Each part has items that
carry table rows or ranges of base64-encoded object bytes. Lanyard's
`l_records` rows have a `kind` and a JSON `data` field. Logbook rows hold
attachment references, and `l_log_files.object_key` connects the file records
to the archived `FILES` objects. Use the normal payroll and incident downloads
when those are the files your destination expects. A different app needs its
own field and import mapping.

## Restore into an empty installation

Use a separate checkout of the exact adapted commit that made the backup.
Start from an empty local installation and import before running setup or dev.
For an upgrade, see the [upgrade rehearsal](UPGRADE.md).

```sh
git worktree add --detach ../lanyard-restore ADAPTED_COMMIT
cd ../lanyard-restore
umask 077
mkdir -p exports
cp /private/path/setup.json exports/setup.json
rer install
rer import --input /private/path/lanyard.rer --yes
rer setup --answers exports/setup.json --non-interactive
rer dev
```

Put the archived owner's email in `OWNER_EMAIL` in the private setup file.
Include the original branding settings for an adapted app. For default branding,
`rer setup --owner-email original-owner@example.com` also works. Import
refuses a populated destination and rejects damaged archives.
Some older launchers require a checkout-relative answers path. The copy
under `exports/` is ignored by Git.

The archive includes owner and staff identities, schedules, hours, payroll files,
import originals and journals, scoped access grants, product settings such as
clock rules and logbook fields, and retained D1 and R2 attachments. Sessions,
sign-in links, agent and device credentials, managed Business connection and
policy state, browser queues, and installation branding are outside the backup.
Reapply setup answers and reconnect any managed Business or mail provider.
Sign in again and issue fresh credentials as needed. These commands use local
storage. Hosted data transfer needs a separate supported provider procedure.

## Check the restored installation

Open the private `RER_OPEN` link as the original owner and select
**Finish setup** again. The archive keeps the owner claim and work history.
The local first-run confirmation is recorded for the new installation.
Check **People**, the published schedule,
timesheet history and payroll batches. Download a historical batch and logbook
attachment, check the import journal, and try a saved search. Have a scoped user
sign in again and exercise an allowed action and a refusal at another site.

## Preserve erasure decisions

An erasure fence in the destination prevents an earlier archive restoring an erased identity. When restoring an old archive after erasure, provide a later archive as the journal:

```sh
rer import --input OLD.rer --journal LATER.rer --yes
```

A destination or later journal holding the erasure fence refuses the earlier archive. An old offline backup cannot know about a later erasure. Protect and retire older copies yourself.

## Remove access

In **People**, select **Edit** on the person's row, clear **Active** and select **Save person**. Deactivation revokes that person's app access immediately while retaining employment records. In **Agent access**, select **Revoke credential** to revoke a preparation key.

**Erase unused staff** applies only to unused, never-invited, manually created people. It replaces identity details and records a restore fence. It does not erase employment history or imported identities. Deactivate people whose records must be retained.

## Remove local data

`rer reset --yes` destroys local data and settings. Export first if you need to keep them. Run it only in the installation you intend to remove, with the app stopped.
