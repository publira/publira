---
title: Questions before you adopt Publira
description: Short answers on the license, who runs an install, which costs recur, and which data you can take with you when you change operators.
published: 2026-12-25
---

Each answer on this page stands on its own, so go straight to the question you have. The answers start with the conclusion and link to the page that has the steps.

## Can I use Publira commercially?

Yes. Publira is licensed under the [Apache License 2.0](https://github.com/publira/publira/blob/main/LICENSE), which lets you run it, change it, and pass it on without paying a license fee. You may sell your comics through it, and you may charge other publishers for running it for them. The license does not ask you to publish the changes you make.

If you give a copy of Publira to someone else, changed or not, the license asks you to:

- include a copy of the license;
- mark the files you changed as changed;
- keep the copyright, patent, trademark, and attribution notices in the source code.

Running Publira as a website gives nobody a copy. Handing the software to a customer does, and so does publishing an app built from it.

The software comes without a warranty, and its contributors accept no liability for damage it causes, as far as the law allows. This is a summary, not legal advice: the text of the license is what applies.

## What does the license not cover?

It covers the Publira software alone. You settle the rest separately:

- **Your comics.** You need the right to distribute each work, from its Authors or whoever else holds it. Publishing a work on Publira does not put it under the Apache License or give the project any right to it.
- **Your agreement with readers.** You write your own [terms of service and privacy policy](./4-console/3-setup/3-pages.md).
- **Services you connect.** Payment providers, app stores, hosting companies, and mail services each have their own terms and fees.
- **Other software.** The libraries Publira is built with, and the database and other software an install runs beside it, come under licenses of their own.
- **Names and logos.** The license gives you no right to use the project's trademarks beyond saying where the software comes from.

## Can a single publisher run Publira?

Yes. An install that serves one publisher is a complete one, and nothing in it needs a second. A small one fits on one host, with [the Docker Compose file](./2-deployments/3-docker-compose.md) that every release publishes, and the Platform Console, which manages many publishers from a browser, is optional.

What it does need is someone who can run a server. That person installs Publira, sets up the domain and the mail server, watches the install, takes backups, and installs new releases. [Deployments](./2-deployments/index.md) and [Operations](./3-operations/index.md) describe that work, so read them to judge whether you have someone for it.

## Who operates Publira if I hire someone or share an install?

Whoever you make the agreement with, never the Publira project. The project publishes the source code, the images and the Compose file of each release, and this documentation, and takes [reports of problems](./1-getting-started.md#who-these-pages-are-for) in public. It does not host sites, offer a support contract, or keep anyone on call.

- **You hire someone to run an install of your own.** They do the work, and you agree on when to upgrade, how often to back up, and what happens when the contract ends.
- **You join an install that serves several publishers.** You are one [tenant](./3-operations/2-tenants.md) on it. Your staff run your site from the [tenant console](./4-console/index.md). The operator sets the [policies every tenant follows](./3-operations/9-platform-policies.md), upgrades everyone at once, and can suspend or delete a tenant.

In both cases, the operator can reach everything the install stores, your readers' personal data included. Ask how soon they install security fixes as well, because [only the newest minor release receives them](./2-deployments/10-releases.md#which-releases-receive-fixes).

## Which costs recur?

Publira has no license fee, and the project takes no share of your sales. You pay for what the site runs on, for the people who run it, and for the services you sell through. Each stage adds to the one before it:

| What you run | What you keep paying for |
| --- | --- |
| A website with free episodes | The domain. Hosting for the processes, the database, and the images, and the traffic they cause, which grows with your catalog and your readers. Mail delivery. The work of monitoring, backing up, and upgrading. Your staff's time |
| Paid episodes | The payment provider's fees, and the cost of refunds and disputed payments. Royalties, taxes, and the accounting for both |
| Your own mobile app | The Apple Developer Program membership, which is renewed every year. The stores' commission on what the app sells through them. The work of building, testing, and submitting each new version |

Two costs of the app do not recur. Google charges [its registration fee](https://support.google.com/googleplay/android-developer/answer/6112435) once, and sending push notifications through Firebase Cloud Messaging is [free of charge](https://firebase.google.com/pricing). The Apple membership has to be kept up: when it expires, [the app can no longer be downloaded](https://developer.apple.com/support/renewal/).

Ask each provider for its current prices, and your operator which of these costs their fee includes. [Overview](./2-deployments/1-overview.md#the-services-it-depends-on) lists the services an install needs, [Selling episodes](./4-console/4-selling-episodes.md#choosing-a-payment-provider) compares the payment providers, and [Mobile app](./5-mobile-app/index.md#before-you-start) lists what an app takes.

## What data can a publisher download?

Your sales, your royalties, your reports, and your audit log, as CSV files. A Tenant admin downloads them from the tenant console at any time, without the operator:

| File | What it holds |
| --- | --- |
| [Purchases](./4-console/4-selling-episodes.md#downloading-the-purchases) | Each purchase and refund of a period of up to 366 days. Purchases paid with coins or granted without a payment are left out |
| [Reports](./4-console/6-reports-and-royalties.md#downloading-a-report-as-csv) | Revenue and audience figures by day or by series, revenue by episode, and the page at which readers leave an episode |
| [Royalty statements](./4-console/6-reports-and-royalties.md#exporting-a-statement-as-csv) | What each Author is owed for a month, line by line |
| [The audit log](./4-console/3-setup/8-audit-log.md#downloading-the-log) | What your staff did in the console, for a period of up to 366 days |

A system of your own can also read the catalog and the purchases with [an API key](./4-console/10-api-keys-and-webhooks.md#api-keys), once the operator gives it a network path to the install.

These files are for your accounting and analysis. They are not a backup, and Publira cannot rebuild a site from them. The console has no download for the pages you uploaded or for your readers' accounts, so keep the original artwork yourself.

## How does a reader get a copy of their own data?

They download it themselves, from their account settings on the site or the account screen in the app. The copy is a ZIP file with what the site keeps about them, such as their profile, purchases, reading history, and comments. It is ready within a minute or so and can be downloaded for seven days.

Your staff cannot request it for a reader, so send a reader who asks for their data to their account settings. The copy is for the reader to read and keep. Another Publira site cannot load it, so it does not move an account or its purchases. [A reader's download of their data](./4-console/2-readers/1-accounts.md#a-readers-download-of-their-data) lists every file in it.

## What does the operator's backup hold?

The whole install, with the data of every publisher on it. It has three parts, and a restore needs all of them:

- the database, with the catalog, the accounts, the purchases, and the settings;
- the uploaded images;
- the encryption keys, which are kept apart from the other two and without which the saved credentials cannot be read.

Only the operator can take it. Publira has no command that backs up one publisher alone, so on a shared install the backup holds everyone's data. Whatever was written after the last backup, purchases included, is not in it. [Backup and restore](./2-deployments/9-backup-and-restore.md) has the steps for taking one and for checking that it restores.

## What can I take with me when I change operators?

Everything, if the install is yours alone. The new operator [restores its backup](./2-deployments/9-backup-and-restore.md#restore-into-an-empty-install) elsewhere, and your catalog, your readers' accounts, and their purchases come with it. The old operator has to hand over the database, the images, and the encryption keys, and say which release the install runs.

On a shared install, you can take only what you can download yourself: the [CSV files](#what-data-can-a-publisher-download), what an API key reads, and your own original artwork. The backup holds other publishers' data too, so it cannot simply be handed to you, and Publira has no command that moves one tenant to another install. That leaves two ways:

- **The two operators move your data.** They have to work out how to extract it, load it, and check it, and neither is bound to do so unless your contract says so.
- **You start again as a new tenant.** Your staff register the catalog again, and readers sign up again without their past purchases.

Whichever way you go:

- Agree on the handover, its cost, and its deadline before you sign with the first operator.
- Keep the domain, the payment provider account, and the store accounts in your own name.
- Keep the same domain. [Moving to another one](./3-operations/2-tenants.md#moving-a-tenant-to-another-host-name) signs every reader out, and the app has to be built and submitted again.
- Do not have the old tenant deleted until the new site works. [Deleting it](./3-operations/2-tenants.md#deleting-a-tenant) cannot be undone, and it does not cancel the subscriptions readers hold with the payment provider or an app store.
