# Adapt Lanyard for your business

Start with the [local launch](../README.md#run-from-a-fresh-clone) in a disposable
checkout. Finish setup with the temporary local owner and open **People** and
**Time**. Keep your company configuration in your own branch or in a reusable
example directory. The [Fernleaf example](../examples/fernleaf-field-services/README.md)
applies all three changes below.

## Set the installed name and colour

Stop the running app. In the checkout root, make a private answers file under
`.seed/` with mode 0600. Supply the keys in
[`rer-setup.json`](../rer-setup.json) as a flat JSON object. The name and colour
keys are `APP_NAME` and `PRIMARY_COLOR` (six-digit hex, including `#`).
Run `rer setup --answers .seed/business-answers.json --owner-email you@example.com --non-interactive`
using the installation's owner email, then `rer dev`.

Setup writes the selected name and colour to `src/branding.json`. The installed
Lobby, sign-in, first-run screen and app use the name and primary controls use
the chosen colour. The bundled mark and the rest of the palette are seed assets.
Runtime and deployment identities have their own declarations. Back up your
selected branding and customization alongside a data archive.

## Name the places where people work

In [`src/lanyard/customization.json`](../src/lanyard/customization.json), an
optional `workplace` object changes wording in the app's place picker, People
directory, Logbook and Clock-in rules. Supply all three strings. For example,
`{"singular":"Crew","all":"All crews","unassigned":"Your crew"}`.
Use the existing `site` key in API requests and staff imports.

A person's **Home cafe** (or the customized label) is entered in **People**.
Use the same spelling for everyone who shares a place. For a field business,
this can represent an operational crew, with the customer address kept in the
shift details. Managers' logbook access is scoped by that home assignment.

## Add a logbook category

Add a `logCategories` array to the same JSON. Each entry has a unique `id`
(lowercase letters, digits and hyphens, starting with a letter, up to 40
characters), a single-line `label` up to 80 characters and an optional
`exportable` boolean. Built-in categories stay available. Apply source changes
before starting the app.

1. As an owner or manager, open **Time → Logbook → Write an entry**. Select
   the new category and save.
2. Find the entry on the list. Select the category in the search controls,
   optionally choose a month, then select **Search**.
3. For a category with `exportable: true`, select **Export entry** on a result.
   Its text report includes the category and any earlier versions or links.
   It follows the same owner and home-site manager permissions as the entry.

The native read endpoint is `GET /api/lanyard/logbook?category=ID`. A reader can
download an enabled entry from `GET /api/lanyard/logbook/ENTRY_ID/export`.
Keep category IDs stable once saved. The ID is stored on each entry. Removing
the definition leaves old entries readable and searchable by ID, while new
entries and text export require the definition.

## Change a clock-in rule

Use **People → Clock-in rules → Add a rule** as the owner. Set a place and leave
**Position** blank to cover its whole crew. [Clock-in rules](TIME.md#clock-in-rules)
explains precedence, capture and approval. Use a place with an assigned person
so it appears in the list. Save a separate rule for each place that needs it.

Stop dev before checks. From the checkout root, run the focused Logbook test
with `node --test tests/logbook.test.mjs` and the clock-rule journey with
`node --test --test-name-pattern=TIME-006 tests/lanyard.test.mjs`. Then run
`rer verify` for the seed's full checks.
