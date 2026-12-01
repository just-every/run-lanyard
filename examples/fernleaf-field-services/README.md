# Fernleaf Field Services

Fernleaf is an invented 40-person landscaping and grounds-maintenance company
dispatching from one Portland, Oregon yard. North Portland Grounds (14) handles
weekly commercial maintenance, Eastside Landscape (13) handles planting and
renovation, and Irrigation & Response (13) covers irrigation repairs and
weather call-outs. Each crew has a lead with a manager account. Use
`America/Los_Angeles` and give staff their crew as their home assignment.

## Try it in a disposable checkout

[Launch and tooling instructions](../../README.md#run-from-a-fresh-clone) cover
launcher installation and pinned runtimes. Use a fresh checkout, or stop the
app with `rer dev --stop` before changing a disposable checkout. From its root:

```sh
cp examples/fernleaf-field-services/customization.json src/lanyard/customization.json
install -d -m 700 .seed
install -m 600 examples/fernleaf-field-services/setup-answers.json .seed/fernleaf-answers.json
rer install
rer setup --answers .seed/fernleaf-answers.json --owner-email owner@example.com --non-interactive
rer dev
```

Use the checkout's saved owner email if you already installed it. On a Linux
container without a reaping init, use the [subreaper commands](../../RUN-LOCALLY.md#recover-pinned-downloads)
for setup and dev. Open the
private `RER_OPEN` link and finish setup. Check the forest-green primary buttons
on the Lobby and app, and the Fernleaf name in the app header. Visit `/signin`
in the same browser after opening the private link to see the local sign-in
screen. The staff directory reads **Home crew**. Once several crews are present,
choose **All crews** in the place picker to see the whole directory.

## Record a customer access issue

In **People → Add a person**, enter at least one active synthetic person for each
crew. Set each lead's role to Manager. For a quick proof, sign in as owner and
use **Time → Logbook → Write an entry**. Choose **North Portland Grounds** and
**Site access**, and enter the date. Record a fictional example such as “West gate locked at
Riverside Office Park. Moved the first mowing stop and asked the property
manager to confirm access.” Save the entry, search for **Site access**, and
select **Export entry**. The download includes the crew, category and entry
text for the dispatch handoff.

## Keep weather call-outs reviewable

As owner, open **People → Clock-in rules → Add a rule** for each crew. Leave
**Position** blank. Set **Early clock-in** to **Accept and flag for approval**
with a 30-minute window, and **Clock-in without a shift** to **Accept pending
approval (flagged)**. Save each crew's own rule. The database stores these
owner choices. Early equipment loading and urgent call-outs keep their
captured hours and wait for a lead or the owner to review them individually.

On a test employee with no published shift, sign in as that employee and clock
in and out. Open **Time → To approve** as their crew lead or the owner. The
timesheet shows **Flagged: unscheduled punch**. Bulk approval skips it. Open the
timesheet and approve it individually to make the hours available in payroll
review. In local dev, invite a synthetic person from **People** and use
`rer dev --as EMAIL` with their email to try the employee flow.

The [adoption guide](../../docs/ADAPT.md) documents the shared configuration
and verification commands.
