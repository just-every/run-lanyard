# Adapt Lanyard for your business

Start `rer dev` from a clean checkout and finish local owner setup. The
[local guide](../RUN-LOCALLY.md) covers initial launch and pinned tool downloads.
Use an isolated checkout and synthetic staff before trying a change with real data.

## Name and accent colour

Set `name` and `primaryColor` in [`src/branding.json`](../src/branding.json).
Use a six-digit hex colour. Apply the file before the first `rer dev`. On an
existing local checkout, stop and restart dev after editing the file. If you use
installer answers, `APP_NAME` and `PRIMARY_COLOR` write these same values. The
installed Lobby, owner setup, sign-in and app shell read this brand. The shell
and sign-in use the chosen accent for primary actions. The seed’s icon, product
routes, deployment identities and release-site configuration are separate.

## Manager logbook

Edit [`src/lanyard/logbook.config.json`](../src/lanyard/logbook.config.json) before
starting dev or building. `title` and `siteLabel` are the displayed heading and
location label. `entryHint` is optional wording in the new-entry form. Use an
empty string to omit it. These strings are single-line plain text up to 160 characters.

Add objects with `id` and `label` to `customCategories`. An ID starts with a
lowercase letter and uses up to 40 lowercase ASCII letters, digits and hyphens.
Keep IDs stable after recording entries. The shared category list drives **Time →
Logbook**, corrections and search. Entries retain the ID, and `GET
/api/lanyard/logbook?category=ID&month=YYYY-MM` filters on that ID. Setting
`exportable` to `true` also shows a text download and authorizes the existing
`GET /api/lanyard/logbook/ENTRY_ID/export` route for the category’s scoped
readers. The built-in Incident category already exports. Other built-in
categories retain their current behaviour. The owner and the location’s managers
can write and read entries. A text download is a human-readable report. Use
`rer export` and `rer import` for backup and restore. The archive carries the
records (including category IDs, versions and attachments). Keep the source
configuration with it to restore labels and export settings. If a category is
unconfigured after restore, its entries remain searchable and editable under
their stored ID, and text export stays disabled until the category is configured.

## Clock-in review

As owner, choose your venue time zone in **People** before publishing the first
roster. For an IANA time zone outside the list, call `settings.save` with
`timezone` set to the IANA ID. Match your staff’s home location in **People →
Clock-in rules**.
Leave the position blank to set the location-wide rule. A rule for a particular
position takes precedence. **Accept pending approval (flagged)** records a clock-in
without a shift and marks the resulting timesheet for individual review. A
manager can approve the exact timesheet after reviewing it. Bulk approval skips
flagged entries. When no rule applies, unscheduled clock-ins are allowed.

Use `clockrule.save` through `POST /api/lanyard/command` for the
same change in an owner-authenticated integration. A first save takes `site`,
`position`, `early`, `earlyMinutes` when `early` is `refuse` or `flag`, and
`unscheduled`. An update also needs the currently displayed `revision`. Store
real settings through these owner controls so normal data backup retains them.

## Check an adaptation

Follow the [Juniper Legal example](../examples/juniper-legal/README.md) for a
complete walkthrough. Review the installed name and accent, create and search for
the new category, download its export and run a punch through the owner-set rule.
Run touched HTTP journeys with the exact tools in `package.json`. For generic
logbook behaviour, use `node --test tests/logbook.test.mjs`. Before committing
changes under `src/lanyard`, refresh and check the edition lock as described in
[AGENTS.md](../AGENTS.md). Stop dev before running `rer verify`.
