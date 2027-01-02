---
title: A tenant's staff
description: Give a tenant's staff access to its console, choose their roles, remove a multi-factor authentication a member lost, turn password sign-in back on, and recover a tenant that lost its last administrator.
published: 2026-10-06
updated: 2027-01-02
---

A tenant's staff are the people who sign in to its console. This page covers how they get there from the operator's side: inviting the first administrator, the roles staff hold, and what to do when a tenant has no administrator left. Once a tenant has an administrator, that administrator manages the rest of the staff from **Members** in the tenant console, as [Members](../4-console/3-setup/6-members.md) describes, and the operator is needed again only when something goes wrong.

The `publiractl` commands here are run as on [The Platform Console and publiractl](./1-platform-console.md#choosing-between-them), and every one of them names its tenant with `--tenant`, by domain or by public ID. Their full list of flags is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#tenant).

## Members and users

Every account belongs to one tenant: a reader who signs up on two tenants' sites has two accounts, one in each. An account is a **user** of its tenant. A user who also holds a console role is a **member** of the tenant's staff, and can sign in to its console.

This has the following consequences:

- Making someone staff never moves their account. A reader of the tenant who is given a role signs in to the console with the address and password they already read with.
- Taking someone's role away keeps their account. They stay a reader of the tenant, and can be given a role again later.
- While an account holds a role, it reads every published episode of the tenant on the site and in the app without buying it, so staff can check their catalog as readers see it. On the site, a paid episode opened this way says beside its price that it is open through the role, and that a reader who has not bought it sees a purchase prompt in place of its pages. The tenant's age checks still apply to it, and it cannot rate episodes, so the staff's own reading does not count toward the ratings the site shows. Taking the role away takes this away with it.

## The three roles

| Role | What it may do |
| --- | --- |
| **Tenant admin** | Everything in the console: the staff and their invitations, every setting of the tenant, its site and branding, the mail, payment, push notification, sign-in, and Google tag integrations, readers' accounts and contact messages, access tickets, purchases and their refunds, royalties, and the audit log. Where the tenant requires episodes to be reviewed before they are published, approving or returning them, changing an episode once it is published, and changing a series' **Free if you wait** and **Free after publication**, are a Tenant admin's alone |
| **Editor** | Write the catalog — series, episodes, Authors, labels, genres — and the tenant's pages, announcements, and campaign banners, and moderate comments. Where the tenant requires review, submit episodes for it, as [Review before publishing](../4-console/1-catalog/2-episodes.md#review-before-publishing) describes |
| **Auditor** | See what an Editor works on, and the tenant's settings, without changing any of it |

Each role includes everything the roles below it may do. The console hides what a role may not use: an Editor sees no **Members**, **Readers**, **Royalties**, or **Purchases** in its sidebar, and an Auditor sees no button that changes anything.

A tenant needs at least one Tenant admin, since only a Tenant admin can give anyone else a role.

## Giving staff access

There are three ways, and which one fits depends on whether the person already has an account in the tenant, and whether the install sends mail.

### Inviting a Tenant admin

An invitation is mailed to an address and makes it a Tenant admin when accepted. It is how a new tenant usually gets its first administrator, through the addresses given when it was created, and how more are added later.

- **Platform Console**: open the tenant from **Tenants**, choose **Members**, enter the address under **Invite a tenant admin**, and choose **Invite admin**.
- **publiractl**: `publiractl tenant invite create --tenant comics.example.com --email editor-in-chief@comics.example.com`

![A tenant's Members screen in the Platform Console: the Profile and Members tabs, and Invite a tenant admin with a link to the tenant's console, Email address to invite, and Invite admin.](./tenant-staff-invite-admin.png)

Before you invite anyone, open the link to the tenant's console above the form and check that its sign-in screen appears. The invitation links to the same host, so while the host's DNS, certificate, or routing is not ready, the invitee cannot open it. When you create a tenant whose console host is not ready yet, leave **Initial admin emails (optional, multiple allowed)** empty and invite its administrator here afterwards.

The invitee is mailed a link to the tenant's console, in the tenant's default language. On it they enter their **Full name** and a **Password**, choose **Accept invitation**, and sign in. Where the tenant [offers Google or Microsoft](../4-console/7-sign-in.md#signing-in-to-the-console) on its console's sign-in screen, they can accept with one of those accounts instead, and set no password. While the tenant has [password sign-in to its console turned off](../4-console/7-sign-in.md#turning-password-sign-in-off), those accounts are the only way to accept. The link is valid for 24 hours.

An address that belongs to an active account of the tenant, whose owner has confirmed the address and set its password, is not invited: it becomes a Tenant admin at once, and no mail is sent. A password counts as the owner's when it was set through a link mailed to the address, by resetting the password or by accepting an earlier invitation, or when the account was created with `tenant admin create`; an account that signs in only with Apple, Google, or Microsoft has none to check. This replaces any role it held before, so an Editor invited this way becomes a Tenant admin.

Any other account of the tenant is mailed the invitation, as a new address is. That includes an account that signed up on the tenant's site with a password it has not reset since, even once its address is confirmed: the password was chosen by whoever filled in the sign-up form, who need not be the address's owner, and following the confirmation link does not change who that was. The same goes for an account whose address was changed after its password was set. Accepting the invitation replaces the account's name and password with the ones the invitee enters, and signs it out wherever it was signed in. A suspended account can accept only once it is no longer suspended.

The invitation mail is sent by `publira worker`, from the tenant's own SMTP settings if it has saved some, and from the platform's otherwise. An install with no worker running creates the invitation and sends nothing.

An invitation sent from the Platform Console or `publiractl` can only make a Tenant admin. Editors and Auditors are given their role as described in [Adding an existing user](#adding-an-existing-user), or are invited by one of the tenant's own administrators, whose console lets an invitation grant any of the three roles.

### Following an invitation up

**Invitations**, on the same **Members** screen, lists every invitation of the tenant, the ones its own administrators sent from the tenant console included, with the **Role** accepting it grants and its status: **Pending**, **Accepted**, **Canceled**, or **Expired**.

- **Resend**, on a pending or an expired invitation, mails it again with a new link, valid for another 24 hours. The previous link stops working. An invitation that was accepted after you opened the screen is not mailed again, and the list then shows it as **Accepted**.
- **Cancel**, on a pending invitation, withdraws it, and its link stops working.

![Invitations: an Editor's that expired, a Tenant admin's that was canceled, and a Tenant admin's that expired, each with its role, when it was created and when it expires, Resend, and Cancel.](./tenant-staff-invitations.png)

From the command line, `publiractl tenant invite list --tenant comics.example.com` prints each invitation with its ID, and `tenant invite resend --id <ID>` and `tenant invite cancel --id <ID>` act on one, an expired one included.

The tenant's own administrators see the same invitations in the tenant console, and can send, resend, and cancel them there.

### Adding an existing user

A reader of the tenant can be given any of the three roles directly, without mail:

- **Platform Console**: on the tenant's **Members** screen, enter the address under **Add member**, choose a **Role**, and choose **Add member**.
- **publiractl**: `publiractl tenant member add --tenant comics.example.com --email reader@example.com --role tenant_editor`. `--role` is one of `tenant_admin`, `tenant_editor`, and `tenant_auditor`.

![Add member: Email address to add, Role, and Add member.](./tenant-staff-add-member.png)

This only works for an address whose account in the tenant would be made a Tenant admin at once by an invitation, as described in [Inviting a tenant admin](#inviting-a-tenant-admin): active, with its address confirmed, and with a password its owner set. Any other is refused. That includes an account that signed up on the tenant's site and has not reset its password since, even once its address is confirmed, because whoever filled in the sign-up form chose its password: invite it instead, and accepting the invitation sets a new one. Someone without an account is invited too. A suspended account is refused until it is no longer suspended. An account that already holds a role is changed with **Change role** instead.

### Creating an account without mail

`publiractl tenant admin create` creates a console account outright: it is given a password, its address counts as verified, and it can sign in at once. It sends no mail, which makes it the way an install that sends none gets its first administrator, and any later member of staff.

```bash
publiractl tenant admin create \
  --tenant comics.example.com \
  --email owner@comics.example.com \
  --name Owner \
  --generate-password
```

`--generate-password` prints the password once, to the terminal and nowhere else, so pass it on to its owner before you close the terminal. The [reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#tenant) gives the other ways to set it, and `--role` creates an Editor or an Auditor instead of a Tenant admin. The Platform Console has no equivalent.

The address must not have an account in the tenant yet. For one that does, use `tenant member add` instead.

## Changing a role and removing someone

On the tenant's **Members** screen in the Platform Console, **Change role** gives a member another role, and **Remove** takes every role from them.

![The Members list: a Tenant admin, an Editor, and an Auditor, each with their email address, role, status, when they joined, Change role, and Remove.](./tenant-staff-members.png)

From the command line:

```bash
publiractl tenant member list --tenant comics.example.com
publiractl tenant member update-role --tenant comics.example.com --user <public ID> --role tenant_auditor
publiractl tenant member remove --tenant comics.example.com --user <public ID>
```

`tenant member list` prints each member's public ID, which `--user` takes.

The console reads a member's role on every request, so a change applies at once, to a console they already have open as well. A removed member keeps their account as a reader of the tenant, so their purchases and history stay theirs.

## Lost multi-factor authentication

A member of staff who turned on multi-factor authentication and has since lost every second factor — the authenticator and their passkeys — and every recovery code cannot sign in to the console. Another Tenant admin of the tenant can remove it from the member's page under **Readers**, as [Lost multi-factor authentication](../4-console/2-readers/1-accounts.md#lost-multi-factor-authentication) describes. When none can, because the member is the tenant's only Tenant admin or every other one is out of reach, you can:

```bash
publiractl tenant member reset-mfa --tenant comics.example.com --email editor@comics.example.com
```

`--user <public ID>` names the account instead of `--email`. The command removes the account's authenticator, every passkey it registered, whichever console address it was registered on, and every recovery code, and nothing else: its password and its role stay as they were. The member then signs in with their password alone and sets multi-factor authentication up again from **Account settings**, as [Your account](../4-console/3-setup/9-your-account.md) describes. If the platform requires multi-factor authentication of their role, the console asks them to set it up as they sign in.

Removing it leaves the account behind its password alone, which is what someone holding a stolen password would ask for. Before you run the command, confirm that the request comes from the member, through a channel you already know is theirs rather than the one the request arrived on.

The removal is recorded in the Platform Console's **Audit logs**, with **Command line** as the actor, and the member is mailed a notice that someone else removed it, so one who did not ask for it finds out. The Platform Console itself has no equivalent.

## Turning password sign-in back on

A Tenant admin can [turn password sign-in to the tenant's console off](../4-console/7-sign-in.md#turning-password-sign-in-off), which leaves Google and Microsoft as the only ways in. If neither signs anyone in any more, for example because the client was deleted at the provider, nobody can turn it on again from the console, and you can:

```bash
publiractl tenant enable-password-sign-in --tenant comics.example.com
```

Members then sign in with their password, and one who has none sets one with **Forgot your password?** on the sign-in screen. The screen can go on leaving out the password form for a minute or so after the command; reload it until the form appears. The clients stay as they are. The change is recorded in the Platform Console's **Audit logs**, with **Command line** as the actor. The Platform Console itself has no equivalent.

While password sign-in is off, an account you add with **Add member** or create with `tenant admin create` cannot sign in to the console until a Google or Microsoft account is linked to it. Invite its address, and its owner links one by accepting the invitation.

## Recovering a tenant with no administrator

The tenant console refuses to demote or remove its last Tenant admin, so a tenant normally always has one. It can still lose the last one in practice: the administrator leaves the publisher, loses access to their mailbox, or has their account taken over.

The Platform Console and `publiractl` do not keep a last Tenant admin in place, precisely so an operator can step in:

- **Someone on the staff should take over.** Give their account the Tenant admin role, with **Change role** or `tenant member update-role --role tenant_admin`.
- **The new administrator has no account in the tenant.** Invite them, or create the account with `publiractl tenant admin create` when they cannot receive mail.
- **The last administrator lost their multi-factor authentication.** Remove it with `tenant member reset-mfa`, as [Lost multi-factor authentication](#lost-multi-factor-authentication) describes, and they sign in again with their password.
- **No administrator can sign in with Google or Microsoft, and password sign-in is off.** Turn it back on with `tenant enable-password-sign-in`, as [Turning password sign-in back on](#turning-password-sign-in-back-on) describes.
- **The last administrator's account is compromised.** Give the role to someone else first, then take it from the compromised account with **Remove**, which shuts it out of the console at once. The account can still sign in to the tenant's site as a reader; the new administrator can suspend it from **Readers** in the tenant console.

Each of these changes is recorded in the Platform Console's **Audit logs**, with the operator who made it, or **Command line** for one made from `publiractl`. What the tenant's own staff change from the tenant console is recorded in the tenant's audit log instead.
