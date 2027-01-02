---
title: Tenant console
description: The console a publisher's staff run their site from, who may use which part of it, and how to sign in.
published: 2026-10-06
updated: 2027-01-02
---

Every tenant has a console of its own, where the publisher's staff manage the works on its site, its readers, and the site's settings. These pages are for those staff. They assume the tenant already exists and that you have been given access to it, as [A tenant's staff](../3-operations/3-tenant-staff.md) describes from the operator's side.

Every screen of the console, the sign-in screens included, has a button with a question mark in a circle at the right end of its title's row. It opens the part of these pages that covers that screen in a new tab, in the language the console is shown in and for the release the install runs, so the screen stays as you left it.

## Signing in

The console is served on the tenant's console host, which is `admin.` followed by the domain of its public site unless the operator gave it another one: for a site on `comics.example.com`, the console is on `admin.comics.example.com`. Sign in there with the email address and password of your account. **Forgot your password?** on the same screen mails a link to set a new one.

![The console's sign-in screen: the Email address and Password fields, the Sign in button, and, below it, Sign in with a passkey and the Forgot your password? link.](./index-sign-in.png)

**Sign in with a passkey** signs you in without the password, once you have a passkey for the console and have used it together with your password. [Your account](./3-setup/9-your-account.md#signing-in-with-a-passkey) explains how to add one.

If your account has multi-factor authentication turned on, the console then asks for the code from your authenticator app. The operator can require it of every Tenant admin on the install, and a Tenant admin who has not registered an authenticator app yet is then asked to register one before going further. [Your account](./3-setup/9-your-account.md) covers turning it on and what to do when you lose your phone.

![The console asking for the code from an authenticator app after the password: the Verification code field, the Verify button, and Back to sign-in.](./index-multi-factor-code.png)

Where the tenant [offers them](./7-sign-in.md#signing-in-to-the-console), **Continue with Google** and **Continue with Microsoft** below the form sign you in with an account that is linked to yours. The console then asks for your second factor as it does after a password, unless a Tenant admin has [left it to Google and Microsoft](./7-sign-in.md#leaving-multi-factor-authentication-to-google-and-microsoft). An account linked only on the tenant's site does not sign in here: sign in with your password first and link it from your [account settings](./3-setup/9-your-account.md#linked-accounts).

![The console's sign-in screen on a tenant that offers both: Continue with Google, Continue with Microsoft, and Sign in with a passkey below the Sign in button.](./index-sign-in-providers.png)

Where a Tenant admin has [turned password sign-in off](./7-sign-in.md#turning-password-sign-in-off), the screen shows those buttons alone. If you have linked no account, ask a Tenant admin to invite you again, and accept the invitation with a Google or Microsoft account.

Your console account is also an account on the tenant's site: you can read and buy there with the same address and password, and the console is simply what your role adds to it.

## Roles

Every member of the staff holds one of three roles, and the console shows each of them only the parts they may use:

| Role | What it may do |
| --- | --- |
| **Tenant admin** | Everything in the console: the staff, every setting of the tenant, its integrations with mail, payments, push notifications, sign-in, the Google tag, and its own systems through API keys and webhooks, readers' accounts, purchases, their refunds, and their reconciliation with the providers, subscription plans, coins, royalties, and the audit log |
| **Editor** | Write the catalog and the site's pages, announcements, and campaign banners, and moderate comments |
| **Auditor** | See what an Editor works on, and the tenant's settings, without changing any of it |

![A Tenant admin's sidebar: Dashboard, then the Catalog, Site, Readers, Analytics, Reports, Payments, Integrations, and Administration groups with every screen in each.](./index-sidebar.png)

A Tenant admin gives the other staff their roles under **Members**. [A tenant's staff](../3-operations/3-tenant-staff.md#the-three-roles) describes the roles in full.

## In this section

- [Publishing works](./1-catalog/index.md): taking an empty catalog to a first episode readers can open, and the series, episodes, labels, Authors, Author roles, and genres it is made of.
- [Readers, comments, and contact messages](./2-readers/index.md): suspending and deleting readers' accounts, working the comment approval and report queues, answering contact messages, and opening a paid episode to a reader with an access ticket.
- [Setting up the tenant](./3-setup/index.md): taking a new tenant to a site with the publisher's look, legal pages, and staff, through its settings, branding, pages, announcements, campaign banners, members, mail server, audit log, and your own account.
- [Selling episodes](./4-selling-episodes.md): pricing an episode, taking payment through Stripe, PAY.JP, PayPay, or Paidy, where episodes are sold, in-app purchase, refunds, and testing a setup before going live.
- [Subscription plans](./5-subscription-plans.md): selling readers a plan billed every period through Stripe that opens the whole catalog, some labels, or some series, the Price and the webhook events it needs in Stripe, and what a subscriber does on the site.
- [Reports and royalties](./6-reports-and-royalties.md): what the Dashboard and the Analytics screens count, how each Author's royalties are worked out, closing a month into a statement, and exporting it as CSV.
- [Sign-in with Apple, Google, and Microsoft](./7-sign-in.md): letting readers sign in to the site and the app with an Apple, Google, or Microsoft account, letting staff sign in to the console with Google or Microsoft, and what to create in each provider's console for it.
- [Google tag](./8-google-tag.md): measuring the site with Google Analytics or Google Tag Manager, the three places the tag can be loaded from, and what to set up in Google Tag Manager for the gateway.
- [Coins](./9-coins.md): naming the coins readers buy in advance, the disclosures they carry, the packs they are sold in, and turning them on, stopping sales, and turning them off.
- [API keys and webhooks](./10-api-keys-and-webhooks.md): giving the tenant's own systems a read-only key for the admin API, sending them signed events for sales, refunds, sign-ups, and subscriptions, verifying the signature, and resending a delivery that was given up.

Start from [Getting started](../1-getting-started.md) if you have not read what Publira is.
