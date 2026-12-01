# Move in

Bring staff details into Lanyard with a Deputy, When I Work or Homebase export or a Lanyard Staff CSV. You can also import historical worked minutes from a separate reviewed CSV. Each file can contain 1–100 staff rows and up to 100,000 UTF-8 bytes.

## Move staff from Deputy

In Deputy, open **People** → **Add People** → **Bulk import and update** → **Update team members** → **Download** and choose **CSV**. Upload that file under **Import staff** in Lanyard and preview it. This Deputy download covers active team members. [Deputy export instructions](https://help.deputy.com/hc/en-au/articles/5898002694287-Bulk-import-or-bulk-update-team-member-data#h_01GY6CYBY9PKBJ1M41B4TKC30D)

Lanyard uses **Deputy ID** as the stable source identifier, joins **First Name** and **Last Name**, and carries over **Email** and optional **Payroll ID**. The preview lists every column kept only in the private original CSV, including any custom columns. Review locations, roles, rates and missing payroll IDs in **People** before activating staff. Export shifts, leave, timesheets and payroll history separately from Deputy. The preview reports missing required values and duplicate IDs, emails or payroll IDs by line. Fix those rows before applying.

## Prepare a Lanyard staff file

Use UTF-8 CSV with exactly these headings:

```csv
staff_id,name,email,payroll_id
```

Give each person a stable staff ID and a unique email. Payroll IDs can be blank during move-in, but must be set before exporting hours.

Read the [Staff CSV reference](STAFF-IMPORT.md) for quoting, limits and validation. For other source formats, map your staff data to these columns first.

## Preview before applying

1. Sign in as the owner and open **Import staff** from your account menu (top right), or **Import a staff CSV** in **People**.
2. Choose the **Staff CSV file** and select **Preview import**. To work from CSV text, open **Paste CSV instead** and select **Preview pasted CSV**.
3. Review the counts, diagnostics, conflicts and **People in this file**. Preview does not change staff records.
4. Fix the source and preview again if anything is wrong.
5. Review **Exact reviewed CSV**, tick **Apply this exact preview**, then select **Apply reviewed import**.

Apply uses the exact CSV and fingerprint you reviewed. Changing even whitespace needs a new preview. Existing people are never overwritten. Resolve conflicts before applying; do not expect the importer to merge records silently.

## Import from Homebase

In the Homebase dashboard, open **Team → Roster** and download the employee roster as CSV. In Lanyard, sign in as the owner, open **Import staff**, and upload the file under **Import from Homebase**. Review the staff list and line-level messages, then select **Apply Homebase import**. Use **Import jobs** to resume, view the journal or undo. Uploading the same bytes again opens the existing job. [Homebase employee roster export](https://www.joinhomebase.com/free-employee-database)

The preview shows where each CSV column goes. Lanyard uses **First Name** and **Last Name** (or **Name**), **Email Address**, and **Payroll ID** when present. It uses employee IDs for source matching when available and otherwise identifies people by email. Extra columns such as phone, role and hire date stay in the original CSV. Download it from the job journal, which also shows the column mapping. Shifts and payroll history require a separate migration.

Upload up to 100 rows and 100,000 UTF-8 bytes. Rows with the same mapped staff values appear as warnings and create one staff record. Lanyard requires a unique, valid email for each person. Correct missing or invalid emails and conflicting rows before applying. Imported people start inactive and uninvited. The included fixture uses synthetic data. [Homebase team member fields](https://support.joinhomebase.com/s/article/Step-2-Adding-Your-Team-to-Homebase)

## Finish the import

Open **Import jobs** and inspect the job's state and checkpoint. A request processes at most ten rows. Use **Resume import** until the job is completed. Resume continues the retained plan. Previewing the same file links to the existing journal, including when a job is still running or has been undone.

Open **View job journal** to inspect originals, batches and effects. The journal contains personal data and the retained source CSV; keep it private. Operations stay with the owner identity that created the job.

Imported people begin inactive with the staff role. In **People**, review each row, select **Edit** to activate the person and set any missing payroll ID, position, rate and home cafe, then **Invite to Lanyard** → **Send invitation**. Import itself grants no access and sends no invitation.

## Undo or roll back

For a completed job, open **Resume or undo** and select **Undo import**. For a partially applied job, use **Roll back partial import**. Continue with **Resume import** while undo or rollback is still in progress.

Undo removes untouched imported people. It preserves people who have since been activated, edited or used in availability, leave, shifts, clocks, timesheets or payroll. Inspect the journal for conflicts rather than assuming the whole job disappeared.

Undo and rollback keep the journal and original CSV. They are not personal-data erasure. Imported identities cannot use **Erase unused staff**; deactivate them to revoke access while keeping their records.

## Move staff from When I Work

In the When I Work web app, open **Users**, select the top-right menu and choose **Export Users**. In Lanyard, sign in as the owner, open **Import staff** and upload the Users export under **Import from When I Work**. The importer accepts UTF-8 CSV and single-sheet XLSX. The preview shows the source row count, mapped people, row errors and skipped duplicates. Apply the reviewed file after resolving errors and conflicts. Use **Resume import** if more than ten people are ready. Reopening the same file links to its existing job, including after undo. [When I Work export instructions](https://help.wheniwork.com/articles/exporting-users/)

The import combines first and last names, requires a valid email and uses Employee ID as the optional payroll ID. If When I Work lists someone without email, add their address before exporting again or set their row aside until you have an address. For a match to existing staff by email or payroll ID, review the matching record in **People** and set the row aside before retrying the import. New people start inactive.

In XLSX files, whole-number IDs retain leading zeros supplied by a simple zero-padding format. Enter longer or specially formatted IDs as text so the workbook preserves the exact identifier.

The preview lists every column kept only in the retained file, including any phone numbers, positions, tags, assigned schedules, maximum hours, wage rates and dates in the export. After apply, use **View journal** to download the original file and refer to it when entering those values. The adapter was tested with synthetic Users files. The same 100-row and 100,000-byte limits apply.

## Import historical timesheets

In **Import staff**, open **Historical timesheets**. Prepare a local UTF-8 CSV with these exact headers, at most 100 data rows and at most 60,000 bytes per file.

```csv
timesheet_id,payroll_id,work_date,worked_minutes
history-001,BAKER01,2026-09-28,450
history-002,BAKER02,2026-09-28,465
```

- Use a stable ID for each source timesheet, with up to 100 letters, digits, underscores or hyphens.
- Use the payroll ID as recorded in Lanyard, including case. You can leave it blank and choose a person in the preview.
- Use the source's local work date in `YYYY-MM-DD` format, earlier than today in the Lanyard venue time zone. Enter total worked minutes after unpaid breaks as a whole number from 1 to 1,440.

Lanyard names extra columns during preview and refuses the file. If your export has punch times, breaks, pay rates or other fields, retain the original export and make a separate four-column CSV for this import.

1. Enter a **Source label**, choose the CSV, then select **Preview historical CSV**. Use the same label for every batch from the same dataset.
2. Choose a Lanyard person for each unmatched row, then select **Preview matches**. Check each assignment and compare the source row count and minutes with the preview. Any row already retained appears as previously imported. A different value for the same source timesheet ID blocks the batch.
3. Tick **I reconciled these totals against the source**, then select **Import reviewed history**. If you change a choice after reviewing, check the updated preview and confirm again. Open the receipt under **Historical imports** to see the retained mappings, totals and uploaded CSV.

The receipt and rows are read-only. Lanyard keeps them out of time approvals and payroll exports. Retrying the same reviewed import opens the same receipt. Overlapping files with the same source label and timesheet IDs add only new rows. Keep source CSVs and their receipts private.
