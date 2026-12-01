# Juniper Legal

Juniper Legal is a fictional 25-lawyer employment-law firm in Toronto. Its
intake and administrative staff cover the office on a weekly rota. Staff can
clock in to handle an urgent hearing or cover a colleague, and the operations
manager reviews those hours individually before they reach payroll.

## Try it locally

From the root of a checkout containing this example, create a separate worktree
and copy the two public configuration files into it:

```sh
git worktree add --detach ../run-lanyard-juniper HEAD
cd ../run-lanyard-juniper
cp examples/juniper-legal/branding.json src/branding.json
cp examples/juniper-legal/logbook.config.json src/lanyard/logbook.config.json
rer dev
```

Use the private owner entry to finish setup. Juniper Legal’s evergreen accent
appears in the installed app. In **People**, set the venue to `America/Toronto`
and add synthetic staff whose home site is `Toronto Office`. Under **Clock-in
rules**, choose **Add a rule**, select **Toronto Office**, leave **Position** blank,
choose **Any time before the shift** and set **Clock-in without a shift** to
**Accept pending approval (flagged)**. Save the rule. The matching public command
is `clockrule.save` with the input from [clock-rule.json](clock-rule.json).

As owner or a Toronto Office manager, open **Time → Office handover log**. Write
a **Hearing coverage** entry such as “Litigation team confirmed afternoon intake
coverage.” Search for that category and the entry’s month, then download
**Export entry**. The export shows Juniper Legal, Hearing coverage, the office
and the entry. Use the log for operational coverage and keep client names and
case details in the firm’s practice management system.

To check the clock rule, have a Toronto Office employee clock in and out without
a published shift. Their timesheet should carry an **unscheduled punch** exception.
Bulk approval should skip it, and the manager can review and approve it individually.

## Verify the example

With the two example files in place, stop dev and run the example’s public-door
test against a temporary database. It signs in as native users, applies the exact
rule above, checks entry creation, list, search and export, and verifies that the
workflow holds the unscheduled timesheet for individual review.

```sh
rer dev --stop
node --test examples/juniper-legal/example.test.mjs
```
