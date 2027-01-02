---
title: In-app purchase and sign-in
description: What a tenant's app needs to sell episodes through the App Store and Google Play, and to sign readers in with Apple, Google, Microsoft, and passkeys.
published: 2026-10-06
updated: 2027-01-02
---

Selling episodes and signing in with Apple, Google, or Microsoft are set up once for the whole tenant, in the tenant console, and the site and the app share that setup. This page covers what is particular to the app: the parts of each store's and each provider's console that only the app needs, and how the app decides what to offer. The app's build needs nothing for either beyond the [manifest](./1-app-manifest.md) and [App links](./4-app-links.md), except the Google client named in the manifest for Google sign-in on iOS.

All of them rely on **Integrations** › **App links**: the store sections of in-app purchase sell in the apps named there, Sign in with Apple trusts the apps named there, and the site shares its passkeys with the apps named there. Fill it in first.

## Selling episodes in the app

Under **Payments** › **Payment methods**, two settings decide what the app offers on a paid episode:

- **Where episodes are sold** decides whether an episode can be bought in the app at all: **Web and app**, **Web only**, or **App only**. A series or an episode can override it.
- **How the app sells episodes**, in the **In-app purchase** section, decides how the app sells an episode it may sell. **Web checkout** opens the site's checkout in the phone's browser and brings the reader back to the episode once paid. **In-app purchase** sells with the store's own payment sheet, and the store charges the reader and keeps its commission.

A rented episode is offered both ways on **Web checkout**, as on the site: **Buy for** the price and **Rent for** the rental period at the rental price, and the episode list names both prices. **In-app purchase** sells the permanent copy alone, so the app offers no rental there. Either way, **Purchases** in the app marks a rental as one and shows the time it has left.

A purchase that no longer opens its episode says so in **Purchases** before the reader taps it: when access ended, and that reading again takes a new purchase, a ticket, or a subscription. One refunded in full from the tenant console shows **Refund requested**, with the amount, until the payment provider confirms the refund, and **Refunded**, with what the provider refunded, once it has. A refund in part leaves the purchase **Readable** and says what of it is still waiting. One revoked for another reason, such as a dispute the reader raised with their bank, shows **Canceled**.

A series' volumes and the rest of a series are sold through **Web checkout** too, as on the site. The series screen lists each volume on sale with its cover, how many episodes it holds, its price, and **Buy volume**, and above the episode list offers **Buy remaining episodes** for every episode the reader does not own yet, less the series' bundle discount. Under that button, the app says when the price includes episodes the reader's [subscription plan](../4-console/5-subscription-plans.md) already opens, and when it includes episodes in a free reading period, and that the ones the reader buys are not affected when the plan or the period ends. Both open the site's checkout in the phone's browser and bring the reader back to the series, which says the payment is being confirmed until the purchase is recorded, and then that the purchase is complete. Neither has a store product, so with **In-app purchase** the app names each volume as sold on the website and does not offer the rest of the series. **Purchases** lists a volume and the rest of a series as purchases of their own, and opens the series from either. Under the rest of a series it names the episodes the purchase covered, and each opens from there.

