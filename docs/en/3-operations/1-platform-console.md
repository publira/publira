---
title: The Platform Console and publiractl
description: Choose between publiractl and the Platform Console, create the first operator, manage the operators who sign in, let them sign in with Google, Microsoft, or a passkey, and remove a multi-factor authentication an operator lost.
published: 2026-10-06
updated: 2027-01-02
---

An install is managed from one of two places, and most tasks can be done from either. This page says how they differ, how the Platform Console gets its first operator, and how operators are added and given roles after that.

## Choosing between them

`publiractl` is a command you run with the image of the release the install runs, as in [Installing](../2-deployments/2-installing.md), or with `docker compose run --rm publiractl` on a [Docker Compose](../2-deployments/3-docker-compose.md) install. It connects to the database directly as `publira_platform`, so it works on an install that runs no Platform Console, and it needs nothing more than that connection: no account, no browser, and no other process running.

The Platform Console is `web-platform`, a web app operators sign in to. It has accounts of its own, each with a role, so you can let someone look at every tenant without letting them change anything, and it records which operator made each change.

Both write through the same code, so a tenant created from one is the same as a tenant created from the other, and you can use both on one install. What differs is the tasks each one offers:

| Task | `publiractl` | Platform Console |
| --- | --- | --- |
| Creating, changing, and suspending tenants | Yes | Yes |
| A tenant's members and administrator invitations | Yes | Yes |
| Creating a console account with a password, sending no mail | Yes | No |
| Platform operators | No | Yes |
| Removing an operator's lost multi-factor authentication | Yes | No |
| The platform's defaults, policies, and retention periods | Yes | Yes |
| The readers of every tenant | No | Yes |
| Reading the audit log | No | Yes |
| Running the maintenance jobs | Yes | No |

Every change either one makes to a tenant or its staff is recorded in the Platform Console's **Audit logs**. A change made from `publiractl` names no operator there: its actor is **Command line**.

