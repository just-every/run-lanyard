# Getting started

Lanyard runs one location's weekly schedule today: people, availability and time off, published shifts, clocking in by phone, approved timesheets and payroll CSV exports. Start locally, finish your owner account, then add the people who will use it.

## Run Lanyard

In a terminal, run this line, the same as the site's [Run page](https://run-lanyard.com/run). It installs rer, then starts Lanyard:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-lanyard
```

Git is required; rer brings Node and pnpm. Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-lanyard` does the same. The installer puts rer in your home folder; if it prints a line that puts rer on your PATH, run that line too. To start it again later, run the same line from the same folder, or `cd run-lanyard && rer dev`. First launch installs pinned dependencies, prepares the local database and starts the app. It can take several minutes. If interrupted, run `rer dev` again; it resumes.

Open the private `RER_OPEN` link printed in the terminal. Review the owner account on **Finish setup**, confirm it is ready, then select **Finish setup**. Keep that link private. `RER_READY` is the ordinary app address.

For a new installation with your own email, run `npx -y @runeditrun/rer install just-every/run-lanyard`, then `rer setup --owner-email you@example.com` and `rer dev` from the checkout. Local messages are silently suppressed. Reopen the private `RER_OPEN` link to sign in locally.

Keep the development server private. Stop it with `rer dev --stop` or Ctrl-C. The repository [README](../README.md) also covers deployment to your own account.

## Set the venue time zone

Setup uses the supplied company time zone, or US Pacific (Los Angeles) when no company is supplied. An explicit `VENUE_TIMEZONE` answer takes precedence. To change it later, open **People**, choose yours in **Venue time zone** (for example Eastern (New York) for the East Coast) and select **Save time zone** before you publish your first schedule.

Dates and time entry use the venue time zone on every device. It becomes fixed once the first schedule is published. If you change it before then, prepare existing drafts again.

## Set the country and currency

Setup asks for the company's country (`BUSINESS_COUNTRY`, a two-letter ISO 3166 code such as `US` or `AU`) and currency (`BUSINESS_CURRENCY`, a three-letter ISO 4217 code such as `USD` or `AUD`). Setup offers only those codes and refuses anything else, such as `USA`, a country name, or a currency without cents such as `JPY` (Lanyard keeps money in hundredths). Rates, pay, reports and pay exports show that currency (`A$20.00` for AUD), and a pay export with money columns carries a `currency` column. A company profile can supply the currency when the answer omits it.

Lanyard's maintained pay rules are United States law: federal weekly overtime after 40 hours, the state overtime, premium and sick-leave presets, tip credits and the federal holiday calendar. They apply only when the country is `US`. A company elsewhere gets no weekly overtime premium of Lanyard's own and sets its thresholds with the **Custom** overtime policy and the employer-configured premium and leave options.

The setup answers seed a new installation only. Once anything has been saved in Lanyard, they no longer change the country or currency: if they differ from what the company has, the owner's **Country and currency** card in **People** says so and nothing else changes. An answer Lanyard cannot read as a country or currency is shown on that card too, and the company stays as it was.

To change either later, open **People**, edit **Country and currency** and select **Save country and currency**. A change starts on the day you save it. Once any pay has been exported, workweeks that ended before that day keep the pay rules they had, so a pay export never reverses overtime that was already paid; the card lists those dates. If nothing has been exported yet, the change covers the company's hours from the start.

## Add and invite people

If setup supplied a people list, open **People** and review the inactive records before you activate or invite anyone.

1. Open **People** and, in **Add a person**, enter a person's full name, unique email, position, hourly rate, home cafe and payroll ID.
2. Choose **Staff** or **Manager**, review **Active**, then select **Add person**.
3. Select **Edit** on their row, open **Invite to Lanyard** and select **Send invitation**. Only the owner grants access.
4. Have the person follow the invitation using their own email identity.

For a whole team, use [Move in](MOVE-IN.md). Imported people start inactive; review their details, activate them and send invitations separately.

Local invitations are silently suppressed. To invite people into a real installation, deploy it with your configured mail provider; recipients follow the emailed invitation link.

## Who does what

| Role | Main work |
| --- | --- |
| Owner | Set up the team, grant and revoke access, import staff, manage agent credentials, and manage schedules, time and payroll. |
| Manager | Prepare and publish schedules, set the sales forecast, record and cover call-outs, decide another person's time off, review and approve another person's hours, and export payroll hours. |
| Staff | Record their availability, request time off, see and confirm their own published shifts, call out of a shift, answer cover offers, and clock in and out. |
| Agent | Prepare schedule, timesheet and payroll drafts with a scoped credential. A person publishes, approves or exports. |

A manager cannot approve their own hours. Arrange for the owner or another manager to review them. Time-off requests also need a different person to decide them.

## Your first week

Start with [Schedule, call-outs and time off](SCHEDULE.md), then [Clock and timesheets](TIME.md), then [Payroll exports](PAYROLL.md). Keep a [private backup](BACKUP-RESTORE.md) before moving installations or removing local data.

## Organization and scoped access

The owner opens **Settings**, then **Organization**, to create businesses, locations and departments and assign an employee to several eligible locations. Cafe identifiers and location timezones stay fixed to preserve historical references. Location timezones are recorded for future multi-location calendars; scheduling currently uses the installation timezone. Eligibility limits new assignments and grants no administrative permissions. Existing workforce qualifications still apply.

In **Access**, the owner can create editable role defaults at a cafe. Defaults initially have no permissions: configure each role before assigning it. Business levels require an explicit assignment at each registered cafe; department levels additionally check the target employee’s current department membership. Changes apply on the next request. Time approval and payroll export can be granted independently from scheduling. Payroll export also requires wage visibility. Interval reports can show hours while withholding wage amounts and wage-derived percentages.

Only the implemented scoped doors are available. Unsupported catalog operations remain refused. The owner maintains business and department levels and can restore native authority; a revoked custom assignment alone never restores broad manager access.
