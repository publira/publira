---
title: Multi-factor authentication
description: Require multi-factor authentication of tenant staff and of Platform Console operators, know how readers turn it on for themselves, and recover an account that lost its second factor.
published: 2026-10-21
updated: 2027-01-02
redirect_from:
  - /operations/security/two-step-verification
---

This page is for the operator: how tenant staff, readers, and Platform Console operators protect their accounts with a second factor, how to require it of staff and operators, and what to do when one is lost.

## Tenant staff

Every member of a tenant's staff can protect their console account with an authenticator app and ten recovery codes, from **Account settings** in the console, as [Your account](../../4-console/3-setup/9-your-account.md) describes for them.

Staff can also answer multi-factor authentication with a passkey or a security key, as [Signing in with a passkey](../../4-console/3-setup/9-your-account.md#signing-in-with-a-passkey) describes. A passkey satisfies the requirement below just as an authenticator app does: a Tenant admin asked to set up multi-factor authentication as they sign in can register a passkey instead. An account's passkeys and its authenticator share the same ten recovery codes, and a refused passkey counts toward the same lock as a wrong code.

Once a member of staff has signed in with their password and a passkey together, that passkey also signs them in by itself, from **Sign in with a passkey** on the console's sign-in screen. This meets the requirement below with no further step, since a passkey proves both that they hold it and that they can unlock it. Changing or resetting the password makes each passkey a second factor only, until it is used with the new password. While a tenant has [password sign-in turned off](../../4-console/7-sign-in.md#turning-password-sign-in-off), no passkey signs in by itself.

A passkey is bound to the console's host, wherever that host is served, and never to the tenant's domain, even when the console is under it as `admin.<domain>` is. [Moving the console to another host](../2-tenants.md#moving-a-tenant-to-another-host-name) — giving it a new admin domain, or changing the domain of a tenant whose console is on `admin.<domain>` — therefore leaves every passkey its staff registered unusable. Staff with an authenticator app or a recovery code sign in with that. One whose only second factor was a passkey is asked to set multi-factor authentication up again if the requirement covers their role, and signs in on their password alone if it does not. Moving the console back makes the old passkeys usable again.

You can require it of every Tenant admin on the install: tick **Require multi-factor authentication for tenant administrators** on **Security**, under **Policies** in the Platform Console, and choose **Save security policy**, or run:

```bash
publiractl policy set --mfa-required-for-tenant-admin
```

![The end of the Security policy page: Require multi-factor authentication for tenant administrators, Disposable email domain list URL, and Save security policy.](./multi-factor-authentication-mfa-required.png)

`--mfa-required-for-tenant-admin=false` stops requiring it. The requirement is checked when a Tenant admin signs in, so it applies from each one's next sign-in rather than to sessions already open; what it does, and whom it covers, is in [Platform defaults and policies](../9-platform-policies.md#multi-factor-authentication-for-tenant-administrators). It covers signing in to the tenant console with a password and with [Google or Microsoft](../../4-console/7-sign-in.md#signing-in-to-the-console). A tenant can [leave multi-factor authentication to Google and Microsoft](../../4-console/7-sign-in.md#leaving-multi-factor-authentication-to-google-and-microsoft) for its console's own clients, and a sign-in through them then asks for no code, whether or not you require it: have such a tenant require a second factor of those accounts at the provider.

A member of staff who has lost every second factor — the authenticator and their passkeys — and every recovery code cannot sign in again until it is removed from their account. Another Tenant admin of the tenant can remove it from the console, as [Lost multi-factor authentication](../../4-console/2-readers/1-accounts.md#lost-multi-factor-authentication) describes, and so can you, with `publiractl tenant member reset-mfa`, as [A tenant's staff](../3-tenant-staff.md#lost-multi-factor-authentication) describes, which is the way back for a tenant's only Tenant admin.

Each authenticator's secret is sealed with the encryption keys, which is why [removing an old key](./1-rotating-secrets.md#4-remove-the-old-key-only-when-nothing-uses-it) can lock staff out. Passkeys are not: the install keeps only each passkey's public key, which proves nothing to anyone who reads it, so rotating or removing a key leaves them working.

## Readers

Readers can protect their account on the site the same way, with an authenticator app and ten recovery codes, from **Multi-factor authentication** under **Security** in the site's **Account settings**, as [A reader's multi-factor authentication](../../4-console/2-readers/1-accounts.md#a-readers-multi-factor-authentication) describes. Once it is on, signing in on the site with a password, or with Apple, Google, or Microsoft, asks for the code too. Signing in with a passkey does not, since the passkey is already a second factor.

![Multi-factor authentication under Security on the site just after it was turned on: the message that it is now on, the ten recovery codes, covered over, with a button to copy them, the date it was turned on, covered over, how many recovery codes are left, Regenerate recovery codes with its Verification code field, and Turn off with the Current password and Verification code fields.](./multi-factor-authentication-reader-settings.png)

The tenant's app offers the same from **Multi-factor authentication** on its **Account** screen, and signing in to the app asks for the code in the same way.

A reader who has lost their authenticator and every recovery code asks the tenant: a Tenant admin removes it from the reader's page in the console, as [Lost multi-factor authentication](../../4-console/2-readers/1-accounts.md#lost-multi-factor-authentication) describes.

It is never required of readers, and no setting on this page changes that: the requirements it describes cover Tenant admins and operators alone. An account has one second factor wherever it signs in, so a member of the staff who set one up in the console is asked for it on the site too, and a reader who becomes staff is asked in the console for the one they set up on the site.

A reader's authenticator secret is sealed with the encryption keys, as the staff's is, so [removing an old key](./1-rotating-secrets.md#4-remove-the-old-key-only-when-nothing-uses-it) can lock readers out too.

## Platform operators

Every operator can protect their Platform Console account the same way, with an authenticator app, a passkey, or both, and ten recovery codes, from **Multi-factor authentication** on **Account settings**, as [An operator's own account](../1-platform-console.md#an-operators-own-account) describes.

Once an operator has signed in with their password and a passkey together, that passkey also signs them in by itself, from **Sign in with a passkey** on the sign-in screen, as [Signing in with a passkey](../1-platform-console.md#signing-in-with-a-passkey) describes. This meets the requirement below with no further step, and a refused passkey counts toward the same lock as a wrong code.

A passkey is bound to the host name operators open the Platform Console at, which `publira server` reads from `PUBLIRA_PLATFORM_APP_URL`. Without that variable, operators can add no passkey and sign in with none. Moving the Platform Console to another host name leaves every passkey its operators registered unusable: an operator with an authenticator app signs in with that, and one whose only second factor was a passkey is asked to set multi-factor authentication up again if you require it, and signs in on their password alone if you do not. Moving the console back makes the old passkeys usable again.

You can require a second factor of every operator, whatever their role: tick **Require multi-factor authentication for every Platform Console operator** on **Security**, under **Policies**, and choose **Save security policy**, or run:

```bash
publiractl policy set --mfa-required-for-platform-operator
```

`--mfa-required-for-platform-operator=false` stops requiring it. It is checked when an operator signs in, so it applies from each one's next sign-in rather than to sessions already open, yours included; what an operator who has not set one up sees is in [Platform defaults and policies](../9-platform-policies.md#multi-factor-authentication-for-platform-operators). An operator asked to set up multi-factor authentication as they sign in can register a passkey instead of an authenticator app. The requirement covers signing in with a password and with [Google or Microsoft](../1-platform-console.md#signing-in-with-google-or-microsoft). If you already require a second factor of those accounts at the provider, you can [leave multi-factor authentication to Google and Microsoft](../1-platform-console.md#leaving-multi-factor-authentication-to-google-and-microsoft), and a sign-in with either then asks for no code. Set up your own authenticator or passkey before you require it, so you are not the first to find out what the sign-in asks for.

An operator who has lost every second factor, the authenticator and their passkeys, and every recovery code cannot sign in again, and no other operator can remove it from their account in the Platform Console. You can, with `publiractl operator reset-mfa`, as [Lost multi-factor authentication](../1-platform-console.md#lost-multi-factor-authentication) describes. It needs no account, so it works when the operator who lost it is the install's only **Super admin**.

Each authenticator's secret is sealed with the encryption keys, as the tenant staff's are, so [removing an old key](./1-rotating-secrets.md#4-remove-the-old-key-only-when-nothing-uses-it) can lock operators out too. Passkeys are not sealed, and keep working when a key is rotated or removed.

Whether or not you require multi-factor authentication:

- Give each operator a long password of their own, kept in a password manager.
- Give the **Super admin** role to as few operators as you can, and **Auditor** to anyone who only needs to look.
- Suspend or deactivate an operator who no longer needs the account, as [Suspending and deactivating](../1-platform-console.md#suspending-and-deactivating) describes.
- Consider serving the Platform Console's host name only to a network your operators reach, such as through a VPN or an address allowlist at your TLS terminator. Readers and tenant staff never need it; the platform's mail provider does, for one path, once [bounce and complaint reports](../6-email.md#bounce-and-complaint-reports) are on.