![An entry of the Platform Console's audit log: Created a tenant, with Command line as its actor, the outcome success, and the tenant it created.](./platform-console-audit-log-command-line.png)

If you run no Platform Console, `publiractl` is enough to run an install. What you give up is reading the audit log and acting on readers' accounts across tenants; each tenant's administrators still manage their own readers from the tenant console.

## The first operator

Run `web-platform` as [Installing](../2-deployments/2-installing.md#the-platform-console-with-web-platform) describes, and open it. Until it has an operator, every address in it leads to the **Initial setup** screen, which asks for:

- **Full name**, **Email address**, and **Password**, with **Password (confirm)**: the first operator's account.
- **Default language**: the language the Platform Console starts in. It also becomes the platform's default language, replacing the one `publiractl setup` saved. Each operator can switch the language they see later, and each tenant picks its own when it is created.
- **Default time zone**: the time zone a tenant starts on when it is created without one, and the one the Platform Console shows and counts dates in. It starts on your browser's time zone, and leaving it as it is saves that zone, replacing the one `publiractl setup` saved; search for a region or a city to pick another. Tenants that already exist keep their own.
- **Default currency**: the currency every tenant sells in until its administrators save **Payment settings** of their own. It starts on the one `publiractl setup` saved, so leaving it as it is keeps that currency; type a name or an ISO 4217 code such as `EUR` to find another. Once a tenant that sells in it has a purchase, the field is read-only and says so, since that tenant's prices are amounts in it. If the saved currency cannot be read, the field is read-only too and says so, and setup keeps the currency as it is; change it afterwards from **General settings**. [Platform defaults](./9-platform-policies.md#platform-defaults) says what the currency reaches.
- **Help links**: where the Platform Console's Help links lead, **Official documentation**, **Custom URL**, or **Disabled**. **Custom URL** asks for the **Documentation base address**. It starts on the choice the platform has saved, **Official documentation** until one is chosen, so leaving it as it is keeps that choice. If the saved choice cannot be read, the options are read-only and say so, and setup keeps the choice as it is; change it afterwards from **General settings**. [Platform defaults](./9-platform-policies.md#platform-defaults) says what each choice does.

![The Initial setup screen: Full name, Email address, Password, Password (confirm), Default language, Default time zone, Default currency, Help links, and Create administrator.](./platform-console-initial-setup.png)

**Create administrator** creates the account with the **Super admin** role and sends you to the sign-in screen. From then on the setup screen is gone: there is no second first operator, and nothing in `publiractl` creates an operator. Every later operator is added by a Super admin from **Operators**.

The Platform Console's accounts are its own. The tenant administrator `publiractl setup` created cannot sign in to it, and an operator cannot sign in to a tenant's console with their operator account.

## Operator roles

Each operator holds one of three roles:

| Role | What it may do |
| --- | --- |
| **Auditor** | See everything: the dashboard, tenants and their members, users, the audit log, and the platform's settings. It changes nothing but its own account |
| **Operator** | Everything an Auditor may, and change tenants, their members and invitations, readers' accounts, and the platform's settings and services |
| **Super admin** | Everything an Operator may, and add operators, change their roles, suspend or deactivate them, register the clients they sign in with Google and Microsoft through, and turn password sign-in off and on |

Every role can open the same screens. A button for a change your role may not make is not shown, and a form of saved settings your role may not change is read-only, under a line naming the roles that can change it. An Auditor therefore sees every settings screen read-only, and **Sign-in** is read-only for everyone but a Super admin. The full table is in the [`publira server` reference](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#platform-console-role-permissions).

## Managing operators

**Operators**, under **Governance** in the sidebar, lists every operator with their role and status. Only a Super admin can change anything there.

![The Operators list with Add operator: a Super admin, an Operator, an Auditor, and a suspended Operator, each with their email address, role, status, and Details.](./platform-console-operators.png)

### Adding an operator

**Add operator** asks for the operator's **Name**, **Email address**, and **Role**, and creates the account at once. The new operator is mailed a link to a screen that sets the account's first password, and signs in with that password once it is set. If the platform has a client for [Google or Microsoft](#signing-in-with-google-or-microsoft), that screen offers **Continue with Google** or **Continue with Microsoft** as well: the operator who chooses it signs in with that account from then on, and has no password. The link is valid for 24 hours; after that, they open it and choose **Send reset email** to get a new one. That mail, like every mail the Platform Console sends, is sent by `publira worker`, from the SMTP settings the platform saved, in the platform's default language.

If the address already has a Platform Console account that holds no role, that account is given the role instead of a new one being created. It keeps the way it signs in, so its mail carries no password link and only says it can now sign in.

![The Add operator form: Name, Email address, Role, and Add.](./platform-console-add-operator.png)

An address that already belongs to an operator, including a deactivated one, cannot be added again.

### Changing an operator's role

Open the operator from **Operators** and choose a new role under **Change role**. Nobody can change their own role, so a Super admin can never demote themself, and the install always keeps the Super admin who is acting.

![An operator's page: Suspend and Deactivate at the top, Profile with the operator's name, email address, current role, status, and when the account was created, and Change role with the Role field and Save.](./platform-console-operator.png)

### Suspending and deactivating

On the same screen:

- **Suspend** stops the operator from signing in and ends the sessions they have open. **Reactivate** lets them sign in again.
- **Deactivate** ends the account for good. A deactivated account can never be used again, and its address cannot be added as a new operator; the changes it made stay in the audit log under its name.

Neither can be done to your own account.

## Signing in with Google or Microsoft

Operators can sign in with the Google or Microsoft account they already use at work, as well as with a password. The sign-in screen shows **Continue with Google** and **Continue with Microsoft**, each once a Super admin has registered the platform's client for it under **Sign-in**, in the **Services** group of the sidebar.

![The sign-in screen once both clients are registered: Continue with Google, Continue with Microsoft, and Sign in with a passkey below Email address, Password, and Sign in.](./platform-console-sign-in-providers.png)

Neither button creates an operator. An account signs in only once an operator has linked it to theirs, from the link they were mailed when they were added or from [Account settings](#linked-accounts). Signing in this way asks for the operator's second factor as a password does, and for one to be set up where [the platform requires it](./12-security/2-multi-factor-authentication.md#platform-operators), unless the platform [leaves multi-factor authentication to Google and Microsoft](#leaving-multi-factor-authentication-to-google-and-microsoft).

### Registering the clients

![Sign-in: the Google section with its Callback URL and Client ID, the Microsoft section with its Callback URL, Application (client) ID, and Directory (tenant) ID, then Leave multi-factor authentication to Google and Microsoft, which cannot be turned on until a client is registered, and Password sign-in, which cannot be turned off until then.](./platform-console-sign-in-clients.png)

Each section shows a **Callback URL**, the address the provider sends an operator back to. It is built from the address you opened the Platform Console on, so open it on the one operators use. Both providers accept only an `https` address there, `localhost` aside.

For Google, in the Google Cloud console, under **Google Auth Platform**:

1. Under **Audience**, choose **Internal** if every operator has an account in your Google Workspace organization. Otherwise choose **External** and publish the app.
2. Under **Clients**, create an OAuth client of type **Web application**, and add the **Callback URL** under **Authorized redirect URIs**.
3. Copy the client ID into **Client ID** on **Sign-in**, and choose **Save**.

For Microsoft, in the Microsoft Entra admin center, under **App registrations**:

1. Register an app for the accounts of your own directory only, with a redirect URI of the **Web** platform set to the **Callback URL**.
2. Under **Authentication**, select **ID tokens** under **Implicit grant and hybrid flows**.
3. Copy **Application (client) ID** and **Directory (tenant) ID** from the app's **Overview** into the fields of the same names on **Sign-in**, and choose **Save**.

Only accounts of that directory can sign in. Neither client needs a client secret, so **Sign-in** asks for none.

### Replacing and removing a client

Enter the new values and choose **Save** to replace a client. Linked Google accounts stay linked. A Microsoft account of another directory stops signing in when **Directory (tenant) ID** changes, so its operator links an account of the new one.

**Remove** takes the provider off the sign-in screen, and nobody can sign in with it from then on. An operator who has no password sets one first, by choosing **Forgot your password?** on the sign-in screen. While [password sign-in is off](#turning-password-sign-in-off), they link an account of the other provider instead.

### Leaving multi-factor authentication to Google and Microsoft

**Leave multi-factor authentication to Google and Microsoft**, on **Sign-in** as well, decides whether an operator who signs in with one of them is still asked for the Platform Console's own second factor. It is off until a Super admin turns it on. While it is on, a sign-in with Google or Microsoft goes straight to the Platform Console, for an operator who has set up an authenticator app or a passkey and where [the platform requires it](./12-security/2-multi-factor-authentication.md#platform-operators) alike. A sign-in with a password asks for the second factor as before.

![Leave multi-factor authentication to Google and Microsoft on Sign-in while it is off: the status, what it relies on, and Turn on.](./platform-console-provider-mfa.png)

Google and Microsoft do not tell the Platform Console whether they asked for a second factor, so the setting relies on your organization's own rule. Before you choose **Turn on**, require a second factor at Google or Microsoft of every account the registered clients let in. A Google client whose audience is **External** lets in accounts your organization does not manage, and cannot require anything of.

**Turn on** cannot be chosen until a client is registered, and the last client cannot be removed while the setting is on. A change applies from each operator's next sign-in, and signs nobody out.

### Turning password sign-in off

**Password sign-in**, on **Sign-in** as well, decides whether an operator can sign in to the Platform Console with an email address and a password, or with [a passkey alone](#signing-in-with-a-passkey). Once every operator signs in with Google or Microsoft, turn it off, and a stolen password no longer signs anyone in.

![Password sign-in on Sign-in while it is on: the status, what it decides, and Turn off.](./platform-console-password-sign-in.png)

Before you choose **Turn off**:

- Register at least one client. Until then the button cannot be chosen, since nobody could sign in. For the same reason, the last client cannot be removed while password sign-in is off.
- Check that you can sign in with your own linked account, and have every other operator link one from [Account settings](#linked-accounts). An operator who has linked none cannot sign in until password sign-in is turned on again.

While it is off:

- The sign-in screen shows only **Continue with Google** and **Continue with Microsoft**, each if its client is registered, without the password form, **Forgot your password?**, and **Sign in with a passkey**.
- Nobody who is signed in is signed out, and a password still answers [Confirm it's you](#confirming-its-you).
- An operator you add sets their account up with Google or Microsoft from the link they are mailed, not with a password.

**Turn on** lets passwords sign operators in again. If nobody can sign in with Google or Microsoft to choose it, for example because the client was deleted at the provider, turn it on with `publiractl`, which needs no account to run:

```bash
publiractl operator enable-password-sign-in
```

The sign-in screen can go on leaving out the password form for a minute or so after the command; reload it until the form appears. The registered clients stay as they are. Each change, from the console or with the command, is recorded in the Platform Console's **Audit logs**.

## Notifications

The bell in the console's header counts the notifications addressed to you that you have not read, and lists the newest of them. **View all** opens **Notifications**, which lists every one, newest first, with a link to the tenant one is about. Every operator is notified when a scheduled episode could not be published, when a tenant was deleted, and when deleting a tenant stopped on an error. **Mark as read** marks one notification, and **Mark all as read** marks every one.

## An operator's own account

**Account settings**, in the account menu of the console's header, changes your email address. A confirmation link is mailed to both the current and the new address. Each link opens a screen with **Confirm the change**, and the change takes effect once it has been chosen on both. An account that has no password shows **Set a password** in place of this form and of **Change password** below it, which mails you a link to set one.

![The account menu open from the console's header: the operator's name, public ID, and role, Account settings, and Sign out.](./platform-console-account-menu.png)

![Change email address on Account settings: Current email address, New email address, Current password, and Send confirmation email.](./platform-console-account-settings.png)

**Change password**, below it on the same page, sets a new password: enter the current one, and the new one twice. The change takes effect at once. Every other device you are signed in on is signed out, the reset links mailed to you before it stop working, and a notice of the change is mailed to your address.

![Change password on Account settings: Current password, New password, Confirm new password, and the Change password button.](./platform-console-account-password.png)

If you have forgotten the current password, sign out, choose **Forgot your password?** on the sign-in screen, and set a new one from the link you are mailed; the link is valid for 24 hours. The sign-in screen does not show **Forgot your password?** while [password sign-in is off](#turning-password-sign-in-off).

![The Platform Console's sign-in screen: Email address, Password, Sign in, Sign in with a passkey, and Forgot your password?](./platform-console-sign-in.png)

### Linked accounts

**Linked accounts**, on the same page, lists the Google and Microsoft accounts you can sign in with, for each provider the platform has a client for and each one you have linked. You can link one account of each.

![Linked accounts on Account settings: a Google account with its address, the date it was linked, and Unlink, and Microsoft, not linked, with Link.](./platform-console-linked-accounts.png)

- **Link** sends you to the provider to sign in, then asks you to confirm it's you: with your password, with a code from your authenticator app, with a passkey, or with an account you have already linked. The account is linked once you have.
- **Unlink** asks you to confirm it's you in the same ways. An account without a password keeps its last linked account; set a password first, by choosing **Forgot your password?** on the sign-in screen, to unlink it. While [password sign-in is off](#turning-password-sign-in-off), an account with a password keeps its last linked account too.

An account that is already linked to another operator cannot be linked to yours.

### Multi-factor authentication

**Multi-factor authentication**, on the same page, asks for a code from an authenticator app, or for a passkey, each time you sign in, after your password or after Google or Microsoft. A sign-in with Google or Microsoft does not ask for it while the platform [leaves it to them](#leaving-multi-factor-authentication-to-google-and-microsoft). To use an authenticator app, choose **Set up**, which shows a QR code to scan with the app, and the same key as text for an app that cannot scan. Enter the six-digit code the app then shows, and choose **Turn on multi-factor authentication**. To use a passkey instead of the app, or beside it, see [Signing in with a passkey](#signing-in-with-a-passkey).

When you set up the first of them, the page shows ten recovery codes, once: keep them somewhere safe, apart from your phone. Each one signs you in a single time while the authenticator or the passkey is out of reach. The app and every passkey on the account share the ten codes.

![Multi-factor authentication on Account settings while it is off: the status, Set up under Authenticator app, and Add a passkey under Passkeys.](./platform-console-account-multi-factor-authentication.png)

From then on, signing in stops after the password at **Multi-factor authentication** and asks for the code, or for a passkey if you have one. A sign-in with a recovery code says how many are left. Once an authenticator app is set up, the same card has two forms:

- **Regenerate recovery codes** replaces every code you hold, used or not, with ten new ones. It takes a code from the authenticator, not a recovery code. If passkeys are your only second factor, it is under **Passkeys** instead: choose **Regenerate with a passkey** and unlock one of them.
- **Turn off multi-factor authentication** removes the authenticator app. It takes a code from the authenticator or a recovery code. Your passkeys stay, and multi-factor authentication stays on while you have any. You can set the app up again at any time, with a new authenticator if you have one.

The platform can require it of every operator, as [Security](./12-security/2-multi-factor-authentication.md#platform-operators) describes. You are then asked to set it up the next time you sign in, with **Set up an authenticator app** or **Set up a passkey**, and signing in finishes once you have. While it is required, your last second factor cannot be removed: add another one first.

### Signing in with a passkey

A passkey signs you in with your device's screen lock, a password manager, or a security key. To add one, choose **Add a passkey** under **Passkeys**, on the same card as the authenticator app, and confirm it when the browser asks. The page then asks for a name, such as the device that keeps it, so that you can tell your passkeys apart. Each one is listed with when it was added and last used, and **Rename** and **Remove** beside it.

Adding a passkey, removing one, and setting up the authenticator app each ask for a second factor you already have. Enter a code from the authenticator app or a recovery code in the field, or leave it empty to confirm with one of your passkeys. Adding your first second factor asks for none.

From then on, the screen after your password offers **Use a passkey** first. **Enter a code instead** brings up the field for a code, and reads **Enter a recovery code instead** if a passkey is the only second factor you have. A passkey the console refuses counts toward the same lock as a wrong code.

**Sign in with a passkey**, below the form on the sign-in screen, signs you in with the passkey alone: you type no email address, password, or code. Browsers that support it also offer your passkey among the suggestions of the **Email address** field. A passkey proves both that you hold it and that you can unlock it, so the console asks for nothing more, even where the platform requires multi-factor authentication. The button is not there in a browser that cannot use a passkey, or while [password sign-in is off](#turning-password-sign-in-off).

A passkey signs you in by itself once you have signed in with your password and that passkey together. One you set up right after your password, because the platform required it, already has. One you added from **Account settings** has not, and the sign-in screen tells you so when you try it: sign in with your email address and password, and choose **Use a passkey** on the next screen. Using it after Google or Microsoft does not do this, since you give no password there. Changing or resetting your password asks for this once more of each passkey.

If you have lost a device that holds a passkey, sign in with what you have left and remove that passkey as soon as you can: a passkey that signs you in by itself lets in anyone who can get past the device's screen lock.

Passkeys work only once the install gives `publira server` the address operators open the Platform Console at, in `PUBLIRA_PLATFORM_APP_URL`, as [Installing](../2-deployments/2-installing.md#the-platform-console-with-web-platform) describes. Without it, or where the address is an IP address rather than a host name, **Passkeys** is not on the card.

### Confirming it's you

The Platform Console keeps you signed in for a day, so the changes a session someone else got hold of could do the most harm with ask you to prove it is still you, even while you are signed in:

- Adding an operator, changing an operator's role, and deactivating an operator.
- Creating a tenant, changing its name or domains, and deleting it.
- Adding a member to a tenant, inviting one, and changing a member's role.
- Deleting a user's account.
- Saving the email, storage, or search settings, and, under **Sign-in**, saving or removing a client and turning password sign-in off or on.
- Saving the security, community, or retention policies.

The first of them you make shows **Confirm it's you**. Answer it in one of these ways:

- Enter your **Password** and choose **Continue**.
- If you have turned on multi-factor authentication, leave the password empty, enter a code from the authenticator app under **Or a code from your authenticator app**, and choose **Continue**. A recovery code works there too, and is spent.
- If you have a passkey, choose **Use a passkey** and unlock it.
- If you have linked a Google or Microsoft account, choose **Continue with Google** or **Continue with Microsoft**, and sign in with that account in the window that opens. The window closes by itself. If your browser blocks it, allow pop-ups for the Platform Console and choose the button again.

An account that has no password is not asked for one.

![Confirm it's you, opened by Add on the Add operator form: the Password field above Cancel and Continue.](./platform-console-confirm-its-you.png)

The change then goes ahead as you submitted it. **Cancel** leaves it unmade. For the next fifteen minutes the Platform Console does not ask again, until you sign out or change your password. A wrong password counts toward the same limit as the one **Change email address** and **Change password** ask for, and a wrong code or a refused passkey toward the same lock as at sign-in. Each time you confirm it's you, and each refusal, is recorded in the Platform Console's **Audit logs**.

### Lost multi-factor authentication

An operator who turned on multi-factor authentication and has since lost every second factor, the authenticator and their passkeys, and every recovery code cannot sign in to the Platform Console, and no other operator can remove it from their account there. Remove it with `publiractl`:

```bash
publiractl operator reset-mfa --email operator@example.com
```

`--user <public ID>` names the account instead of `--email`. The command removes the account's authenticator, its passkeys, and every recovery code, and nothing else: its password, its role, and its status stay as they were. The operator then signs in with their password alone and sets multi-factor authentication up again from **Account settings**. If the platform requires it of every operator, the sign-in asks them to set it up before it finishes.

This is also the way back in when the operator who lost it is the install's only **Super admin**, since `publiractl` needs no account to run.

Removing it leaves the account behind its password alone, which is what someone holding a stolen password would ask for. Before you run the command, confirm that the request comes from the operator, through a channel you already know is theirs rather than the one the request arrived on.

The removal is recorded in the Platform Console's **Audit logs**, with **Command line** as the actor.
