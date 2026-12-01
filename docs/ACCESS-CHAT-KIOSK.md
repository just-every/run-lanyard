# Access levels, shared clocks and operational conversations

These capabilities are partial; CONTRACT.md and ACCEPTANCE.md list the remaining work and policy defaults awaiting review.

## Give a second person access to approve time

1. As the owner, create or activate the person in **People** with their own email
   and home cafe. Choose **Staff** for a new delegate who needs personal tools
   plus a limited approval task. An existing **Manager** can also receive a
   custom assignment, which replaces the broad manager role.
2. In **Access → Create access level**, choose the cafe and select only
   **Approve time**. In **Assign at a cafe**, choose that level, the person
   and the same cafe. Each assignment names one registered cafe.
3. Have the person sign in independently. On **Access → Time approvals**,
   they can approve another person's submitted timesheet at that cafe. Submit
   a timesheet at each cafe to check the scope. Their personal shifts and clock
   are still in Schedule and Time. In this example, publishing, payroll,
   logbook and another cafe's time approvals remain owner or manager work.
4. Revoke the assignment in **Access → Assignments** to remove the grant.
   Changes apply to the next request, including from an already open session.
   **Restore native authority** is a separate owner action that archives the
   assignments and returns the person to their original Staff or Manager role.

### Try a real scoped session locally

In a disposable local installation, use `member@dev.localhost` as the active
staff record's email. Grant the level to that record. Open the private
`RER_OPEN` link in a second browser profile, then visit `/signin` in that
profile and select **Dev member**. The persona signs in to the native account at that
email and picks up the staff record's effective permissions. Keep the owner
session in the original profile. In a hosted installation, use the person's
own email and the normal invitation or configured identity provider.

Restored archives keep the staff record and grants and disable the local
persona's operator. In a disposable restore, edit the staff email to
`admin@dev.localhost` if that persona was unused in the source, and sign in
as **Dev admin**. The grants stay attached to the staff record. Check a hosted
restore with the person's real account and a new session.

Permissions add up across active levels at a cafe. Business levels require
explicit assignments at each registered cafe. Department levels also check
the target person's department membership. Payroll export requires wage
visibility. Preparation keys have their own scopes.

## Shared clocks and conversations

The Access page also holds your personal six-digit kiosk PIN and English/Spanish kiosk preference. Only the owner enrolls and revokes a device at an existing cafe. A locked device must be revoked and enrolled again. Five failed verifications lock the device; per-person failures also limit PIN attempts across devices for fifteen minutes. No employee list is shown by the kiosk. Opening `/app/kiosk` ends this browser’s native app session before enabling employee verification, so an enrollment/admin login does not carry over to employees. Enrollment forms redirect there. Verify your email and PIN, capture your own time and timed meal, then sign out before handing the tablet over. Employee sessions last five minutes and cannot open the normal application. A device cannot capture at another cafe. Job changes use the existing qualification, network and segmented-time commands.

Photo collection needs explicit employer approval and consent from the employee for each still. The owner sets site-wide requirements in **People → Punch photo custody**; an enrolled device can also require a still for every capture. Site policy never replaces employer consent at enrollment: a device enrolled without that consent must be revoked and re-enrolled with it before capturing under a required-photo policy. The client opens its camera only at a consented required punch and stops every track immediately after taking the still. The site-only policy can require break photos too; a stronger each-capture device enrollment keeps that requirement. No face matching or template is used.

An unavailable camera or declined consent keeps the punch with a named exception that bulk approval skips. Only the employee and owner can download its photo at `/api/lanyard/kiosk-photos/PHOTO_ID`; other approvers receive neither image IDs nor bytes. The owner places or releases a reasoned hold and explicitly erases photos past the site's elapsed-day retention period. Former-employee erasure also requires deactivation. Holds prevent erasure; nothing deletes automatically. Erasure retains punches, exceptions and erasure receipts and fences older archives when restoring with the later journal. Protect and retire old offline archives yourself.

Device tokens, employee-session tokens, PIN digests and clock-browser credentials stay out of archives. Restoring requires fresh enrollment and PIN setup. Product notices, receipts and eligible photo bytes travel in the private installation backup. Physical phone/tablet camera acceptance and wider manager photo readers remain unproved; the CLOCK-005 custody/retention defaults await policy confirmation.

The kiosk saves pending captures encrypted in this browser using the existing clock vault. Retry sends them in order using their original identities. A server refusal retains the original for review. The committed kioskOffline journey proves encrypted page/Worker restart, ordered clock/meal replay, no duplication, revoked-device count-only owner recovery before employee retry and reasoned resolution without automatic application. The same journey now proves photo-required clock and meal stills across encrypted page/Worker restart and revoked-device recovery without images in the manager report. Offline job-transfer variants remain unproved, so full CLOCK-002 inheritance is still partial. Sign-out warns before deleting any pending originals. Clearing browser storage also removes them. No device-reported capture becomes approved time automatically.

Open **Chat** for operational direct/group/site threads, manager announcements and handovers pinned to the original published shift revision. Direct/group messages require explicit active members at that cafe. Site threads use current cafe membership. A shift handover follows the current assignee and native cafe managers; it preserves the original shift and revision as context. Transfer removes old-cafe access immediately, including attachment downloads, and deactivation refuses the native session. Owners have no implicit direct-message membership. Announcements are delivered in Lanyard only; no email, push or SMS delivery is claimed.

Messages are plain text, with one optional attachment up to 100 KB, downloaded through the thread's current authorization. Search covers the latest 100 matching permitted messages. Acknowledgment is per message and employee, with a retained timestamp. Keep HR/payroll facts in their private workflows: the application never automatically copies those facts into chat, but it cannot certify user-written prose. A swap request in chat changes no shift. Use Schedule's proposal, employee consent and exact manager approval. Time approval remains on Time. Messaging retention and erasure policy awaits review.
