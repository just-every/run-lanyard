# Harbour & Vine

Harbour & Vine has 18 staff across Carlton Wine Bar and Northcote Bottle Shop
in Melbourne. Carlton runs evening wine service and weekend tastings. Northcote
handles retail and supplier arrivals. Both sites use `Australia/Melbourne`.
The fixtures are fictional and intended for a local rehearsal.

## Start the adapted installation

Run these commands from an empty local checkout with rer on PATH.

```sh
umask 077
mkdir -p exports
cp examples/harbour-and-vine/setup.local.json exports/harbour-setup.json
rer install
rer setup --answers exports/harbour-setup.json --non-interactive
rer dev
```

Use the private browser handoff and finish owner setup. The lobby, sign-in and
staff screens use **Harbour & Vine**. The schedule tab and its browser title
read **Roster**, and the active tab uses the plum accent. In **People**, check
the venue zone before publishing. Keep any real setup answers outside the checkout.

## Move in and set up the week

- Through **Import staff**, preview the supplied [staff CSV](staff.csv) and apply
  the exact preview. If the first batch pauses at ten people, resume from
  its journal. In **People**, assign IDs HV001–HV010 to **Carlton Wine Bar**
  and HV011–HV018 to **Northcote Bottle Shop**, then activate the records. Mara
  Quinn is the Carlton duty lead, Ethan Lau works wine service there and Noah
  Bennett runs Northcote receiving. Use the exact same site names in the rules
  and permissions below.
- In **People → Clock-in rules**, add a site-wide rule at each site. Leave
  Position blank, set early clock-in to **Any time before the shift**, and set
  clock-in without a shift to **Accept pending approval (flagged)**. A late
  delivery or walk-in tasting can require an extra hand. Staff still record the
  time, and a manager reviews the unscheduled exception. Bulk approval skips it.
- In **Time → Logbook → Reference field**, save **Supplier lot** as the label.
  Under **Write an entry**, create a Carlton **Incident** for a supplier
  withdrawal, such as “Hold six bottles of Heathcote shiraz from sale,” with
  supplier lot `HV-SHIRAZ-24-017`. Attach a small test receiving note. Check
  the label and value in the list, search for `SHIRAZ-24`, and download
  **Export incident** to check the same value in the resulting text.

Logbook and clock settings are installation records, so they follow the archive.
Branding follows the setup answers. The Australian payroll treatment and rates
are outside this example. Use approved hours in your existing payroll process.

## Let the duty lead approve time

In **Access**, create **Carlton duty lead**, choose **Carlton Wine Bar** and
check only **Approve time**. Assign it to Mara at Carlton. This example uses
the local `member@dev.localhost` persona so Mara can use a separate native
session without outbound mail. Follow the [local sign-in guide](../../docs/ACCESS-CHAT-KIOSK.md#try-a-real-scoped-session-locally).

Prepare one submitted timesheet each for Ethan and Noah. In Mara's **Access**
screen, approve Ethan's Carlton time and confirm that Noah's Northcote time is
absent. Check that Payroll and the supplier Logbook are unavailable. Revoking
Mara's assignment removes Carlton approvals on the next request.

## Rehearse a release and a restore

Keep this folder with the adapted source. Follow the [release rehearsal](../../docs/UPGRADE.md)
to merge a pinned seed tag. Keep the dedicated example files through the
merge, reapply your setup answers and repeat the roster and scope checks.

With the app stopped, export `exports/harbour-and-vine.rer` and run the
[inventory and restore procedure](../../docs/BACKUP-RESTORE.md). Use the same
setup answers in the fresh checkout. Check for 18 people, both clock rules,
the active Carlton approval grant, and the supplier lot and its attachment.
Use the [scoped sign-in procedure](../../docs/ACCESS-CHAT-KIOSK.md#try-a-real-scoped-session-locally)
to try Mara's restored grant with a fresh local persona.
