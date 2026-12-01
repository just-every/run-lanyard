# Move in

Bring staff details into Lanyard with a Deputy team-member export or a Lanyard Staff CSV. Each file can contain 1–100 staff rows and up to 100,000 UTF-8 bytes.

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

## Finish the import

Open **Import jobs** and inspect the job's state and checkpoint. A request processes at most ten rows. Use **Resume import** until the job is completed. Resume continues the retained plan. Previewing the same file links to the existing journal, including when a job is still running or has been undone.

Open **View job journal** to inspect originals, batches and effects. The journal contains personal data and the retained source CSV; keep it private. Operations stay with the owner identity that created the job.

Imported people begin inactive with the staff role. In **People**, review each row, select **Edit** to activate the person and set any missing payroll ID, position, rate and home cafe, then **Invite to Lanyard** → **Send invitation**. Import itself grants no access and sends no invitation.

## Undo or roll back

For a completed job, open **Resume or undo** and select **Undo import**. For a partially applied job, use **Roll back partial import**. Continue with **Resume import** while undo or rollback is still in progress.

Undo removes untouched imported people. It preserves people who have since been activated, edited or used in availability, leave, shifts, clocks, timesheets or payroll. Inspect the journal for conflicts rather than assuming the whole job disappeared.

Undo and rollback keep the journal and original CSV. They are not personal-data erasure. Imported identities cannot use **Erase unused staff**; deactivate them to revoke access while keeping their records.
