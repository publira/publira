---
title: Your account
description: Change the email address and the password you sign in to the console with, link a Google or Microsoft account, protect your account with multi-factor authentication, a passkey, and recovery codes, and read the notifications the console sends you.
published: 2026-10-07
updated: 2027-01-02
---

Every member of staff, whatever their role, manages their own console account from **Account settings**, in the account menu at the top of the console. It has a card each for **Change the email address**, **Change password**, and **Multi-factor authentication**, and one for **Linked accounts** where the tenant offers Google or Microsoft on the console's sign-in screen.

![The account menu opened from the top of the console: the member's name, public ID, and role, then Account settings and Sign out.](./your-account-menu.png)

## Changing your email address

Under **Change the email address**, enter your **Current email address**, the **New email address**, and your **Current password**, and choose **Send the confirmation email**.

![The Change the email address card: Current email address, New email address, Current password, and Send the confirmation email.](./your-account-email-address.png)

A confirmation mail is sent to both addresses. Each link opens a screen with **Confirm the change**, and the change needs it chosen on both links, each within 24 hours. Opening a link alone confirms nothing, so a mail filter that checks the links it delivers cannot confirm the change for you. Requiring the current address stops someone who has only your password from moving the account to an address of theirs. Until both are confirmed, you keep signing in with the current address. Once both are, you sign in with the new one, and the old address is told the address was changed.

The new address must not belong to another account on the tenant, a reader's included, and an address that differs from that account's only by a `+tag` counts as its address. Nor can it be one the tenant refuses under [Refused email addresses](./1-settings.md#refused-email-addresses): the console says the tenant does not accept that address, and you enter another. An account that takes the address before the second link is confirmed stops the change there, and you keep the current address. A second request replaces the first, whose links stop working.

Since your console account is also your account on the site, the change applies to both.

## Changing your password

Under **Change password**, enter your **Current password** and the **New password**, enter the new one again under **Confirm new password**, and choose **Change password**. The new password needs at least eight characters and has to differ from the current one. It cannot be one of the most commonly used passwords, such as `password` or `12345678`, or your own email address.

![The Change password card: Current password, New password, Confirm new password, and Change password.](./your-account-password.png)

You stay signed in on the device you change it from, and every other device is signed out, of the console and of the site alike, since both use the one account and its one password. A mail to your address says that the password was changed, and a link to reset the password that was mailed to you before stops working.

If you no longer know your current password, sign out and use **Forgot your password?** on the sign-in screen, which mails you a link to set a new one. While a Tenant admin has [password sign-in to the console turned off](../7-sign-in.md#turning-password-sign-in-off), that link is not there: reset the password from the sign-in page of the tenant's site, which uses the same one.

An account whose invitation was accepted with Google or Microsoft has no password. **Change the email address** and **Change password** then show **Set a password**, which has a link mailed to you to set one, in place of their forms, since both ask for the current password.

## Linked accounts

**Linked accounts** lists the Google and Microsoft accounts linked to you, and says which of them sign in to the console. You can link one of each. The card is there only where the tenant [offers them](../7-sign-in.md#signing-in-to-the-console) on the console's sign-in screen, or once you have linked one for the console.

![The Linked accounts card: a Google account with its address and the date it was linked, and Microsoft, not linked, with Link.](./your-account-linked-accounts.png)

1. Choose **Link** beside Google or Microsoft, and sign in there with the account you want to use. Its address need not be the one of your console account.
2. Back in **Account settings**, confirm it's you: enter your **Password** and choose **Link**, or choose **Continue with Google** or **Continue with Microsoft** to sign in to an account you have already linked for the console. If you use multi-factor authentication, the password also needs a code from your authenticator app, a recovery code, or a passkey.

The account then signs you in to the console, and to the tenant's site as well. If you use multi-factor authentication, the console asks for it after Google or Microsoft as it does after your password, unless a Tenant admin has [left it to them](../7-sign-in.md#leaving-multi-factor-authentication-to-google-and-microsoft).

An account you linked on the site reads "Linked on the site only. Link it here to sign in to this console with it." until you link it here in the same way. An account that already signs in to another account of the tenant cannot be linked to yours.

To unlink an account, choose **Unlink** beside it under **Settings** › **Security** on the tenant's site. It then signs you in to neither the site nor the console. While password sign-in to the console is off, keep at least one account linked for the console, since you cannot sign in to it without one.

## Multi-factor authentication

Multi-factor authentication asks for a second proof after your password, or after Google or Microsoft, so a stolen password is not enough to sign in. The proof is either a code from an authenticator app on your phone or a passkey. Any authenticator app that reads a QR code works, including the one built into many password managers. A passkey is unlocked with your device's screen lock, a password manager, or a security key, and asks for nothing to be typed.

The **Multi-factor authentication** card has a part for each: **Authenticator app** and **Passkeys**. You can use either, or both, and the line at the top of the card says which of them is on. Multi-factor authentication is on as long as you have at least one of them.

The operator can require it of every Tenant admin on the install. A Tenant admin who has not set it up is then asked to, right after their password or after Google or Microsoft, before they can use the console, and **Multi-factor authentication** says "This tenant requires multi-factor authentication for administrators." They can answer with either an authenticator app or a passkey, as [Signing in with a passkey](#signing-in-with-a-passkey) describes. Editors and Auditors are never required to, but can turn it on for themselves.

![The Multi-factor authentication card while it is off: Set up under Authenticator app, and Add a passkey under Passkeys.](./your-account-multi-factor.png)

### Confirming a change

Once you have an authenticator app or a passkey, setting up another or removing one asks for one you already have, so a browser left signed in is not enough to change what your sign-in asks for. The form shows a **Verification code** field, or **Recovery code** if passkeys are all you have:

- Enter a code from your authenticator app, or one of your recovery codes. A recovery code used here is spent.
- If you have a passkey, leave the field empty instead, and unlock one of your passkeys when the browser asks.

A code or a passkey the console refuses changes nothing and counts toward the same lock as a wrong code at sign-in. Your first second factor asks for none of this, since there is nothing yet to confirm it with.

### Setting up an authenticator app

1. Under **Authenticator app**, choose **Set up**. If you already have a passkey, confirm it first, as [Confirming a change](#confirming-a-change) describes.
2. Scan the QR code with your authenticator app. If you cannot scan it, enter the **Setup key** shown beside it by hand.
3. Enter the six-digit code the app shows under **Verification code**, and choose **Turn on multi-factor authentication**.
4. If the app is your first second factor, the console shows ten **Recovery codes**. Store them somewhere other than your phone, such as a password manager or on paper. They are shown only this once.

![Setting up multi-factor authentication: the QR code to scan and the Setup key beside it, both covered over in this picture, the Verification code field, and Turn on multi-factor authentication.](./your-account-multi-factor-setup.png)

![Multi-factor authentication just turned on: the ten recovery codes, covered over in this picture, the Regenerate recovery codes and Turn off multi-factor authentication forms below them, and the Passkeys part with Add a passkey.](./your-account-recovery-codes.png)

From then on, the console asks for a code from the app each time you sign in. You have five minutes to enter it after your password, or after Google or Microsoft. After five wrong codes, the account is locked for fifteen minutes.

### Adding a passkey

1. Under **Passkeys**, choose **Add a passkey**. If you already have a second factor, confirm it first, as [Confirming a change](#confirming-a-change) describes: with a passkey, the browser asks you to unlock it before it asks to create the new one.
2. The browser asks to create a passkey for the console. Confirm it with your device's screen lock, a password manager, or a security key.
3. If the passkey is your first second factor, the console shows ten **Recovery codes**, as it does for an authenticator app. Store them the same way: they are shown only this once.
4. Under **Name the passkey**, enter a **Name** that tells you where the passkey is kept, such as the device or the password manager, and choose **Save**. **Skip** leaves it unnamed.

Each passkey is listed with its name, when it was added, and when it last signed you in. **Rename** changes the name. You can add several, for example one on your phone and one on a security key, and any of them answers a sign-in. A passkey kept in a password manager that syncs reaches your other devices by itself, so it needs adding only once.

The browser refuses to create a second passkey on an authenticator that already holds one for your account, and the console says so.

### Removing a passkey

Choose **Remove** beside the passkey, confirm it with a second factor you have, as [Confirming a change](#confirming-a-change) describes, and choose **Remove**. The passkey you are removing is proof enough. It no longer signs you in to the console. It stays on your device or in your password manager until you delete it there as well.

If it was your last passkey and you have no authenticator app, multi-factor authentication is off, and your recovery codes go with it. When the operator requires multi-factor authentication of Tenant admins, the console refuses to remove a Tenant admin's last second factor: add another passkey or set up an authenticator app first.

### Signing in with a passkey

**Sign in with a passkey**, below the form on the console's sign-in screen, signs you in with a passkey alone. Choose it and unlock the passkey when the browser asks: you type no email address, password, or code. Browsers that support it also offer your passkey among the suggestions of the **Email address** field. A passkey proves two things at once, that you hold it and that you can unlock it, so the console asks for nothing more, even of a Tenant admin the operator requires multi-factor authentication of. The button is not there in a browser that cannot use a passkey, or while a Tenant admin has [password sign-in turned off](../7-sign-in.md#turning-password-sign-in-off).

A passkey signs you in by itself once you have signed in with your password and that passkey together. One you set up right after your password already has. One you added from **Account settings** has not, and the sign-in screen tells you so when you try it: sign in with your email address and password, and choose **Use a passkey** on the next screen. From then on, the passkey is enough. Using it after Google or Microsoft does not do this, since you give no password there. Changing or resetting your password asks for this once more of each passkey.

Once you have added a passkey, from **Account settings** or at sign-in, it answers the screen after your password, or after Google or Microsoft. When the operator requires multi-factor authentication of Tenant admins and yours is not set up yet, that screen offers **Set up an authenticator app** and **Set up a passkey**. **Set up a passkey** has the browser create a passkey for the console, which you confirm with your device's screen lock, a password manager, or a security key. The console then shows ten **Recovery codes**, as it does for an authenticator app, and goes on to the console once you have stored them.

From then on, that screen offers **Use a passkey** first. Choose it and unlock the passkey when the browser asks: you are signed in, with no code typed. **Enter a code instead** brings up the field for a code from your authenticator app or a recovery code, and **Use a passkey instead** goes back. If a passkey is the only second factor you have, the link reads **Enter a recovery code instead**.

A passkey answers within the same five minutes as a code, and a passkey the console refuses counts toward the same lock as a wrong code. The browser saying it cannot use a passkey, a prompt you closed or that timed out, and a passkey the console does not recognize each leave a message on the screen, and the code field is still one click away.

A passkey belongs to the console's own host, wherever the console is served, and never to the tenant's domain, even when the console is under it as `admin.<domain>` is. If the operator moves the console to another host, by giving it a new admin domain or by changing the domain of a tenant whose console is on `admin.<domain>`, the console stops offering the passkeys created before. A new domain for a tenant whose console has an admin domain of its own leaves the console where it is, and its passkeys working. If you also have an authenticator app, sign in with it or a recovery code. If a passkey was your only second factor, the console signs you in on your password alone, or, if you are a Tenant admin the operator requires multi-factor authentication of, asks you to set it up again.

### Recovery codes

A recovery code stands in for the app or the passkey once, when you do not have your phone or the device that holds the passkey. Enter it where the console asks for the app's code, or under **Enter a recovery code instead** when you sign in with a passkey. The console then tells you how many codes you have left. The ten codes are shared by the app and every passkey on the account.

**Regenerate recovery codes** issues ten new codes and makes every earlier one useless, used or not. It never accepts a recovery code. Once the app is set up, it is under **Authenticator app** and asks for a code from the app. If passkeys are your only second factor, it is under **Passkeys** instead: choose **Regenerate with a passkey** and unlock one of your passkeys when the browser asks. A passkey the console refuses issues no codes, leaves the ones you hold as they were, and counts toward the same lock as a wrong code. Do it once you have your phone or your passkey back after using a recovery code, or whenever you think the codes may have been seen.

### Turning it off

**Turn off multi-factor authentication**, under **Authenticator app**, removes the authenticator app. It asks for a code from the app or a recovery code. Your passkeys stay, and if you have any, multi-factor authentication stays on with them; to turn it off completely, remove each passkey as well. If the operator requires multi-factor authentication of Tenant admins, a Tenant admin cannot turn it off while the authenticator app is their only second factor: add a passkey first. The site does not turn it off for a Tenant admin at all, since it cannot see the console's passkeys.

### A new device, or a lost one

Before you replace the phone with your authenticator app, sign in with a code from the old one, turn multi-factor authentication off, and turn it on again with the new phone. Some authenticator apps can also move their codes to a new phone themselves.

Before you replace a device that holds a passkey, add a passkey on the new device and remove the old one from the list. A passkey in a password manager that syncs moves with the password manager, and needs nothing done.

If you have lost a device, sign in with what you have left: another passkey, the authenticator app, or a recovery code. Then remove the lost device's passkey, or turn off the authenticator app it held, so that it no longer counts as yours, and add the new device. Each of those asks for a factor you still have; a recovery code does if it is all you have left. Do it as soon as you can: someone who finds the device needs your password to use the authenticator app, but a passkey that signs you in by itself lets in anyone who can get past the device's screen lock.

If you have lost every second factor and every recovery code, you cannot sign in to the console any more, and your password alone cannot remove multi-factor authentication from your account. Ask another Tenant admin of the tenant: they can remove it from your page under **Readers**, as [Lost multi-factor authentication](../2-readers/1-accounts.md#lost-multi-factor-authentication) describes. If there is none, ask the operator of the install, who can remove it as [A tenant's staff](../../3-operations/3-tenant-staff.md#lost-multi-factor-authentication) describes. Either way, you then sign in with your password and set it up again.

Setting it up, registering, renaming, and removing a passkey, turning it off, regenerating recovery codes, and each sign-in with a code, a passkey, or a recovery code are recorded in the tenant's [audit log](./8-audit-log.md).

## Confirming it's you

The console keeps you signed in for a day, so the changes a session someone else got hold of could do the most harm with ask you to prove it is still you, even while you are signed in:

- Inviting a member, and changing a member's role.
- Issuing an API key.
- Adding or editing a webhook endpoint, and rotating its secret.
- Saving a payment provider, the in-app purchase settings, the email settings, the push notification credentials, or the sign-in settings.
- Refunding a purchase.
- Deleting a reader's account, and removing a reader's multi-factor authentication.

The first of them you make shows **Confirm it's you**. Answer it in one of these ways:

- Enter your **Password** and choose **Continue**.
- If you have an authenticator app, leave the password empty, enter a code from the app under **Or a code from your authenticator app**, and choose **Continue**. A recovery code works there too, and is spent.
- If you have a passkey, choose **Use a passkey** and unlock one when the browser asks.
- If you have an account [linked for the console](#linked-accounts), choose **Continue with Google** or **Continue with Microsoft** and sign in to it in the window that opens.

![Confirm it's you, opened by Create API key: the Password field above Cancel and Continue.](./your-account-confirm-its-you.png)

The change then goes ahead as you submitted it. **Cancel** leaves it unmade. For the next fifteen minutes the console does not ask again, until you sign out. A wrong password counts toward the same limit as the one **Change the email address** and **Change password** ask for, and a wrong code or passkey toward the same lock as a wrong code at sign-in. Each time you confirm it's you, and each refusal, is recorded in the tenant's [audit log](./8-audit-log.md).

## Notifications

The bell at the top of the console counts the notifications addressed to you that you have not read, and opens a list of the five newest. Choosing one opens what it is about: the episode, the comments waiting for approval or reported, or the announcements. **View all** opens **Notifications**, which lists every one of them, newest first, each as **Unread** or **Read** with its **Date and time**. **Mark as read** on a row marks that one, and **Mark all as read** marks every one of them.

| Notification | Who gets it, and when |
| --- | --- |
| **An episode was published** | Every member of staff, when a scheduled episode goes out at its scheduled time |
| **An episode could not be published** | Every member of staff, when an episode did not go out at its scheduled time. Open the episode and publish it again |
| **An episode was returned for changes** | The member of staff who submitted the episode for review, when a Tenant admin returns it. It is mailed to them as well |
| **Comments are waiting for approval** | Every member of staff, when readers' comments on an episode wait in the [approval queue](../2-readers/2-comments.md#working-the-approval-queue). Further comments on the same episode within the hour add no notification of their own |
| **Comments were reported** | Every member of staff, when readers [report comments](../2-readers/2-comments.md#reported-comments) on an episode, again once per episode within the hour |
| **An announcement was posted** | Your account, like a reader's, when an [announcement](./4-announcements.md) it is addressed to is delivered |
