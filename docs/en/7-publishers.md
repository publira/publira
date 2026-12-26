---
title: For publishers
description: Decide whether to run a comics site on Publira with an outside operator, from who does what and what each stage takes to what to agree on before launch.
published: 2026-12-25
updated: 2026-12-26
---

This page is for a publisher that wants a comics site under its own brand and has nobody in-house to run servers. It helps you decide what to take on yourself, what to hire someone for, and what to settle with them before readers arrive. It assumes no technical background, and links to the pages where each step is carried out.

It follows one example throughout. Example Comics is a small publisher with three editors and a dozen series. It wants its site on `comics.example.com`, and it hires an outside company, its operator, to run Publira. It opens with free episodes on the web, sells episodes later, and publishes its own iOS and Android apps last.

## Who does what

Publira is open-source software, not a hosting service. The project publishes the software, its releases, and this documentation, under a license that comes with no warranty. Hosting, support, and moving your data are services you agree on with whoever runs Publira for you.

| Who | What they answer for |
| --- | --- |
| Example Comics, the publisher | Which works are published, when, and at what price. The rights to them and what their Authors are paid. The terms of service, the privacy policy, and the answers readers get. The domain and every account opened in the publisher's name |
| The operator | The servers and services Publira runs on, which together are called an install. Security, monitoring, backups, and upgrades. Adding the publisher to the install and connecting its domain |
| The Publira project | The software, its release notes, and the documentation |

The operator can be a company, a freelancer, or your own staff. Whoever it is can reach everything the install stores, your readers' personal data and your saved credentials included, so choose them, and write the contract, with that in mind.

## An install of your own or a shared one

One install can serve several publishers, and calls each of them a tenant. An operator may run an install for Example Comics alone, or add it as one more tenant beside other publishers. Your readers see your site on your domain either way.

|  | An install of your own | One tenant on a shared install |
| --- | --- | --- |
| Hosting costs | All yours | Shared the way the operator decides |
| Upgrades and maintenance | At times you agree with the operator | At the same time for every publisher |
| Settings for the whole install, such as security rules and limits | Set for you | Set by the operator for everyone |
| Backups | Hold your data alone | Hold every publisher's data together |
| Changing operators | The whole install can be handed over | Your part has to be separated from the rest first |

What you control yourself is the same in both. From the [tenant console](./4-console/index.md), the administration site for your staff, you decide:

- the catalog: series, episodes, credits, prices, and publication times;
- the site's look, languages, and pages, the terms of service and the privacy policy included;
- who on your staff has access, and what each of them may do;
- how readers pay and sign in, and which address your mail comes from;
- readers' accounts, comments, and contact messages, and your sales reports and royalties.

