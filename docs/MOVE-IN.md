# Move in

Bring staff details and historical timesheets into Lanyard using reviewed CSV files in the formats below.

## Prepare your staff file

Use UTF-8 CSV with exactly these headings:

```csv
staff_id,name,email,payroll_id
```

Give each person a stable staff ID and a unique email. Payroll IDs can be blank during move-in, but must be set before exporting hours. The import accepts 1–100 rows and up to 100,000 UTF-8 bytes.

Read the [Staff CSV reference](STAFF-IMPORT.md) for quoting, limits and validation. If your old system has a different format, map it to these columns first.

## Preview before applying

1. Sign in as the owner and open **Import staff** from your account menu (top right), or **Import a staff CSV** in **People**.
2. Paste your CSV into **Staff CSV**, then select **Preview import**.
3. Review the counts, diagnostics, conflicts and **People in this file**. Preview does not change staff records.
4. Fix the source and preview again if anything is wrong.
5. Review **Exact reviewed CSV**, tick **Apply this exact preview**, then select **Apply reviewed import**.

Apply uses the exact CSV and fingerprint you reviewed. Changing even whitespace needs a new preview. Existing people are never overwritten. Resolve conflicts before applying; do not expect the importer to merge records silently.

## Finish the import

Open **Import jobs** and inspect the job's state and checkpoint. A request processes at most ten rows. Use **Resume import** until the job is completed. Resume continues the retained plan; it does not fetch or reparse another file.

Open **View job journal** to inspect originals, batches and effects. The journal contains personal data and the retained source CSV; keep it private. Operations stay with the owner identity that created the job.

Imported people begin inactive with the staff role. In **People**, review each row, select **Edit** to activate the person and set any missing payroll ID, position, rate and home cafe, then **Invite to Lanyard** → **Send invitation**. Import itself grants no access and sends no invitation.

## Undo or roll back

For a completed job, open **Resume or undo** and select **Undo import**. For a partially applied job, use **Roll back partial import**. Continue with **Resume import** while undo or rollback is still in progress.

Undo removes untouched imported people. It preserves people who have since been activated, edited or used in availability, leave, shifts, clocks, timesheets or payroll. Inspect the journal for conflicts rather than assuming the whole job disappeared.

Undo and rollback keep the journal and original CSV. They are not personal-data erasure. Imported identities cannot use **Erase unused staff**; deactivate them to revoke access while keeping their records.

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
