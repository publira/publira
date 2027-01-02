---
title: Audit log
description: Find out who on the staff changed what in the tenant, and when, from the record the console keeps of its staff's actions.
published: 2026-10-07
updated: 2027-01-02
---

**Audit logs**, under **Administration**, is the tenant's record of what its staff did in the console: who changed what, when, and whether it worked. It answers questions such as who suspended a reader, who changed the payment settings, or when a member was given a role. Only a Tenant admin sees it.

## Reading the log

Each entry shows:

- **Date and time**, in the tenant's time zone.
- **Actor**: the member of staff, with their public ID and the role they held at the time. **API key** marks a change one of the tenant's [API keys](../10-api-keys-and-webhooks.md#changing-the-catalog-with-a-key) made, under the key's name and prefix. **Automatic** marks an action the platform took on its own, such as a comment hidden because enough readers reported it.
- **Action**, with the kind and ID of what it acted on underneath, and a reason when the action records one.
- **Outcome**: **Success** or **Failure**. A failed attempt is recorded too, such as a wrong code at a multi-factor authentication sign-in or a mail server test that did not get through.

The newest entries come first, 20 to a page. To narrow the list, set **From** and **To**, which are whole days in the tenant's time zone, an **Action**, or an **Actor**, and choose **Apply**. **Reset** clears them.

![The Audit log narrowed to April 2026: the From, To, Action, and Actor filters with Apply and Reset, Download CSV beside them, and entries giving the date and time, the actor with their public ID and role, the action with what it acted on, and the outcome.](./audit-log-list.png)

Entries are never deleted. An entry keeps the name and public ID of a member of staff whose account has since been deleted.

## Downloading the log

**Download CSV**, beside the filters, saves the entries of the period and the **Action** and **Actor** shown as one CSV file, oldest first, named after the tenant's public ID and the period, such as `audit-log-<tenant>-2026-04-01--2026-04-30.csv`. One file covers at most 366 days. Without a **To**, the period ends today; without a **From**, it is the 366 days ending on **To**, or today. A period longer than that, or one whose **From** is after its **To**, cannot be downloaded until you narrow it. A file also holds at most 100,000 entries, so a period that holds more cannot be downloaded until you narrow it or the **Action** and **Actor** filters. **Download CSV** then brings you back to **Audit log** with a message saying how many entries a file holds.

The columns, and how the file is encoded so that a spreadsheet opens it as text, are described in [Exporting a log](../../3-operations/12-security/3-audit-logs.md#exporting-a-log). Each download is itself recorded in the log, as **Audit log CSV downloaded**, so the log shows who took a copy of which period.

## What is recorded

| Area | Recorded |
| --- | --- |
| Catalog | Series, episodes, Authors, Author roles, labels, and genres created, changed, and deleted, and the title of a series or an episode, or the name of a genre, deleted in one language; volumes created, changed, put on sale, taken off sale, and reordered, and their bookstore links changed; episodes, Author roles, and genres reordered; the cover images of series, episodes, labels, and genres, and the pages of episodes, uploaded; the Authors credited on an episode changed, on the episode or across several episodes at once; reader accounts linked to and unlinked from an Author; free reading periods and campaign prices added to and deleted from an episode, or added across a series; and Free if you wait and Free after publication changed; episodes published, scheduled, or unpublished; series published or unpublished |
| Review | Episodes submitted for review, approved, and returned for changes |
| Site | Pages created, changed, and deleted, their versions created, published, and rolled back, their translations added and deleted, and pages unpublished; announcements created, changed, and deleted, and their banners taken down; and campaign banners created, changed, reordered, and deleted, with their images uploaded |
| Comments | Comments approved, removed, restored, and purged, removals made automatically after reports, and reports upheld or dismissed |
| Readers | Readers suspended, restored, and deleted, their dates of birth changed or cleared, their icons removed, their multi-factor authentication removed, and access tickets issued and revoked. Contact messages handled, reopened, assigned, unassigned, annotated, and answered |
| Payments | On **Payment methods**, the payment providers' settings, **Where episodes are sold**, and the tip settings; promotion codes created, changed, paused, resumed, and deleted; subscription plans created, changed, and deleted; the coin settings changed, and coin packs created, changed, and retired; refunds of purchases requested and made, and the purchases downloaded as CSV; and reconciliations started |
| Royalties | Closing settings changed, months closed, and open months and statements downloaded as CSV |
| Analytics | Reports downloaded as CSV from **Revenue**, **Audience**, and **Drop-off** |
| Audit log | The log downloaded as CSV, with the period it covered |
| Staff | Members invited and added, invitations resent, canceled, and accepted, roles changed, and members removed |
| Branding | The theme and the dark palette changed, the dark palette removed, and the logo, the icon, the image beside the sign-in form, and the brand marks uploaded and removed |
| Settings | On the **General** tab, the public site display, the time zone, the languages, reader comments, review before publishing, Author pages, age verification, the terms of service and privacy policy, reader sign-up, refused email addresses, crawler exclusions, search engine verification, and tax and invoices; on **Limits and retention**, community limits and retention periods; and on **Reader icons**, what readers may show as an icon, with the preset icons added and deleted |
| Integrations | The mail settings and their tests, receiving readers' replies by email, the mobile push credentials, the apps named under **App links**, the sign-in providers, and the Google tag |
| API keys and webhooks | API keys created and revoked, webhook endpoints created, changed, and deleted, their signing secrets rotated, and their deliveries resent |
| Your account | Staff changing their password, resetting it from the link mailed to them, changing their email address, setting up multi-factor authentication and turning it off, adding, renaming, and removing passkeys, regenerating recovery codes, signing in with a code, a passkey, or a recovery code, and confirming it's them before a change |

Nothing readers do on the site leaves an entry. Neither does a member of staff resetting their password or changing their email address on the site instead of in the console, although the console uses the same account.

What the operator changes for the tenant from the Platform Console or `publiractl`, such as its domain or an administrator's role, is recorded in the Platform Console's own log, not this one.