The operator decides the rest: the host names the site and the console answer on, when the install is upgraded, where images are stored, and the [platform policies](./3-operations/9-platform-policies.md) every tenant follows. The operator can also [suspend or delete a tenant](./3-operations/2-tenants.md#suspending-a-tenant).

## Stage 1: open on the web

Example Comics starts with a site where every episode is free. It needs no payment provider and no app store account.

### What you need

| What | Who provides it |
| --- | --- |
| A domain for the site, such as `comics.example.com`, and a host name for the console, which is `admin.comics.example.com` unless you choose another | The publisher registers the domain in its own name. The operator says which DNS records to set and arranges the certificates |
| An install, with its servers, database, and image storage | The operator |
| A mail server for confirmation and password reset mail | The operator, for the whole install |
| At least one person who administers the console, and an email address for them | The publisher. The operator sends the first invitation |
| Page images for each episode, and the title, label, and Authors of each series | The publisher, with the right to distribute the works online |
| Terms of service and a privacy policy | The publisher, with its legal adviser |
| Someone to answer readers' messages | The publisher |

Choose the domain with care, because readers' links and the apps depend on it. [Moving to another one](./3-operations/2-tenants.md#moving-a-tenant-to-another-host-name) later is possible, but readers have to sign in again and the apps have to be built again.

### What you can add

- A logo, a browser icon, and brand colors. Without them, the site shows your name in text and Publira's default colors.
- A [cover image](./4-console/1-catalog/1-series.md#the-cover-image) for each series.
- A mail server of your own, so that mail to readers [comes from your domain](./4-console/3-setup/7-email.md).
- [Sign-in with an Apple, Google, or Microsoft account](./4-console/7-sign-in.md), which needs a developer account with each provider you offer.
- Translations of your pages, for a site in more than one language.

### What you keep paying for

- The domain.
- Hosting: servers, the database, image storage, and traffic, which grow with the catalog and the number of readers.
- Mail delivery.
- The operator's work: monitoring, backups, upgrades, and answering when something breaks.
- Your own staff's time: preparing episodes, moderating comments, and answering readers.

[Setting up the tenant](./4-console/3-setup/index.md) and [Publishing works](./4-console/1-catalog/index.md) take your staff from an empty console to a first episode.

## Stage 2: sell episodes

When Example Comics starts charging, readers pay through a payment provider, and the provider pays Example Comics. The money does not pass through Publira or the operator.

### What is added

| What | Who provides it |
| --- | --- |
| An account with at least one of the [payment providers Publira supports](./4-console/4-selling-episodes.md#choosing-a-payment-provider) | The publisher, in its own name. The provider may review the business first, so apply early |
| The provider's keys, entered in the console, and its notifications to the site | The publisher's administrator. The operator makes sure the notifications reach the install |
| The currency, the prices, and how long a purchase stays readable | The publisher. The currency cannot be changed after the first sale |
| A refund policy, tax settings, and the notices the law asks of a seller | The publisher, with its legal and tax advisers |
| Each Author's share of the sales | The publisher. Publira [works out what is owed](./4-console/6-reports-and-royalties.md) each month, and the publisher pays it |

Two ways of selling are optional and ask for more. [Subscription plans](./4-console/5-subscription-plans.md) are sold on the site through Stripe alone. [Coins](./4-console/9-coins.md) that readers buy in advance have to be allowed by the operator, and laws on prepaid payment may apply to the publisher that issues them.

### What you keep paying for

- The payment provider's fees, and the cost of refunds and disputed payments.
- Royalties, taxes, and the accounting for both.
- More careful operation. A purchase made after the last backup is missing from an install restored from it, although the reader has paid, so agree on more frequent backups before the first sale.

[Selling episodes](./4-console/4-selling-episodes.md) covers the setup and the test purchase to make before you open sales.

## Stage 3: publish your own apps

Each publisher publishes its own app, under its own name. Someone has to build it from Publira's source code, submit it to the stores, and repeat that for later versions. Settle who that is: the operator, another company, or your own staff.

### What is added

| What | Who provides it |
| --- | --- |
| An Apple Developer Program membership and a Google Play Console developer account | The publisher, in its own name. Both are paid and take time to approve |
| A Firebase project, which push notifications go through | The publisher, or whoever builds the app |
| The app's name, and the identifiers the stores know it by, which can never be changed once the app is uploaded | The publisher decides, with whoever builds the app |
| A Mac with Xcode for the iOS app, and the key that signs the Android app's uploads | Whoever builds the app |
| Store descriptions and screenshots, a privacy policy page, answers about the data the app collects, and a reader account for the stores' reviewers | The publisher, with whoever builds the app |

You also choose [how the app sells episodes](./4-console/4-selling-episodes.md#selling-in-the-app): through the site's checkout, through the stores' own payment, or not at all. Selling through the stores needs a sales agreement and bank details with Apple, a payments profile with Google, and a product in each store for every price. Read each store's current rules before you decide, since its review decides whether the app follows them.

### What you keep paying for

- The store accounts, and the stores' commission on what the app sells through them.
- Building, testing, and submitting each new version. Someone has to keep the app in step with the install as it is upgraded.

[Mobile app](./5-mobile-app/index.md) covers the whole path to the stores.

## What to ask an operator before you sign

Ask for the answers in writing. Publira settles none of these for you.

### Service and support

- Is this an install of our own, or a shared one? Who else can reach our data?
- What does the fee cover, and what makes it rise: readers, images, traffic, or hours of work?
- Who watches the site, during which hours, and how soon do you answer when it is down?
- When something goes wrong at the payment provider or in an app store, who looks into it?

### Backups and upgrades

- How often are the database, the images, and the encryption keys [backed up](./2-deployments/9-backup-and-restore.md#what-to-back-up), and where is each kept?
- When did you last restore a backup and check that it works? How much could we lose, and how long would we be offline?
- How soon do you install a [new release](./2-deployments/10-releases.md), and a security fix in particular? Who tells us in advance, and who rebuilds the apps when they need it?

### Accounts and readers' data

- Which accounts are in our name? The domain, the payment provider, the stores, and Firebase should be.
- Who holds each password and key, and how are they passed on and replaced?
- How do you protect our readers' personal data, who tells us about a leak, and what do you delete when the contract ends?

### Leaving

- What do you hand over, in what form, how soon, and for what fee?
- On a shared install, will you separate our catalog, our readers' accounts, and their purchases from the other publishers' data? Who puts them into the new install, and who checks the result?
- How long do you keep the old site running while we move?

## What moving to another operator takes

Example Comics can copy some of its data from the console at any time. The rest needs the operator.

| What | Who can take it out |
| --- | --- |
| Purchases, sales reports, royalty statements, and the audit log, as CSV files | The publisher, from the console |
| The original artwork and texts | The publisher, from its own files. The console has no download for uploaded pages, so keep the originals |
| Catalog and purchase data, for another system to read | The publisher creates [an API key](./4-console/10-api-keys-and-webhooks.md#api-keys). The operator opens the network path it is used on |
| A reader's copy of their own data | [The reader alone](./4-console/2-readers/1-accounts.md#a-readers-download-of-their-data), from their account |
| The whole install: the database, the images, and the encryption keys | The operator |
| One tenant's readers, purchases, and settings from a shared install | The operator, as work of its own |

With an install of your own, the new operator can [restore the backup](./2-deployments/9-backup-and-restore.md#restore-into-an-empty-install) elsewhere, and readers keep their accounts and purchases.

Moving one tenant is a different job. A backup of a shared install holds every publisher's data, so it cannot simply be handed to you, and Publira has no command that takes one tenant out of an install and puts it into another. The old and the new operator have to agree on how to extract the data, carry it over, and check it. Without that work, you start again as a new tenant: your staff register the catalog again, and readers sign up again without their past purchases.

Keep the same domain in either case. Links, readers' passkeys, and the installed apps all belong to it.

## Handover checklist

Go through this list when an operator hands the work to you or to another operator. Keep it up to date from the first launch, so that it is ready when you need it.

### Accounts and domain

- The publisher can sign in to the domain registrar, the DNS service, the payment provider, both stores, Firebase, and every sign-in provider without the old operator.
- A Tenant admin on the publisher's own staff can sign in to the console.
- The new operator knows every host name in use, and the date the DNS records change is set.

### Passwords and keys

- The encryption keys of an install of your own have been handed over safely, apart from the database backup.
- The app's settings file, the Android upload key with its passwords, and the push notification keys have been handed over.
- After the move, the new operator [replaces the install's own secrets](./3-operations/12-security/1-rotating-secrets.md).
- After the move, the publisher replaces the payment, mail, sign-in, and store keys saved in the console, and any API keys.
- The old operator's people no longer have access to the console or to any account.

### Content and readers

- The publisher holds the original artwork, and has downloaded its purchases, reports, and royalty statements.
- Both sides have agreed on what happens to readers' accounts, purchases, coins, and subscriptions, and on what readers are told.
- After the move, a few series, a reader's sign-in, a past purchase, and a new purchase and its refund have been checked.

### Backups and closing down

- The new operator has restored a backup and [checked it](./2-deployments/9-backup-and-restore.md#verify-a-restore), and takes backups of its own.
- The new operator knows which release the install runs, and who upgrades it from now on.
- The old site stays until the new one has been checked. Then the old operator deletes the data, its backups included, and confirms it in writing.
