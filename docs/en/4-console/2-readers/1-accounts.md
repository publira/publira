---
title: Reader accounts
description: Find a reader's account, correct their date of birth, remove their icon, suspend or delete the account, remove the multi-factor authentication of a reader who lost it, and know how a reader's multi-factor authentication works and what a reader's download of their data holds.
published: 2026-10-21
updated: 2027-01-02
---

**Readers** lists every account on the tenant's site, newest sign-up first, twenty to a page. That includes the staff, since a console account is also an account on the site: **Role** shows the highest role a member of the staff holds, and is empty for a reader. Only a Tenant admin sees it.

To find someone, type part of their name or email address into **Name or email** and choose **Apply**. The search matches anywhere in either one and ignores case, so `tanaka` finds `Tanaka Hanako` and `h.tanaka@example.com`. **Status** narrows the list to one status:

| Status | What it means |
| --- | --- |
| **Active** | The account can sign in |
| **Inactive** | The reader signed up and has not confirmed their email address yet. They cannot sign in until they do |
| **Suspended** | A Tenant admin suspended the account. It cannot sign in until the suspension is lifted |

Each row starts with the icon the reader chose for their account, or a plain outline for one who has not chosen any; **Comments** shows the commenter's the same way. A reader's name in the list opens their page. So does the commenter's name on **Comments**, for a Tenant admin, and the sender of a contact message who was signed in when they wrote.

![The Readers list: the Name or email and Status filters with Apply and Reset, and a row for each account with its icon, name, email address, role, status, and when it signed up.](./accounts-list.png)

## The reader page

**Account** shows the reader's **Icon**, their name, their **Public ID** with a button to copy it, their email address, their status, when they signed up, whether and when they confirmed their email address, their **Birth date**, and whether **Multi-factor authentication** is **On** or **Off**.

Below it, five sections list what the reader has, twenty to a page:

| Section | What it lists |
| --- | --- |
| **Purchases** | Everything they bought, with the episode, volume, rest of a series, or pack of coins it was for, the amount, what they paid through, and whether it still opens what it bought. The title opens what was bought, and **View** opens the purchase on **Purchases**, which names the episodes a purchase of the [rest of a series](../4-selling-episodes.md#the-rest-of-a-series) covered, and where it can be refunded |
| **Subscriptions** | The [subscription plans](../5-subscription-plans.md) they subscribe to or have subscribed to, with the status of each, when the period they paid for ends or when the subscription ended, whether it renews or is set to cancel, and whether Stripe, the App Store, or Google Play bills it, with the ID it has there and a button to copy it. One that took no real money is marked **Test**. The plan's name opens the plan. A subscription is changed or canceled where it is billed, as [The customer portal](../5-subscription-plans.md#the-customer-portal) describes |
| **Access tickets** | The tickets the staff issued to them, with the episode and the ticket's status. **Revoke** and **Issue a ticket** work as on [Access tickets](./4-access-tickets.md), without leaving the page |
| **Free if you wait** | The series on which they have used a [free ticket](../4-selling-episodes.md#free-reading-periods-and-free-if-you-wait), with when the next ticket is ready and which episodes their tickets have open, each with when it closes. There is nothing to change here |
| **Comments** | Everything they have written, including the comments they deleted themselves until those are purged, with the same actions as on [Comments](./2-comments.md) |

![A reader's page: the Account section with Suspend and Delete, the reader's icon, their name, Public ID with a copy button, email address, status, when they signed up and confirmed their address, Birth date with Change, and Multi-factor authentication, which is off.](./accounts-reader.png)

The **Status** of a subscription says whether the reader can read the plan's episodes now:

| Status | What it means for the reader |
| --- | --- |
| **Active** or **On trial** | They can read the plan's episodes until the date under **Period** |
| **Past due** | A renewal was not paid. They can read until the date under **Period**, the end of the grace they get to pay, and not after it |
| **Period over** | The period they paid for has ended, and no renewal has been recorded. They cannot read |
| **Unpaid** or **Paused** | The subscription is on hold. They cannot read |
| **Awaiting first payment** or **Never paid** | Their first payment has not gone through yet, or never did. They cannot read |
| **Ended** | The subscription ended on the date under **Period**. They cannot read |

![The Subscriptions section of a reader's page: All-access pass, active, paid until Dec 10, 2036 and renewing automatically, billed through Stripe; and Night pass, yearly, ended on Oct 20, 2026, billed through the App Store; each with its ID and a button to copy it.](./accounts-subscriptions.png)

## Correcting a date of birth

A reader cannot change their date of birth once it is saved, so a reader who entered it wrongly has to ask the site, and the age checks set under [Age verification](../3-setup/1-settings.md#age-verification) follow whatever is saved. To correct it, choose **Change** beside **Birth date**, enter the date, and choose **Save**. Leave the date empty to clear it, after which the reader is asked for it again on an age-gated series. The new date applies from the reader's next read.

## Removing a reader's icon

A reader's icon shows beside their comments to everyone who reads the site, so one that breaks the site's rules is taken down from here. Choose **Remove icon** beside **Icon** and confirm with **Remove**. The image stops showing on the site and in the console at once, and the account shows the plain outline in its place. The reader can choose another icon afterwards, as they could after removing their own.

**Remove icon** is offered only while the account shows an icon.

Whether readers may upload an icon, pick one of the tenant's own, or show none at all is set under **Settings**, as [Reader icons](../3-setup/1-settings.md#reader-icons) describes.

## Suspending a reader

**Suspend** signs the reader out on every device and refuses their sign-in, with a password or with Apple, Google, or Microsoft, until the suspension is lifted. Nothing else about the account changes: their published comments stay on the site, and their purchases and access tickets stay theirs, unusable only while they cannot sign in.

**Lift suspension**, on the same page, returns the account to **Active**, or to **Inactive** if its email address was never confirmed. The reader signs in again; the sessions the suspension ended stay ended. To find a suspended reader, set **Status** to **Suspended**.

## A reader's multi-factor authentication

A reader can ask to be asked for a code from an authenticator app as well as their password, from **Multi-factor authentication** under **Security** in the site's **Account settings**. **Turn on** shows a QR code to scan and the same key to type in by hand, and the reader turns it on with the 6-digit code their app then shows. The site then shows ten recovery codes, once, with a button to copy them: each one signs the reader in once when their app is not at hand. **Regenerate recovery codes** replaces all ten, used or not, with a code from the app. **Turn off** asks for the reader's password and a code from the app or a recovery code; a reader without a password confirms with one of their passkeys, or by signing in again with Apple, Google, or Microsoft, instead of the password.

![Multi-factor authentication under Security on the site while it is being set up: the QR code and the setup key, both covered over, with a button to copy the key, the Verification code field, and Turn on multi-factor authentication.](./accounts-multi-factor-setup.png)

Once it is on, signing in with the password, or with Apple, Google, or Microsoft, stops at a code before the reader is signed in, and then goes on to where they were heading. **Use a recovery code** takes one of the recovery codes instead. Signing in with a passkey asks for no code, since the passkey is already a second factor. After five wrong codes in a row, every code is refused for fifteen minutes.

![The code a sign-in stops at: Multi-factor authentication, the Verification code field, Verify, Use a recovery code, and Back to sign in.](./accounts-multi-factor-code.png)

An account has one second factor wherever it signs in. A member of the staff who set up an authenticator in the console is asked for its code on the site too, and one set up on the site is asked for when the same account signs in to the console. A member of the staff who has a passkey for the console sets the authenticator up from **Account settings** in the console rather than on the site, and the site says so.

The tenant's app offers the same from **Multi-factor authentication** on its **Account** screen. **Turn on** there shows the setup key, with a button to copy it into an authenticator app on the same phone, and the QR code, for an app on another device; the ten recovery codes it then shows come with buttons to copy and to share them. Signing in to the app with a password, or with Apple, Google, or Microsoft, stops at the code in the same way, whether multi-factor authentication was turned on in the app or on the site.

Multi-factor authentication is never required of readers: the requirement the operator can set covers Tenant admins alone, as [Multi-factor authentication](../../3-operations/12-security/2-multi-factor-authentication.md) describes.

### Lost multi-factor authentication

A reader who has lost their authenticator and every recovery code cannot get past the code when they sign in with their password, or with Apple, Google, or Microsoft. A passkey they have for the site still signs them in, since it asks for no code. Otherwise a Tenant admin removes their multi-factor authentication: choose **Remove** beside **Multi-factor authentication** on the reader's page, and confirm with **Remove**.

Removing it leaves the account behind its password alone, which is what someone holding a stolen password would ask for. Before you confirm, make sure the request comes from the reader, through a channel you already know is theirs rather than the one the request arrived on.

The reader's authenticator and recovery codes are deleted, and their password, their passkeys for the site, and any role they hold stay as they were. Their next sign-in asks for the password alone, and they can turn multi-factor authentication on again from **Account settings**. The reader is mailed a notice that the staff removed it, whatever their notification settings say, so one who did not ask for it finds out. A member of the staff appears under **Readers** too, so their multi-factor authentication is removed the same way: the passkeys they registered for the console are deleted with it, the notice they are mailed says that someone else removed it, and if the operator requires multi-factor authentication of their role, the console asks them to set it up again as they sign in.

![The confirmation that removes a reader's multi-factor authentication: its title names the reader, the text asks you to make sure the request comes from them and says what is deleted, and Cancel and Remove.](./accounts-multi-factor-remove.png)

**Remove** is offered only while multi-factor authentication is on, and never on the account you are signed in with, whose multi-factor authentication you turn off from your own **Account settings**.

## A reader's download of their data

A reader can download a copy of everything the site keeps about them, from **Account settings** on the site or the account screen in the app, so a request to see the data the site holds about them, under the APPI or the GDPR, is answered without anyone on the staff collecting it by hand. The staff cannot ask for it on a reader's behalf: point a reader who writes in at their account settings.

Once the reader asks, the copy is prepared within a minute or so. They are told it is ready in their notifications on the site and by email, whatever their notification settings say, and download it from the same place, as often as they like, for seven days. After that it is deleted, and they can ask again. A reader can ask once a day unless the operator allows more, as [Platform policies](../../3-operations/9-platform-policies.md) describes, and not while an earlier request is still being prepared. The copy is kept in the install's object storage, so a reader cannot ask for one while the operator has none set up. A copy that still cannot be prepared after three tries, 15 minutes apart, is shown to the reader as one that could not be prepared, and they can ask for another.

The copy is a ZIP file with one JSON file for each kind of record, the purchase history CSV the reader can already download beside them, and the icon they uploaded, if they show one:

| File | What it holds |
| --- | --- |
| `account.json`, `icon.png` or `icon.jpg` | Their name, email address, status, date of birth, when they signed up and confirmed their address, and the icon they uploaded, if they show one |
| `sign_in_methods.json` | Whether the account has a password and a second factor, the Apple, Google, and Microsoft accounts linked to it, and its passkeys |
| `email_changes.json` | Each change of email address they asked for in the last day, with the address they changed from. A request is deleted when the links that confirm it expire, a day after it was asked for, or later, once the site has finished with the mail telling them the address changed |
| `follows.json` | The series, episodes, and Authors they follow |
| `reading_positions.json`, `reading_history.json` | Where they stopped in each episode, and every episode they finished, except the ones they removed from their reading history |
| `removed_reads.json` | Every episode they finished and then removed from **Reading history** on **My Page** on the site, one at a time or all at once. The site keeps these so that a reader counts once for each episode they finish, in the statistics and when a subscription payment is shared among the Authors |
| `wait_free_tickets.json` | When their next ticket is ready on each series they read under **Free if you wait** |
| `activity.json`, `active_days.json` | Every series and episode they opened, episode they finished, purchase, comment, and rating, as the site counts them for its statistics and recommendations, and the days they were active in each series |
| `ratings.json` | The ratings they gave episodes |
| `comments.json`, `comment_reports.json` | Every comment they wrote, in whatever state it is now, and the comments they reported |
| `purchases.json`, `purchases.csv` | Everything they bought |
| `promotion_codes.json` | The promotion codes they used, and the purchase each was used on |
| `coin_transactions.json`, `coin_grants.json` | The coins they were granted and spent, and how many of each grant are left and when they expire |
| `subscriptions.json` | Their subscriptions, on the site and in the app |
| `preferences.json` | Their notification settings and viewer preferences, if they ever saved any |
| `notifications.json`, `announcement_reads.json` | Every notification sent to them, in their inbox or by email, with when they read it, and the announcements they read |
| `push_devices.json` | The browsers and devices they turned push notifications on in |
| `legal_page_consents.json` | Each version of the terms of service and the privacy policy they agreed to |
| `access_tickets.json` | The access tickets the staff issued to them |
| `contact_messages.json` | The contact messages they sent while signed in, with the replies on each |

It leaves out what is the staff's rather than the reader's: the roles they hold on the staff and the Authors their account is linked to, the notes staff keep on an access ticket or a contact message, which member of the staff approved, hid, or handled something, and the IDs the payment providers and stores keep the tenant's records under. Nor does it hold anything that would let whoever has the copy sign in as the reader or reach their devices: no password or second-factor secret, which the site does not keep in a form anyone could read, no link from the emails that confirm an address or reset a password, and no address push notifications are sent to. It also leaves out the checkouts they started and did not pay for, what they did on the site before signing in, which the site records against the browser rather than the account, and the summary of their activity that recommendations are worked out from, which is counted from the activity the copy already holds.

## Deleting a reader

**Delete** deletes the account exactly as if the reader had closed it themselves, and cannot be undone:

| What the reader had | What happens to it |
| --- | --- |
| Comments, and the reports they filed | Deleted |
| Purchases | Kept without the buyer, so sales and royalties do not change |
| Subscriptions to a plan | Canceled at once on the tenant's Stripe account, so the reader is not billed again. The period they already paid for is not refunded. A subscription the reader bought in the app is billed by the App Store or Google Play, where only the reader can cancel it: it is kept without the subscriber, and the reader cancels it in the store |
| Access tickets, follows, reading history, ratings, notifications, and linked Apple, Google, and Microsoft sign-ins | Deleted |
| Contact messages | Kept, shown as from **Guest** |
| Roles on the staff | Removed |
| A copy of their data they asked for | Deleted within the hour |

Suspend rather than delete when you may want to undo it.

You cannot suspend or delete the account you are signed in with, nor the tenant's last active Tenant admin: make someone else a Tenant admin first. Suspending, lifting a suspension, deleting, changing or clearing a date of birth, removing an icon, and removing multi-factor authentication are recorded in the [audit log](../3-setup/8-audit-log.md) as **Reader suspended**, **Reader suspension lifted**, **Reader deleted**, **Reader birth date changed**, **Reader birth date cleared**, **Reader icon removed**, and **Reader multi-factor authentication removed**.
