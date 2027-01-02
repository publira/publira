---
title: Members
description: Invite the publisher's staff to the console with the role each of them needs, change it, and remove them when they leave.
published: 2026-10-07
updated: 2027-01-02
---

**Members**, under **Administration**, lists everyone who can sign in to this console, and is where a Tenant admin brings staff in, changes their roles, and takes them out again. Only a Tenant admin sees it.

A member of staff is an account on the tenant's site that also holds a console role. Staff sign in to the console with the same email address and password they use on the site, or with Google or Microsoft where the tenant [offers them](../7-sign-in.md#signing-in-to-the-console), and taking someone's role away leaves their account on the site as it was. [A tenant's staff](../../3-operations/3-tenant-staff.md#members-and-users) explains this from the operator's side.

## The roles

| Role | What it may do |
| --- | --- |
| **Tenant admin** | Everything in the console, this screen included |
| **Editor** | The catalog, the site's pages, announcements, and campaign banners, and comment moderation |
| **Auditor** | See what an Editor works on, and the tenant's settings, without changing any of it |

[Tenant console](../index.md#roles) lists what each role covers. Keep the number of Tenant admins small: a Tenant admin can replace the tenant's payment and mail credentials, suspend and delete its readers' accounts, and change its staff.

## Inviting a member

Under **Invite a member**, enter the address in **Email address to invite**, choose its **Role**, and choose **Send invitation**. The role starts at **Editor**, so choose **Tenant admin** deliberately when that is what the person needs.

- **An address with no account on the site** is mailed an invitation to the chosen role, in the tenant's default language. The link in it leads to this console, where the invitee enters their **Full name** and a **Password** and chooses **Accept invitation**. Where the console's sign-in screen offers Google or Microsoft, so does the invitation: **Continue with Google** or **Continue with Microsoft** accepts it with an account the invitee already has, links that account to theirs for the console, and sets no password. They then sign in with that role. The link is valid for 24 hours.
- **An address that already has an account on the site**, active, with its address confirmed, and with a password its owner set through a link mailed to the address, by resetting it or by accepting an earlier invitation, is given the role at once, and no mail is sent. So is an account that signs in only with Apple, Google, or Microsoft. To sign in to the console, its owner first sets a password with **Forgot your password?** on the console's sign-in screen, since an account linked on the site signs in here only once it is [linked for the console](./9-your-account.md#linked-accounts). An account that already holds a role can be made a Tenant admin this way, which replaces its role; for any other role the console refuses it and points to **Members**, where the role is changed as described below.
- **Any other account on the site** is mailed an invitation, as an address with no account is. That includes an account that signed up on the site with a password it has not reset since, even once its address is confirmed: the password was chosen by whoever filled in the sign-up form, who need not be the address's owner, and following the confirmation link does not change who that was. Accepting the invitation replaces the account's name and password with the ones the invitee enters, and signs it out wherever it was signed in. Accepted with Google or Microsoft, it leaves the account without a password.

An invitee whose own account already uses multi-factor authentication may be told to accept without Google or Microsoft. They accept with the form, sign in, and then link the account from their [account settings](./9-your-account.md#linked-accounts).

![The Invite a member section: Email address to invite, Role set to Editor, and Send invitation.](./members-invite.png)

**Invitations** lists each invitation with the **Role** it grants, as **Pending**, **Accepted**, **Canceled**, or **Expired**. On a pending one, **Resend** mails it again with a new link, valid for another 24 hours, and **Cancel invitation** withdraws it. Either way the earlier link stops working. To try again after an invitation has expired or been canceled, or to change the role a pending one grants, invite the same address again with the role it should have.

![The Invitations list: an invitation to an Editor that expired, and one to a Tenant admin that was canceled, each with when it was sent and when it expires.](./members-invitations.png)

An invitation is mailed by the platform's mail server unless the tenant sends through its own, as [Email](./7-email.md) describes. If one does not arrive, check the invitee's spam folder, then the tenant's mail settings.

### Inviting while password sign-in is off

While [password sign-in to the console is off](../7-sign-in.md#turning-password-sign-in-off), an invitation offers **Continue with Google** and **Continue with Microsoft** alone, without the form. Anyone who could not sign in to the console otherwise is mailed one, including an account that would be given the role at once while it is on, and a member who has linked no Google or Microsoft account for the console. Accepting it links the account, and never lowers a role they already hold.

If their account uses multi-factor authentication, remove it before they accept, from their page under **Readers**, as [Lost multi-factor authentication](../2-readers/1-accounts.md#lost-multi-factor-authentication) describes. An invitation does not ask for the second factor, so it links no account to one that has it.

## Changing a role

In **Members**, choose the new role in the member's **Role** column and choose **Change role**. The change applies to the member's next action in the console, including in a console they already have open.

![The Members list: a Tenant admin's row with the Role field and Change role, their status, when they joined, and Remove.](./members-list.png)

## Removing a member

**Remove** on a member's row, confirmed with **Remove**, takes every role from them. They are shut out of the console from their next action. Their account stays on the site as a reader's, with their purchases and history.

To take away their reading too, suspend or delete the account from their page under **Readers**, which the member's name in the list links to. [Reader accounts](../2-readers/1-accounts.md) describes what each of the two leaves in place.

## The last Tenant admin

The console refuses to demote or remove the tenant's last active Tenant admin, yourself included, so that someone can always manage the staff. Make someone else a Tenant admin first.

If the last Tenant admin leaves the publisher or loses access to their account anyway, the operator can give the role to someone else, as [Recovering a tenant with no administrator](../../3-operations/3-tenant-staff.md#recovering-a-tenant-with-no-administrator) describes.

## What is recorded

Every invitation, resend, cancellation, acceptance, role change, and removal is recorded in the [audit log](./8-audit-log.md), with the Tenant admin who made it. An invitation, its resend and acceptance, and a role change also record the role they grant.