On a series that offers [Free if you wait](../4-console/1-catalog/1-series.md#free-if-you-wait), the series screen says how the free tickets work above the episode list, as the site's series page does, and marks the episodes a ticket cannot open with **No free ticket**. A signed-in reader also sees there whether their ticket is ready, or when the next one will be, in the phone's time zone.

A tenant with more than one payment provider **Ready** has the reader choose which one to pay through on **Web checkout**, as on the site, which [Buying and reading](../4-console/4-selling-episodes.md#buying-and-reading) describes. **Buy for**, **Rent for**, **Buy volume**, **Buy remaining episodes**, and a tip amount each open **Pay with** first, which lists those providers in the order of their cards under **Payment settings**, each by its name and what it takes: **Cards** for PAY.JP, **PayPay app or website** for PayPay, **Pay later, no card needed** for Paidy, and **Cards and more** for Stripe. **Go to the payment page** opens the checkout of the provider chosen in the phone's browser. The app remembers the choice on the phone, apart from the one the site remembers in the browser, so the reader's next purchase in the app starts on the same provider, and on the first until they have chosen one. A tenant with one provider asks nothing, and neither does **In-app purchase**, where the store takes the payment.

A signed-in reader can enter one of the tenant's promotion codes on a locked episode and above the volumes, as [Entering a code in the app](../4-console/4-selling-episodes.md#entering-a-code-in-the-app) describes. With **In-app purchase**, a code works only at a price the store has a product for.

A pack of the tenant's coins the reader bought is listed in **Purchases** too, named by the coins it granted in the tenant's word for them in the reader's language, such as `1,100 Points (including 100 bonus)`, with what they paid and whether it was refunded. It opens nothing and has no reading period, and **Export as CSV** writes it as the site's purchase history does.

Where the tenant takes tips, the screen past an episode's last page offers **Tip the Authors**, which names the Authors the episode credits and offers each of the tenant's tip amounts. With **In-app purchase**, each amount is shown at the price the phone's store charges for its product in the reader's country, and the one the reader picks is paid on the store's own payment sheet, and the app thanks them once the install has confirmed it with the store. With **Web checkout**, it opens the site's checkout in the phone's browser, and the reader is thanked when it brings them back to the episode. A guest is asked to sign in first, and a reader the episode credits is offered no tip. **Purchases** lists a tip as **Tip**, with what was given and no reading period, and **Export as CSV** writes `tip` in its `item` column.

A reader who subscribes to one of the tenant's subscription plans reads every episode it covers in the app as well, and the episode list says **Included in your plan** in place of those episodes' prices. A locked episode that a published plan covers offers **See plans**. With **Web checkout**, it opens the site's plan page in the phone's browser; the reader subscribes there, and the app reads the episode again when they come back to it. With **In-app purchase**, it opens the plans in the app instead, without sending the reader to the site: each plan that covers the episode and names a product in the phone's store, with the price and billing period that store charges in the reader's country, what the plan covers, and **Subscribe**. A plan the store does not have is left out. **Subscribe** opens the store's own payment sheet, and the episode opens once the install has confirmed the subscription with the store; one the store holds for approval is shown as being confirmed until it is. The store applies the offers and free trials set up on the subscription there.

The episode list also tells a signed-in reader which other episodes are already open to them. An episode they bought, alone, in a volume, or with the rest of the series, says **Purchased**, and one that credits them as an Author says **Open to you as its author**, each in place of the price. An episode a ticket has open says **Open with a ticket** and keeps its price, which it costs again once the ticket runs out. **Purchased** stays on the episode while a free reading period is open. A rented episode keeps its price, because the reader can still buy it. The screen after an episode's last page also says what opens the episode to the reader, or until when it stays open.

A subscriber's **Account** screen shows **Your plan** as **My Page** on the site does: the plan's name and, depending on where the subscription stands, when it renews, when it ends after a cancellation, a payment to fix, or that it has ended. With **Web checkout**, **Manage billing** there opens Stripe's customer portal in the phone's browser, where the reader updates their card, reads their invoices, or cancels, and the app reads the plan again when they come back to it. With **In-app purchase**, a plan billed through the site is shown without **Manage billing**: the app does not send the reader to a payment page outside the store. A plan the reader subscribed to through a store says which, and **Manage subscription** opens that store's own page of the reader's subscriptions, where they change or cancel it.

With **In-app purchase**, **Your plan** also offers **Restore purchases**, to a reader who holds no plan as well. It asks the store for the subscriptions the phone's store account holds, which is how a plan bought before reinstalling the app or on another phone reaches the app, and has the install confirm each one with the store. A subscription recorded for the signed-in account is shown again. One recorded for another account of the tenant stays with that account, and the app says so rather than moving it.

### Coins

A tenant that sells its own coins sells them in the app too, as long as the app sells through **In-app purchase**: the stores require a currency spent inside an app to be bought through them, so with **Web checkout** the app shows nothing about coins, and a locked episode offers what it offered before. Every place the app names the coins uses the tenant's word for them in the reader's language.

On a locked episode priced in coins, a signed-in reader is told how many they hold. When those cover the price, **Pay** followed by the price in coins opens the episode at once, and the store purchase stands beside it. When they fall short, the episode offers the smallest pack that covers the difference, at the price the store charges in the reader's country, with how long its coins can be spent and the tenant's disclosures under it. The coins are added once the install has recorded the store's charge, and the reader then pays for the episode with them.

**Account** lists the coins under the tenant's word for them, with the reader's balance, and opens a screen with the balance and when the first of it expires, every pack the store sells at the store's price, the disclosures, and every entry that added coins or took them.

The App Store and Google Play each have rules on how an app may sell digital content, and they decide in review whether an app follows them. Read their current guidelines before choosing **Web checkout** for an app you submit.

### What each store needs for in-app purchase

The app sells each episode as a store product named after its price, which during a campaign is the campaign's price. **Store products**, on the same console page, lists the product ID each price your paid episodes sell at needs, such as `episode_300`, the prices of campaigns scheduled or on sale included. Create every listed product in both stores, as a consumable product at that price, and add one whenever a new price appears in the list.

Each pack of the tenant's coins on sale is listed there too, as `coins_` followed by the pack's ID, and is created the same way, as a consumable at the pack's price. The app offers a pack only once the store on the reader's phone has its product. The name a store shows for a product on its payment sheet and its receipts is the one you give it in App Store Connect and Play Console, not one Publira sends, so give each pack's product the tenant's word for its coins, in every language the app is listed in.

Each of the tenant's tip amounts is listed there too while the tenant takes tips, as `tip_` followed by the amount, such as `tip_300`, and is created the same way, as a consumable at that amount. An amount whose product the store on the reader's phone does not have cannot be given in the app.

Each [subscription plan](../4-console/5-subscription-plans.md#creating-a-plan) that names a store product is listed there too, under **Subscription plans**, with the **App Store product ID** and the **Google Play product ID** entered on the plan. Create each as a subscription in its store, not as a consumable, billed at the plan's price and billing period.

In **App Store Connect**:

- Accept the Paid Apps agreement, and complete the banking and tax details it asks for. No product can be sold until it is in effect.
- Create the listed products under the app's **In-App Purchases**, as consumables.
- Create each plan's product under the app's **Subscriptions**, as an auto-renewable subscription in a subscription group, with the plan's billing period and price. A reader holds one subscription at a time, so put every plan in the same group.
- Create the key the install verifies purchases with, and enter its **Issuer ID**, **Key ID**, and **Private key (.p8)** under the **App Store** section of **In-app purchase**.
- Enter the **App Store Server Notifications URL** the console shows as both the Production and the Sandbox Server URL, under the app's **App Information**. A refund Apple reports there takes the episode back from the reader.

In **Play Console**:

- Set up a payments profile, so the account can sell.
- Upload an App Bundle to a testing track before creating products. Play Console can refuse products for an app that has not yet uploaded a build that uses Google Play's billing, which every Publira build does.
- Create the listed products as one-time products.
- Create each plan's product as a subscription, and give it an auto-renewing base plan with the plan's billing period and price. Activate the base plan, or the product cannot be bought.
- Create a service account in Google Cloud with the Google Play Android Developer API enabled, and enter its **Service account key (JSON)** under the **Google Play** section of **In-app purchase**. Then invite the **Service account** the console shows under **Users and permissions** in Play Console, with two of the app's permissions: **View financial data, orders, and cancellation survey responses**, which the install verifies each purchase and reads refunds with, and **Manage orders and subscriptions**, which it consumes each purchase with. A purchase the install cannot verify does not open the episode the reader paid for, and one it cannot consume is refunded by Google after three days.
- Have Google Play send its real-time developer notifications to the install, so a refund takes the episode back as soon as Google reports it rather than within the hour. In Google Cloud, create a Pub/Sub topic and give `google-play-developer-notifications@system.gserviceaccount.com` the **Pub/Sub Publisher** role on it. Add a push subscription to the topic whose endpoint is the **Google Play real-time developer notifications URL** the console shows, with authentication turned on and the **Service account** the console shows as the account it pushes as; creating it takes the **Service Account User** role on that account. Then name the topic under **Monetization setup** in Play Console, and send a test notification from there. The install refuses a push authenticated as another account or to another URL.

Turn on **Use the App Store** and **Use Google Play**, choose **In-app purchase** as how the app sells episodes, and choose **Save the in-app purchase settings**. The console allows that choice only once a store is ready: turned on, with its key, and with its app named under **App links**.

The [public API definition](https://github.com/publira/publira/blob/main/proto/publira/v1/catalog.proto) describes how a purchase is verified with each store and how refunds are applied.

### Testing a purchase

Test in-app purchase with the stores' own test buyers: a sandbox account on an iPhone running a TestFlight build, and a license tester on an Android phone with a build from a testing track. Neither is charged. The install records such a purchase as a test: it opens the episode, and it is left out of royalty statements and the content statistics.

## Sign in with Apple, Google, and Microsoft

**Integrations** › **Sign-in** offers Apple, Google, and Microsoft to readers of the site and the app at once, and [Sign-in with Apple, Google, and Microsoft](../4-console/7-sign-in.md) covers setting it up for the site. The app offers a provider only when the tenant offers it — **Offer Sign in with Apple**, **Offer Sign in with Google**, or **Offer Sign in with Microsoft** is on and complete — and only where the setup covers the phone the app runs on:

|  | Apple | Google | Microsoft |
| --- | --- | --- | --- |
| iOS | When the app's bundle ID is the one named under **App links** | When the console's **iOS client ID** is the client the app was built with, and only beside Apple, as the App Store requires | Beside Apple, as the App Store requires |
| Android | When a **Services ID** is entered and the app's application ID is the one named under **App links** | When a **Web client ID** is entered | Whenever the tenant offers it |

The same rule decides which providers **Linked accounts** in the app offers to link to a signed-in reader's account.

### iOS

Sign in with Apple needs no Services ID in the iOS app: the console's **Team ID**, **Key ID**, and **Private key (.p8)** are enough, with the bundle ID from **App links**. The app's bundle ID is registered with the Sign in with Apple capability by Xcode when it builds.

Google sign-in on iOS needs an OAuth client of type iOS in the Google Cloud console, created with the manifest's `ios.bundleIdentifier`. Its client ID goes in two places, which have to agree:

- `ios.googleSignInClientId` in the [manifest](./1-app-manifest.md), which registers the client with the app when it is built.
- The **iOS client ID** under **Integrations** › **Sign-in** › **Google**, which tells the app the tenant offers it.

A change to the client therefore takes a new build as well as a change in the console.

### Android

Sign in with Apple on Android signs in through Apple's web flow, under the tenant's **Services ID**. Register the **Android app callback URL** the console shows under the Return URLs of that Services ID, beside the site's own callback URL.

Google sign-in on Android uses the **Web client ID** the site signs in with. In the same Google Cloud project, also create an OAuth client of type Android, with the manifest's `android.applicationId` and the SHA-1 fingerprint of the app signing key, which Play Console shows beside the SHA-256 one on the app's **App signing** page. Google uses it to recognise the app; nothing in Publira names it. Google matches the client against the exact certificate the installed app is signed with, so the release APK installed for testing, which the upload key signs, needs a second Android client with the upload key's SHA-1, the `SHA1:` line of the `keytool -list -v` command on the [App links](./4-app-links.md#android) page. Without it, test Google sign-in with a build installed from a Play testing track.

### Microsoft on iOS and Android

The app opens Microsoft's sign-in page in the phone's browser, under the **Application (client) ID** the site signs in with. Microsoft hands the reader back to the app only at an address registered for it, so add one for each phone the app is published for. In the Microsoft Entra admin center, open the site's app registration, and under **Authentication** choose **Add Redirect URI**, then **Mobile and desktop applications**. Enter the address as a custom redirect URI, with the identifier from the [manifest](./1-app-manifest.md) in it, all in lower case:

| Phone | Redirect URI | With the identifier `com.example.comics` |
| --- | --- | --- |
| iOS | `msauth.`, `ios.bundleIdentifier`, and `://auth` | `msauth.com.example.comics://auth` |
| Android | `msauth://`, `android.applicationId`, and `/auth` | `msauth://com.example.comics/auth` |

Do this before turning on **Offer Sign in with Microsoft** for a tenant that has an app. Until the address is registered, Microsoft shows an error page instead of returning the reader to the app.

The `email` and `xms_edov` claims named for the site under [What to create in the Microsoft Entra admin center](../4-console/7-sign-in.md#what-to-create-in-the-microsoft-entra-admin-center) cover the app as well. Nothing about Microsoft goes in the manifest, so turning it on takes no new build.

## Sign in with a passkey

A passkey belongs to the tenant's host rather than to the browser or the app that made it, so a reader who added one on the site signs in to the app with it, and one added in the app signs in to the site. The app offers **Sign in with a passkey** on its sign-in screen, and **Passkeys** under **Account**, where a reader lists, adds, renames, and removes them as they do under **Settings** › **Security** on the site. A reader whose account has no password confirms **Delete account** and **Change email address** with **Confirm with a passkey**, above **Confirm with Apple**, **Confirm with Google**, and **Confirm with Microsoft**, so an account whose only other way in is a provider the phone does not offer, or that has no provider linked at all, can still do both from the app.

There is nothing to turn on: passkeys need only the apps named under [App links](./4-app-links.md), whose files the site serves vouch for the app's use of its passkeys. The app offers them only where it is the app named there for the phone it runs on, because the phone refuses any other the site's passkeys:

- On iOS, the store build claims the tenant host for passkeys from the manifest's `tenant.host` when it is built, next to the links it claims, and is named under **App links** by its bundle ID and Team ID.
- On Android, the server takes a passkey from the app only under a signing certificate whose fingerprint is saved under **App links**. The release APK installed for testing is signed with the upload key, so list the upload key's fingerprint as well to try passkeys with it, or test with a build installed from a Play testing track.

A build under another identity, such as the development build with its `.dev` identifiers, offers no passkey. The reader's phone needs a screen lock, and on Android version 9 or later with Google Play services.

Next: [Submitting to the stores](./6-store-submission.md).
