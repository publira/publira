---
title: Mobile app
description: Building, signing, and publishing a tenant's own iOS and Android app.
published: 2026-10-06
updated: 2026-12-24
---

Every tenant can publish the Publira reader app under its own name: its own launcher name and store listings, its own push notifications, and links to its site that open in the app. These pages are for whoever builds and publishes that app, whether the operator or the publisher's own staff, and they assume no knowledge of the Flutter code it is built from.

The app is built from the repository rather than downloaded. One checkout builds the app of any tenant: everything that makes it a particular tenant's app lives in a small file you keep outside the repository, the app manifest, and in values the build reads from its environment.

## Before you start

- **The tenant's site is in service.** The app reads everything from the tenant's public site, and the stores check the links it claims against that same host. [Deployments](../2-deployments/index.md) covers bringing an install into service.
- **An Apple Developer Program membership and a Google Play Console developer account** for the publisher the app is published under. Both are paid and take time to approve, so apply first.
- **A Firebase project** for push notifications. It is free.
- **A checkout of the release the install runs**, so the app and the API it calls are from the same release. Readers who do not update the app keep using it as the install upgrades, for as long as [Installed apps and the public API](../2-deployments/10-releases.md#installed-apps-and-the-public-api) promises.
- **A machine that builds the app.** Android builds on Linux, macOS, or Windows; iOS builds only on a Mac with Xcode. Both need the Flutter SDK at the version the repository pins, as the [prerequisites](https://github.com/publira/publira/blob/main/mobile/README.md#prerequisites) describe. The repository's Dev Container installs Flutter, and `pnpm install:android` adds the Android SDK and a JDK to it.

After cloning, run `pnpm install --frozen-lockfile` from the repository root. Run `pnpm install:mobile` to prepare the app or `pnpm run setup` to set up the full development environment.

## In this section

The first six pages follow the order the work is done in. The first release takes all of them; a later release takes only the build and the submission. The last describes what the app keeps on the device, for the staff who answer for it.

- [The app manifest](./1-app-manifest.md): naming the app, the tenant it serves, and the identifiers the stores know it by.
- [Building and signing](./2-building.md): producing a signed Android App Bundle and iOS archive from the manifest.
- [Push notifications](./3-push-notifications.md): the Firebase project, Apple's push key, and the credentials the tenant console sends with.
- [App links](./4-app-links.md): making links to the tenant's site open in the app.
- [In-app purchase and sign-in](./5-purchases-and-sign-in.md): what the app needs to sell episodes through the stores and to sign readers in with Apple, Google, and Microsoft.
- [Submitting to the stores](./6-store-submission.md): the store listings, and what App Review and Google Play's review need from the publisher.
- [Offline reading](./7-offline-reading.md): what the app saves for reading without a network, how long a paid episode stays readable, and the screenshot notice.
