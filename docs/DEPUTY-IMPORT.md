# Move in from Deputy

Use Deputy’s [account export instructions](https://help.deputy.com/hc/en-au/articles/4755408081167-How-to-export-or-download-your-data)
and choose its API export method. Save the JSON responses from the authorized
Deputy installation, page through every result, and concatenate the rows for each
resource in one file. The import reads saved files and makes no requests to Deputy.

## Assemble the file

The outer JSON object packages native Deputy responses and the owner’s cutover
choices. See the synthetic [North Pier Bakery fixture](../tests/fixtures/deputy-north-pier.json).

| Key | Contents |
| --- | --- |
| `format` | `deputy-api-v1` |
| `installation` | A stable lowercase identifier for the source installation, kept between runs |
| `businessName` | Business name for Lanyard’s organization |
| `venueTimezone` | IANA time zone for Lanyard’s schedule and time pages |
| `locationTimezones` | Deputy Company ID to IANA time zone, including archived locations |
| `acceptedEmployeeIds` | IDs whose Deputy People invitation status the owner checked as **Accepted**. Employment status and `AllowLogin` alone do not prove acceptance. |
| `availabilityComplete` | Set to true only for a complete cutover extraction of Deputy availability and unavailability for the imported employees. Use false when coverage is uncertain. |
| `resources` | Native Deputy arrays, with empty arrays for resources whose export returned zero rows |

Use the documented [Resource API query and paging options](https://developer.deputy.com/docs/resource-api-objects)
for `Company`, `OperationalUnit`, `EmployeeRole`, `EmployeeAvailability`,
`LeaveRules`, `Leave`, `Roster` and `Timesheet`. Use the
[management employee read](https://developer.deputy.com/reference/getdetailsforallemployees)
for `Employee`, with its documented
[management response fields](https://developer.deputy.com/docs/updating-an-employee).
Include archived work and employees where the extraction provides them. Keep
resource IDs, field names, Unix seconds and offset timestamps intact. Other
resource arrays receive per-row refusals in the preview.

## Preview and apply

Use a current native installation owner session and store its Cookie header
value in a private file. In local development include the dev gate cookie if
the owner session requires it. Use `--cookie-file -` to read the header from a private stdin stream. Preparation keys and staff sessions have no
migration authority. Keep the session and export in private storage.

```sh
node scripts/import-deputy.mjs --base "$LANYARD_ORIGIN" --file "$DEPUTY_FILE" --cookie-file "$OWNER_SESSION_FILE"
```

Preview reconciles each input row as carried or refused and lists field-level
differences. Review the receipt, stop changes in Deputy for cutover, and take a
Lanyard restore point before applying. Apply the exact file and reviewed
fingerprint with the same owner session.

```sh
node scripts/import-deputy.mjs --base "$LANYARD_ORIGIN" --file "$DEPUTY_FILE" --cookie-file "$OWNER_SESSION_FILE" --apply "$REVIEWED_FINGERPRINT"
```

The importer rejects duplicate JSON keys, including repeated resource arrays.
The CLI posts the file bytes as `application/json` to
`/api/lanyard/import/deputy`. The apply request adds the
`X-Lanyard-Import-Fingerprint` header. Both requests use the application
Origin and native session. Use the same `installation` identifier if the source
is extracted again. A changed row is reported for native reconciliation and
existing work stays intact. Applying a file with conflicting versions of a previously
carried timesheet blocks that source and its corrections from payroll, including
draft handoffs already prepared. Compare the prior handoffs with the external
payroll ledger. To resume that lineage, restore the pre-cutover checkpoint and
import the reconciled snapshot. Other unaffected time remains eligible. Exact replay returns the original receipt without
writing. A fresh preview is required if Lanyard changes before apply.

A successful apply stores the original bytes and receipt in the same
transaction as the native records and activity event. The owner can read
`GET /api/lanyard/import/deputy?receipt=FINGERPRINT`, or add `&original=1`
for the private source file. Files are limited to 1 MB and 4,000 resource rows.
Use an installation restore point for reversal. Restoring the point discards
subsequent work, so reconcile later work before replacing the installation.

## What arrives

| Deputy resource | Lanyard |
| --- | --- |
| Company and OperationalUnit | Locations, per-location IANA time zones and departments. Archived names remain available for historical attribution. |
| Employee | A People record with preferred name, normalized email, payroll ID, position and primary location. Archived employees stay inactive. Accepted, login-enabled Employee accounts start admitted without invitations. They use the installation’s usual sign-in method. A matching accepted System Administrator can be linked to the already-configured owner. Other roles need a native access review. |
| EmployeeRole and LeaveRules | Retained source references used to resolve staff access and name leave. They do not create permissions or accrual policies. |
| EmployeeAvailability | Dated one-off unavailability windows. Deputy’s default availability applies to newly imported people only when the owner confirms coverage and every supplied window for that person can be interpreted. An explicit native pattern or availability window takes precedence over that default. |
| Leave | Exact instants, reason, type, requester and time approver where provided and resolved, and pending, approved, declined or cancelled state. |
| Roster | Draft or published assigned shifts, position/area, exact instants, duration and confirmation state. Existing confirmations and shifts that required no confirmation stay that way. |
| Timesheet | Exact work interval, net and unpaid minutes, reconcilable completed break slots, approval and prior export status, employee comment and linked assignment. Supervisor comments are visible to managers and the owner under native scope. |

Photos, separate raw clock events, recurring rules or positive availability
payloads outside the documented one-off unavailability shape, other leave
approval stages, open or declined shifts, swaps, leave balances, wage history,
payroll export files and provider acknowledgements require separate mapping or
source evidence. Those present in the file are reported by row or field.
Lanyard displays schedule and time in its venue timezone while keeping the
original UTC instants and the location’s own timezone. It uses its native
publication rules for later schedule changes. Existing native records keep their
venue timezone. A new source location that collides with a cafe already used by
native staff, records or access grants requires reconciliation. New shift rows
for a week that already has a reviewed roster also require reconciliation.
Unsupported absences disable inferred availability for the affected employee,
including on a subsequent import. If the source omits the employee ID on a
refused absence, inferred availability is disabled for the people in that file.

Deputy’s already exported or marked-paid hours are recorded as prior claims
and excluded from new exports. The importer recognizes both Boolean export flags
and Deputy’s export timestamp. It refuses time with unknown prior payment, future
work, or a locked or closed pay period. The receipt identifies any whole-minute
rounding of decimal source hours. Native hours-only corrections carry the signed
difference. Classified payroll requires an earning-code history that Deputy’s
timesheet alone cannot supply. Unresolved pay approval can hold
hours for native review. Only an explicitly reviewed Lanyard payroll handoff
creates a new immutable payroll file. Import sends no messages, carries no
external login credentials, and creates no Lanyard approvals or payroll
submissions.

Deputy documents the timestamp and null forms of `Exported` in its
[timesheet retrieval guide](https://developer.deputy.com/docs/retrieving-timesheets-from-deputy)
and the `PayStaged` flag in its [payment guide](https://developer.deputy.com/docs/marking-a-timesheet-as-paid).

The example is synthetic API-format data. Compatibility with a buyer’s live
Deputy export remains to be demonstrated.
