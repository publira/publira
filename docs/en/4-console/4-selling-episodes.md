---
title: Selling episodes
description: Price an episode, record the tax its price includes, take payment through Stripe, PAY.JP, PayPay, or Paidy, choose where episodes are sold, and handle refunds.
published: 2026-10-06
updated: 2027-01-02
---

Selling an episode on the site takes three things that have to agree: the episode's price in the tenant console, an account with a payment provider, and a webhook through which the provider tells the install that a reader has paid. The provider charges the reader, but only the webhook opens the episode, so a setup with any of the three wrong takes the reader's money and leaves the episode locked. This page walks through all three, in the order they are set up, and ends with a test purchase that proves they agree.

The tenant's app sells either through the same provider, or through the App Store's and Google Play's own payment, which needs no provider and is verified with the stores instead. [Selling in the app](#selling-in-the-app) covers that choice, and a tenant that sells only in its app through the stores can skip the provider sections.

Everything here under **Payments** › **Payment methods** and **Payments** › **Promotion codes** is for a **Tenant admin**; an Editor or an Auditor does not see those screens. Pricing an episode is done by whoever creates it.

## How a reader buys an episode

### Price and reading period

An episode's **Price** and **Reading period** are first entered on the form that creates it:

- **Price** is entered in the tenant's currency, which the field names, with no more decimal places than the currency has: `500` for 500 yen, `4.99` for 4.99 US dollars. `0` makes the episode free; any other value makes it a paid episode.
- **Reading period** is how many hours a purchase keeps the episode open. `0` keeps it open with no end.

![The Price and Reading period fields of the Create episode form.](./selling-episodes-price-and-reading-period.png)

A paid episode can also be rented: sold for less than its **Price**, for a limited time. The two fields below **Reading period** set the rental, and an episode is rented only while **Rental price** holds an amount:

- **Rental price** is entered in the tenant's currency, as **Price** is, and has to be lower than it, so a free episode cannot be rented. Leave it empty not to rent the episode.
- **Rental period** is how many hours a rental keeps the episode open, at least `1`. It is not used while **Rental price** is empty.

![The Rental price and Rental period fields of the Create episode form.](./selling-episodes-rental.png)

The form refuses a rental priced at or above **Price**, and one with a **Rental price** but no **Rental period**, and says which field to correct. A rental does not take the place of the permanent copy: a reader who rented the episode can still buy it.

A paid episode can also open its first pages before it is bought. **Preview pages**, below the rental, is how many of them, counted from the first: `0`, where it starts, opens none. The field is offered only while **Price** is above `0`, since a free episode opens all its pages. [Preview pages](./1-catalog/2-episodes.md#preview-pages) describes it.

All five can be changed later under **Price and reading period** on the episode's edit screen, as [Episodes](./1-catalog/2-episodes.md#changing-the-price-and-reading-period) describes. To sell an episode for less for a limited time without changing its price, schedule a [campaign price](./1-catalog/2-episodes.md#campaign-prices) on it. A change applies to purchases made after it is saved; a purchase or a rental already made keeps the price it was paid and the time it expires. A new episode's **Reading period** starts at the series' **Reading period**, and its **Rental period** at the series' **Rental period**, so setting them on the series once gives every episode created afterwards the same periods unless they are changed on the form. Changing the series' periods does not reach the episodes already created.

### Buying and reading

On a paid episode the site shows the price, and offers a reader who is signed in **Buy for** that price. On a rented one it offers both sales, each with what it costs: **Buy for** the price, and **Rent for** the rental period at the rental price. A reader who chooses one is sent to the payment provider's checkout page, pays there, and comes back to the episode. The episode tells them their purchase is complete, with the amount paid, once it is recorded, and that their payment is being confirmed until then. It opens when the provider's notification of the payment reaches the install, usually within seconds. Coming back from the checkout page opens nothing by itself.

A tenant with more than one provider **Ready** lets the reader choose which one to pay through. Above the buttons, **Pay with** lists those providers in the order of their cards under **Payment settings**, each by its name and what it takes: **Cards** for PAY.JP, **PayPay app or website** for PayPay, **Pay later, no card needed** for Paidy, and **Cards and more** for Stripe, whose methods are the ones turned on for your account. The first is chosen until the reader chooses another, and the checkout goes to the provider chosen. The site remembers the choice in the reader's browser, so their next purchase on the site starts on the same provider. The same choice stands above a volume, the rest of a series, a pack of coins, and the tip amounts. A tenant with one provider shows no choice, and each button goes straight to that provider. A subscription plan offers no choice either: it is sold through one provider, as [Choosing a payment provider](#choosing-a-payment-provider) describes.

![The gate of a paid episode on a tenant that takes payments through PAY.JP and Stripe: Pay with, with PAY.JP and Cards chosen and Stripe and Cards and more under it, above Buy for ¥200 and Open the series.](./selling-episodes-provider-choice.png)

On a paid episode with [preview pages](./1-catalog/2-episodes.md#preview-pages), a reader who cannot open it yet, signed in or not, reads those pages first, on the site and in the app alike, in the same reader as the rest of the episode: in its reading direction, and paired into spreads as its layout pairs them. The page counter and the progress slider count the preview pages alone, such as `Page 3 of 3` on the site and `3 / 3` in the app. Turning past the last of them brings up **The preview ends here**, with the purchase and the other ways in the episode offers. A paid episode without preview pages shows the same offers in place of its pages, over a blurred view of its opening pages. Neither how far the reader got in a preview nor reaching its end is recorded, so once bought, the episode opens on its first page.

Once bought, the episode:

- Stays open for its reading period, or a rental for its rental period, counted from the moment the purchase is recorded.
- Is listed under **Purchases** on the reader's account, marked as a purchase or a rental, with the time a rental has left, and after its period ends, under **Purchase history**.
- Opens on the site and in the tenant's app alike, for the same account, wherever it was bought.
- Cannot be bought again while it is open. Once its reading period has ended, it can. A reader holding a rental can still buy the permanent copy, but not rent it again until the rental ends.

**Download as CSV** on **Purchases** saves every purchase listed there, across all its pages and refunded ones included, as one CSV file. A file holds at most 10,000 purchases: past that, **Download as CSV** leaves **Purchases** on screen with a message saying the download failed. In the tenant's app, **Export as CSV** on **Purchases** writes the same file and hands it to the device's share sheet, from which the reader saves or sends it.

A pack of the tenant's coins the reader bought on the site is listed under **Purchase history**, named by the coins it granted in the tenant's word for them, such as `1,100 Points (including 100 bonus)`, with what they paid and whether it was refunded. It opens nothing and has no reading period: the coins expire on their own. The CSV writes it with `coin_pack` in its `item` column and the coins it granted, the bonus among them, in `coins` and `bonus_coins`.

### Paying with coins

Where the tenant sells coins of its own — the platform allows tenants to issue them, and the tenant has turned its coins on, as [Coins](./9-coins.md) describes — a paid episode is also priced in them: its price, or its campaign price while one is open, divided by what one coin is worth and rounded up, and its rental the same way. On the site, the episode tells a signed-in reader how many coins they hold, in the tenant's word for them, and when those cover the price, offers a button that spends them, such as **Pay 300 Points**. It opens the episode at once, without a payment page.

A reader who holds too few is offered, beside the purchase, the smallest pack on sale that makes up the difference, with what it costs, how many days its coins can be spent, and the tenant's disclosures. Buying it sends them to the payment provider's checkout and back to the episode, where they pay with the coins once the provider's notification has granted them. Where no pack on sale is large enough, the episode links to the reader's coins page instead. An episode sold in the app alone is not paid for with coins on the site.

An episode paid for with coins is a purchase like any other: it stays open for its reading period, or a rental for its rental period, and is listed under **Purchases** with the coins it took in place of a price. The CSV writes its `price` as `0` and those coins in `coins_spent`.

**My Page** shows a section headed by the tenant's word for its coins, with the reader's balance and when the first of it expires, and a link to the reader's coins page. That page lists the packs on sale, each with its price and how many days its coins can be spent, with the tenant's disclosures under them, and every coin added, spent, taken back, or expired, a page at a time. A pack bought there sends the reader back to it. None of this appears while the platform or the tenant has coins off.

### The rest of a series

A reader can also buy, in one checkout, every paid episode of a series they do not own yet. Above the episode list, the series page offers **Buy remaining episodes** with how many episodes that is and what they cost together, and the series screen of the tenant's app does the same. The purchase opens each of those episodes as buying it alone would, for its own reading period.

What they cost together is the sum of their prices less the series' **Bundle discount**, where an episode under a [campaign price](./1-catalog/2-episodes.md#campaign-prices) counts at that price while its campaign is open, set on the series' form as [Series](./1-catalog/1-series.md#bundle-discount) describes: a whole percent up to `99`, or `0`, where a new series starts, to sell them at that sum. With a discount, the offer says how much it takes off what the episodes cost one by one, and the checkout page lists the discount beside the episodes. The discounted price is rounded down to the currency's smallest unit, and a discount that would leave nothing to pay offers no checkout. A change to the discount applies from the next checkout: a reader who opened the payment provider's checkout page before it pays what that page shows.

The purchase includes episodes the reader can already read for another reason, at their prices. The series page on the site and the series screen of the app say so beside the offer: to a reader whose [subscription plan](./5-subscription-plans.md) opens any of them, and to every reader, signed in or not, while a free reading period is open on any of them. Each line adds that the episodes the reader buys are not affected when the plan or the free period ends.

### Free reading periods and Free if you wait

A price is what a reader pays when nothing else opens the episode. Two other things can, and while either has the episode open to a reader, the site offers that reader no purchase:

- **Free reading periods**, set on an episode, open it to everyone, signed in or not, between two dates. The price applies again when the period ends. A reader who bought the episode earlier keeps their purchase, and its reading period keeps running through the free period. A series' [Free after publication](./1-catalog/1-series.md#free-after-publication) rule adds such a period to each of its paid episodes a set number of days after the episode is published.
- **Free if you wait**, set on a series, gives each signed-in reader a free ticket that opens one paid episode of the series for **Hours an episode stays open**, and a new ticket **Hours until the next ticket** after they use one. **Newest episodes a ticket cannot open** keeps the latest episodes for buyers. A ticket cannot be used on an episode in a free reading period, or on one the reader already has.

An [access ticket](./2-readers/4-access-tickets.md), issued by staff under **Access tickets**, opens an episode the same way, without payment. An Author credited on an episode reads it free and is not offered a purchase. A member of the tenant's [staff](../3-operations/3-tenant-staff.md#members-and-users), in any of the three roles, reads every published episode free while signed in to the site or the app with the account that holds the role.

The **Episodes** list on the site's series page tells a signed-in reader which episodes are already open to them. An episode they bought says **Purchased**, one their [subscription plan](./5-subscription-plans.md) opens says **Included in your plan**, and one that credits them as an Author says **Open to you as its author**, each in place of the price. An episode a ticket has open says **Open with a ticket** beside its price, which it costs again once the ticket runs out. **Purchased** stays on the episode while a free reading period is open. A rented episode keeps its price, because the reader can still buy it, and a member of staff sees the prices a reader would pay.

The page of an episode says the same under its title, and until when the reader can read it. An episode they bought says **Purchased** with **Readable with no expiry**, or with **Readable until** and a time when the purchase has a reading period. One their plan opens says **Included in your plan**, with a time only once the subscription is set to cancel. One a ticket has open says **Open with a ticket**, and a rented one **Rented**, each with a time and beside the price. While a free reading period is open, **Purchased** stands beside until when the episode is free to everyone. A member of staff is told that their role opens the episode and that readers see a purchase prompt there. The previous and next episodes linked from the page are marked as they are in the list.

### Tax included in prices

Every price is tax-inclusive: what a reader pays is the price as it is entered, and nothing is added at the checkout. Once a Tenant admin sets a **Tax rate (%)** under [Settings › Tax and invoices](./3-setup/1-settings.md#tax-and-invoices), each purchase records the rate in effect when it was made and the tax its price includes: the price less the price without tax, which is rounded down to the smallest unit of the currency. A ¥1,100 purchase at 10% includes ¥100, and a ¥500 one ¥46. A purchase keeps what it recorded when the rate changes later, and a purchase made while no rate is set records none.

- **An episode paid with coins** records tax on what its coins were paid for, the amount a royalty statement credits, as [Royalties](./6-reports-and-royalties.md#what-an-author-is-owed) describes.
- **A pack of coins** records none: its coins are paid in advance, and the tax is recorded on the purchases they pay for.
- **A purchase in the app through the App Store or Google Play** records tax as any other does. The store charges the reader and issues their receipt.
- **A subscription payment** records tax at the rate in effect when Stripe was paid it.

The receipt the tenant sends for a purchase on the site states the tax and the rate, such as "Tax included (10%): ¥100", and, once they are entered, the tenant's **Legal name** and **Registration number**, as [Email](./3-setup/7-email.md#what-goes-through-it) describes.

While a rate is set, every price the site offers says it includes tax, such as `¥1,100 incl. tax`: an episode's price and its campaign price, the price on the buttons that buy or rent it, a volume's price, the price of the rest of a series, and a subscription plan's price. A pack of coins says nothing of tax. Under **Purchases** on the reader's account, a purchase that recorded tax shows it as **Tax included** with its rate, such as `¥100 (10%)`, and, once they are entered, the tenant's **Legal name** as **Issued by** and its **Registration number**. A purchase made through the App Store or Google Play shows its tax alone, because the store issued its receipt. The file **Download as CSV** saves gains a `tax_rate_percent` and a `tax_amount` column when a purchase in it recorded tax.

The app also marks the tenant's prices as tax-inclusive when it quotes them, including the Web checkout buttons for buying or renting episodes, volume prices, and the price of the rest of a series. For an in-app purchase, the episode button shows the price the store returns for the reader's storefront, including when a promotion code changes the product. The app leaves the tax label off prices from the store because the store sets what the reader pays. Under **Purchases** in the app, a purchase that recorded tax states it, such as `Tax included ¥100 (10%)`, and, once they are entered, the tenant's **Legal name** and **Registration number**. A purchase made through the App Store or Google Play shows its tax alone and says which of the two issued its receipt. The file **Export as CSV** creates gains the same two columns as the site's.

## Choosing a payment provider

A tenant takes payment on the site through the providers it adds under **Payment settings** on **Payments** › **Payment methods**, one or more of:

| Provider | What a reader can pay with |
| --- | --- |
| Stripe | The payment methods turned on for your account in the Stripe Dashboard, such as cards and konbini. An episode bought with a method that is paid later, such as konbini, opens once the payment arrives. |
| PAY.JP | Cards, with 3-D Secure authentication on every payment. |
| PayPay | PayPay, in the PayPay app or on PayPay's web page. A tenant on Stripe gets PayPay by turning it on in the Stripe Dashboard instead. |
| Paidy | Paying later, with an email address and a mobile phone number and no card. |

**Add a provider** adds one the tenant does not hold yet, and leaves the others as they are. Each provider the tenant holds then has a card of its own under **Payment settings**, with its status, what it sells, its credentials, the **Webhook URL** to register with it, **Save**, and **Remove**.

![Payment settings holding Stripe and PAY.JP: a card for each with the Ready status, what it sells, Remove, Currency, Enable payments, its credentials, its Webhook URL, and Save, and below them Add a provider with Paidy chosen.](./selling-episodes-providers.png)

Every provider sells episodes, volumes, the rest of a series, coins, and tips. A subscription plan is sold through a provider that takes recurring payments, which Stripe does and PAY.JP, PayPay, and Paidy do not, and through the first of them on the screen that is **Ready** when the tenant holds more than one; each card says which it sells.

Payments are taken in the tenant's currency, chosen under **Currency** on any card: every price is entered and shown in it, on the site and in the app as in the console, and every provider the tenant holds charges in it. **Currency** offers the currencies the provider and every other one the tenant holds charge in — PAY.JP, PayPay, and Paidy charge in yen only — and starts on the platform's default currency, which the install's operators set, until a provider is saved. A provider that cannot charge in a currency the others charge in cannot be added beside them, and its form says so. Choose the currency before the first sale: once the tenant has a purchase, every price and every sale is an amount in that currency, so **Currency** can no longer be changed.

The status on each card says where that provider stands:

- **Incomplete**: payments through it are on, but a credential it needs is missing, so nothing is charged through it.
- **Disabled**: **Enable payments** is off.
- **Ready**: readers can pay through it.
- **Removed**: it starts no new checkout, as [Removing a provider](#removing-a-provider) describes.

Until a provider is **Ready**, which **Not set** above **Add a provider** says of a tenant that has added none, a paid episode shows its price with no way to buy it, and tells readers that the site cannot take purchases at the moment.

Do the setup below with the provider's test keys first, as [Testing before going live](#testing-before-going-live) describes, and replace them with live keys once a test purchase has gone through.

### Stripe

In the Stripe Dashboard:

1. Copy the **secret key** from the API keys page. A test key starts with `sk_test_`, a live key with `sk_live_`.
2. Add a webhook endpoint. Its URL is the **Webhook URL** the console shows under **Payment settings** once Stripe is chosen under **Add a provider**, or on Stripe's card once it is added, `https://<tenant-domain>/api/v1/webhook/payment/stripe` on the tenant's own site domain. Select these events, and the ones [Subscription plans](./5-subscription-plans.md#before-you-start) lists as well if the tenant sells subscription plans:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`. Set this on existing endpoints to release promotion code holds as soon as a delayed payment fails.
   - `checkout.session.expired`
   - `charge.refunded`
   - `refund.updated`
   - `charge.dispute.created`
   - `charge.dispute.closed`
3. Choose the endpoint's **API version** from those the install reads: a version whose name ends in `.basil`, `.clover`, `.dahlia`, or `.endive`, such as `2026-11-18.endive`. The install answers a notification of any other version, earlier or later, with 400, and opens nothing with it.
4. Open the endpoint and copy its **signing secret**, which starts with `whsec_`.

Then in the console, under **Add a provider**:

1. Choose Stripe as the **Payment provider**.
2. Enter the **Secret key** and the **Webhook signing secret**.
3. Under **Enable payments**, check **Enable**, and choose **Add provider**.

![Payment settings with no provider added yet and Stripe chosen under Add a provider: the Not set status, Payment provider, Currency, Enable payments, Secret key, Webhook signing secret, the Webhook URL to register with Stripe, and Add provider.](./selling-episodes-stripe-settings.png)

To change a key later, choose **Change** beside it on Stripe's card, enter the new value, and choose **Save**.

Stripe keeps test-mode and live-mode webhook endpoints apart, each with its own signing secret. When you move to live keys, add the endpoint again in live mode, and enter its signing secret together with the live secret key.

#### Stripe promotion codes

A reader can also enter a promotion code on Stripe's checkout page. These codes are created in the Stripe Dashboard, under the coupons of the same account and mode as the secret key, and nothing is set in the console: every checkout of an episode or a volume takes them. A checkout of the rest of a series sold at a discount does not, and neither does a checkout started with one of the tenant's own [promotion codes](#promotion-codes), since Stripe applies one discount to a checkout, never two.

The purchase records what the reader paid once the code's discount is taken off, which is the amount shown in their **Purchase history** and the amount a full refund returns, and the price before the code beside it, which is the sale the episode's Authors are paid royalties on: the tenant offered the promotion, so the tenant bears it. A code that takes off the whole price opens the episode with no payment, so there is nothing of it to refund. PAY.JP's checkout page, PayPay's, and Paidy's checkout take no code of their own; the tenant's own codes work with them as with Stripe.

### PAY.JP

In the PAY.JP dashboard:

1. Copy the **secret key** from the API settings page. A test key starts with `sk_test_`, a live key with `sk_live_`, and a test key takes test payments only.
2. Copy the **webhook token**, which starts with `whook_`, from the account settings.
3. Register the **Webhook URL** the console shows under **Payment settings** once PAY.JP is chosen under **Add a provider**, or on PAY.JP's card once it is added, `https://<tenant-domain>/api/v1/webhook/payment/payjp`, as the URL PAY.JP sends its notifications to. Register it for live mode as well before going live.

Then in the console, under **Add a provider**:

1. Choose PAY.JP as the **Payment provider**.
2. Enter the **Secret key** and the **Webhook token**.
3. Under **Enable payments**, check **Enable**, and choose **Add provider**.

![Payment settings with no provider added yet and PAY.JP chosen under Add a provider: the Not set status, Payment provider, Currency, Enable payments, Secret key, Webhook token, the Webhook URL to register with PAY.JP, and Add provider.](./selling-episodes-payjp-settings.png)

PAY.JP signs nothing: the install trusts a notification because it carries the webhook token, and refuses one that does not, so keep the token as secret as the secret key.

### PayPay

PayPay's Web Payment sends the reader to a payment page of PayPay's, where they pay in the PayPay app or on the page itself. It takes payment in yen only, sells no subscription plan, and takes no promotion code of its own.

In PayPay for Developers:

1. Copy the **API key**, the **API secret**, and the **merchant ID** of the environment you sell in: the sandbox's while you test, and production's once PayPay has approved the tenant's account for live payments. A sandbox key takes test payments only.
2. Register the **Webhook URL** the console shows under **Payment settings** once PayPay is chosen under **Add a provider**, or on PayPay's card once it is added, `https://<tenant-domain>/api/v1/webhook/payment/paypay`, as the URL PayPay sends its transaction events to.

Then in the console, under **Add a provider**:

1. Choose PayPay as the **Payment provider**.
2. Enter the **API key**, the **API secret**, and the **Merchant ID**.
3. Under **Environment**, enter `sandbox` for a key of PayPay's sandbox, or leave it empty for a production key.
4. Under **Enable payments**, check **Enable**, and choose **Add provider**.

![Payment settings with no provider added yet and PayPay chosen under Add a provider: the Not set status, Payment provider, Currency, Enable payments, API key, API secret, Merchant ID, Environment, the Webhook URL to register with PayPay, and Add provider.](./selling-episodes-paypay-settings.png)

PayPay signs nothing, and does not say whether it sends a notification again when the install fails to take it. The install therefore takes a notification for nothing but which payment it names, and reads that payment from PayPay with the API key above, so a notification someone else sends can open nothing PayPay has not taken. It also reads the payment of every PayPay checkout back by itself until the checkout is paid or can no longer be: a payment whose notification never arrives still opens its episode, within about ten minutes of the payment. A code PayPay lets expire unpaid leads the reader to a new one when they buy again.

### Paidy

Paidy lets a reader pay later, with an email address and a mobile phone number and no card. Its checkout runs on a payment page of the tenant's own site, which asks the reader for the name and the billing address Paidy requires and then opens Paidy's checkout over the page. It takes payment in yen only, sells no subscription plan, and takes no promotion code of its own.

In Paidy's merchant dashboard:

1. Copy the **public key** and the **secret key** of the mode you sell in: the test keys while you test, and the live keys once Paidy has approved the tenant's account for live payments. A public key starts with `pk_` and a secret key with `sk_`, and test keys take test payments only.
2. Register the **Webhook URL** the console shows under **Payment settings** once Paidy is chosen under **Add a provider**, or on Paidy's card once it is added, `https://<tenant-domain>/api/v1/webhook/payment/paidy`, as the URL Paidy sends its notifications to. Paidy sends the notifications of test payments only to the test webhook URL, a setting of its own, so register the URL there too while you test.

Then in the console, under **Add a provider**:

1. Choose Paidy as the **Payment provider**.
2. Enter the **Public key** and the **Secret key**.
3. Under **Enable payments**, check **Enable**, and choose **Add provider**.

![Payment settings with no provider added yet and Paidy chosen under Add a provider: the Not set status, Payment provider, Currency, Enable payments, Public key, Secret key, the Webhook URL to register with Paidy, and Add provider.](./selling-episodes-paidy-settings.png)

The public key opens Paidy's checkout in the reader's browser, so the console shows it as saved; the secret key is never sent to the reader's browser. The episode opens as soon as the reader finishes in Paidy's checkout: the payment page hands the payment to the install, which reads it from Paidy, checks that it is the checkout's amount, and captures it, so the money is committed before the episode opens. Paidy signs nothing, so the install takes a notification for nothing but which payment it names, and reads that payment from Paidy with the secret key above. The notification completes a payment whose reader closed the page before it could hand the payment over.

### Removing a provider

**Remove** on a provider's card, once confirmed, stops new checkouts through it at once and leaves the other providers as they are. The provider stays on the screen as **Removed**, with its credentials: a checkout a reader started before the removal can still be paid, and the provider's notifications, the refunds from **Purchases**, and the reconciliation of what it took go on working, as do the subscriptions it bills. **Add back** on its card sells through it again.

**Delete** on a removed provider's card deletes it and its credentials, once 90 days have passed since it was removed, nothing it sold in the last year can still be refunded, and it bills no subscription. A test purchase does not count, and a refund asked for from **Purchases** that the provider has yet to settle keeps it however old the sale. Until then it stays **Removed**, and **Delete** says so. 90 days is the longest Stripe documents waiting for a bank transfer it cannot match to a payment. A year is the longest a provider documents refunding a payment: Stripe and Paidy state no limit, so without one a provider that ever sold anything would keep its credentials for good. Once a provider is deleted, **Purchases** no longer refunds what it sold.

A provider the install no longer offers still holds its credentials, so it stays on the screen under its ID, as **Unavailable**. Nothing is sold through it, and its card has no fields and no **Save**, only **Remove**. Once removed, it shows as **Removed**, without **Add back**, and **Delete** deletes it on the same conditions as any other provider.

### When a payment does not open the episode

The provider's dashboard lists each delivery to the webhook with the status the install answered. Each status points to one cause:

| Status | Cause | What to do |
| --- | --- | --- |
| 2xx | Accepted. Not every accepted notification opens an episode: Stripe sends `checkout.session.completed` for a konbini payment before the reader pays, and the episode opens only with the `checkout.session.async_payment_succeeded` that follows the payment | Check the event type and the payment's status in the dashboard. If the payment is complete and the episode is still locked, the reader may have bought it on another account. |
| 400 | The signing secret or webhook token in the console does not match the provider's, or the Stripe endpoint's API version is not one [Stripe](#stripe) names | Enter the value from the endpoint the provider is sending from. For a Stripe endpoint of another API version, add an endpoint of a version that is named in its place, and enter its signing secret. |
| 404 | The path does not name a provider | Register the URL exactly as the console shows it. |
| 503 | The provider the URL names is not **Ready**, or the tenant has not added it | Finish the setup above. The provider retries the delivery. |
| No delivery | The webhook is not registered, or is registered for the other mode | Register it in the mode the keys belong to. |

Stripe and PAY.JP retry a failed delivery for some time, and their dashboards can resend one. Once the setup is fixed, a payment whose notification arrives opens the episode it paid for. PayPay is different: the install answers 400 to a PayPay notification of a payment that PayPay holds no record of under the API key in the console, which usually means a key of the other environment, and since the install reads every PayPay checkout back by itself, a payment opens its episode once the key and the **Environment** are right, whether its notification arrived or not. The install answers 400 to a Paidy notification of a payment Paidy holds no record of under the secret key in the console in the same way, which usually means keys of the other mode; a Paidy payment opens its episode once the payment page hands it over, whether its notification arrived or not.

## Where episodes are sold

**Where episodes are sold**, on the same screen, decides where a reader can buy a paid episode. **Sold on** offers:

- **Web and app**: on the site and in the tenant's app.
- **Web only**: on the site. The app shows the episode as sold on the website, and opens it once it is bought there.
- **App only**: in the app. The site shows the episode as sold in the app, opens it to a reader who bought it there, and links to the app's listing in each store under **App Store address** and **Google Play address**.

![Where episodes are sold: Sold on, App Store address, Google Play address, and Save where episodes are sold.](./selling-episodes-where-sold.png)

A series or an episode can set its own **Sold on**, and one that sets nothing follows the series, or the tenant, including after either changes. An episode is sold only where it is also shown.

The choice exists because of the app stores. Apple and Google each set rules on how an app may sell digital content, decide in review whether an app follows them, and take a commission on what the app sells through them. A tenant whose app sells through the stores' own payment, as the next section describes, pays that commission on every episode bought in the app, and can keep a series on the site alone with **Web only**. A tenant with no app, or one that does not sell in its app, chooses **Web only** for every episode.

## Selling in the app

The **In-app purchase** section decides how the tenant's app sells an episode it may sell, under **How the app sells episodes**:

- **Web checkout** opens the site's checkout in the phone's browser, through the provider above, and brings the reader back to the episode once paid.
- **In-app purchase** sells with the App Store's and Google Play's own payment sheet. The store charges the reader and keeps its commission, and the payment provider above is not involved.

![The In-app purchase section: How the app sells episodes, then the App Store and Google Play, each with its status, its switch, its key, the app named under App links, and the URL its notifications are sent to, and Save the in-app purchase settings.](./selling-episodes-in-app-purchase.png)

With **In-app purchase**, the app needs no payment provider from [Choosing a payment provider](#choosing-a-payment-provider): it buys through the store and the install verifies the purchase with the store.

On an episode sold **App only**, the site shows the episode as sold in the app and links to the stores only while the app can sell it: with **Web checkout**, while a payment provider is **Ready**; with **In-app purchase**, while a store is **Ready**, and then only to the listing of a store that is. Until then the site quotes the episode's price and tells readers it cannot take purchases. An episode sold **Web and app** is bought on the site while a payment provider is **Ready**; while none is and the app can sell it, the site treats it the same way as one sold **App only**.

**In-app purchase** can be chosen once at least one store is **Ready**: turned on with **Use the App Store** or **Use Google Play**, with its key entered, and with its app named under **Integrations** › **App links**.

Turning **Use the App Store** or **Use Google Play** off stops new sales through that store and leaves what it already sold in step: the renewals, cancellations, expiries, and refunds of the subscriptions it sold, and the refunds of its purchases, are still read with its key. So its key cannot be removed while any subscription sold through it is still billed. The form says how many are, and the key can be removed once they have all ended. The app it sells in is kept the same way: while any of those subscriptions is billed, the app named for that store under **Integrations** › **App links** cannot be removed there, and its bundle identifier or application ID cannot be changed.

The app buys each episode as the store product named after its price, such as `episode_300` for a ¥300 episode, so a store sells only the prices it has a product for. While a [campaign price](./1-catalog/2-episodes.md#campaign-prices) is on sale, the price is the campaign's: an episode on sale from ¥500 to ¥300 is bought as `episode_300` and recorded at ¥300. A [promotion code](#promotion-codes) works the same way: an episode of ¥500 bought with a code of 10% off is bought as `episode_450`. **Store products**, at the bottom of the screen, lists the product ID every price your app sells at needs, the price of every campaign that is scheduled or on sale included, and each of those prices less the discount of every code that applies to the episode and is neither paused, deleted, nor past its end, a code that has not started yet included. It counts an episode under each of its prices. Create each one in App Store Connect and in Play Console as a consumable product at that price, and add one whenever a new price appears in the list, which for a campaign is as soon as it is scheduled and for a code as soon as it is created, so its product is ready before it starts. A code that takes the whole price off needs no product, since such a purchase is recorded without the store. The app refuses a code whose discounted price is not on the list.

While [tips](#tips) are on, each tip amount is listed there too, below the prices, as `tip_` followed by the amount, such as `tip_300` for a tip of ¥300, and is created the same way, as a consumable at that amount.

Each pack of your coins on sale is listed there too, as `coins_` followed by the pack's ID, with the coins and bonus coins it grants, and is created the same way, as a consumable at the pack's price. The stores show a product under the name you give it in App Store Connect and Play Console rather than one Publira sends, so name each pack's product with your word for your coins, in every language your app is listed in.

Below them, under **Subscription plans**, each [subscription plan](./5-subscription-plans.md#creating-a-plan) that names an **App Store product ID** or a **Google Play product ID** is listed with what it bills every period and the product ID of each store, or **Not sold** for a store it names none of. A plan is not a consumable: create it as an auto-renewable subscription in App Store Connect, inside a subscription group, and as a subscription with a base plan in Play Console, at the plan's price and billing period. The IDs are entered on the plan, and the list follows them.

![Store products: the product ID each price needs, such as episode_500 at ¥500, with a button to copy it and the number of episodes at that price.](./selling-episodes-store-products.png)

What each store needs, from the key the install verifies purchases with to testing with the stores' test buyers, is on [In-app purchase and sign-in](../5-mobile-app/5-purchases-and-sign-in.md#selling-episodes-in-the-app), with the app's own setup. A purchase from the App Store sandbox or a Play license tester opens the episode but is recorded as a test, and left out of royalty statements and the content statistics.

An episode a reader saved in the app keeps opening on that device without a network for up to seven days after the app last opened it online, so a refund closes a saved episode within that time rather than at once, as [Offline reading](../5-mobile-app/7-offline-reading.md#paid-episodes-seven-days-without-the-install) describes. The next time the app opens it online, it is locked and deleted from the device.

### Entering a code in the app

A reader enters a code in the app where they do on the site: on a locked episode, and once in the volumes section of a series, where it applies to every volume they can still buy. While the tenant holds a code that is neither paused, deleted, nor past its end, a signed-in reader finds **Promotion code** and **Apply** there. A guest sees them once they sign in. With **In-app purchase** the volumes section offers no field, since a store sells no volume, and the rest-of-series offer takes no code.

Each button the code applies to shows the new price. With **Web checkout**, the button opens the site's checkout in the phone's browser at that price and shows the original price struck through beside it. With **In-app purchase**, the button shows the store's price for the discounted product and strikes through the original price if the store supplies it. The button opens the store's payment sheet. A code that takes the whole price off makes the button say **Free** and opens the episode without a payment sheet. The app keeps a code while the screen is open, until a campaign price it was quoted against ends, and emptying the field and choosing **Apply** takes it off.

A code that does not work is refused under the field, as [When a code is refused](#when-a-code-is-refused) lists, and the button keeps its price. With **In-app purchase**, a code whose discounted price the store has no product for is refused too, and the app tells the reader to use it on the website, where it works.

**Purchases** in the app shows the price before the code struck through beside what the reader paid, and names the code.

## Tips

A reader who has finished an episode can give its Authors one of the amounts the tenant offers, at the end of the episode, on the site and in the app. The **Tips** section, between **In-app purchase** and **Store products**, sets whether they can and what they can give:

- **Take tips for Authors** offers the amounts at the end of every episode. Turned off, no tip is offered, and the amounts are kept for when it is turned on again.
- **Tip amounts** are up to six amounts in the tenant's currency, each above 0, one per field. **Add an amount** adds a field, and the button beside a field removes it; pasting several lines into a field adds a field for each. Readers are offered the amounts in ascending order, which is the order **Save tip settings** stores them in.

![The Tips section: Take tips for Authors turned on, Tip amounts of 100, 300, and 1000 with a button to remove each, Add an amount, and Save tip settings.](./selling-episodes-tips.png)

The form refuses a seventh amount, an amount entered twice, and 0, and turning tips on with no amount, and says what to correct under **Tip amounts**. Each save is recorded in **Audit logs** as **Tip settings updated**.

A tip opens nothing to read. It is split among the episode's credited Authors by their shares, as a sale of the episode is, and reaches their royalty statements on lines of its own, so tips are told apart from sales. [Promotion codes](#promotion-codes) do not apply to it.

A tip is paid the way the episode would be bought:

- **On the site**, through the payment provider, so the site takes tips only while one is **Ready**, as [Choosing a payment provider](#choosing-a-payment-provider) describes.
- **In the app**, through the same provider in the phone's browser with **Web checkout**, and through the store with **In-app purchase**, as the product of its amount that **Store products** lists. The app tells a reader that an amount whose product the store does not have cannot be given in the app, so create each product in App Store Connect and in Play Console when you add its amount.

On the site, a reader who has turned past the last page of an episode finds **Tip the Authors** beside the reaction button. It opens a dialog naming the episode's Authors, with each of the tenant's amounts as a button, and pressing one takes the reader to the payment provider's checkout page, the one chosen under **Pay with** above the amounts where the tenant has more than one **Ready**. **Close** leaves the dialog without a tip. A reader who is not signed in is sent to sign in and back to the episode. Coming back from the checkout page, the episode thanks them, and the tip is recorded when the provider's notification reaches the install. A reader can tip the same episode again, whatever they hold of it. A reader the episode credits is offered no tip, and one they try to give is refused.

![The page after an episode's last page: the reaction button with Tip the Authors beside it, above the offer of the next episode.](./selling-episodes-tip-control.png)

![The Tip the Authors dialog: what a tip is, the Author it goes to, a button for each of ¥100, ¥300, and ¥1,000, and Close.](./selling-episodes-tip-dialog.png)

**Purchase history** lists a tip under the episode it was given on, as **Tip**, with what was given and no reading period. **Download as CSV** writes it with `tip` in its `item` column and the columns of that episode filled.

![Purchase history: a tip on an episode, of type Tip, with when it was given and the amount, and no expiry.](./selling-episodes-tip-purchase-history.png)

**Payments** › **Purchases** lists a tip under its episode, marked **Tip**, and it is refunded as a purchase is, as [Refunding from the console](#refunding-from-the-console) describes. A refund takes it off the Authors' tips, as it takes a refunded sale off their sales.

A tip paid in the provider's test mode, from the App Store sandbox, or by a Play license tester is recorded as a test and left out of royalty statements, as a purchase is.

## Promotion codes

A promotion code of the tenant's own is a word a reader enters when they buy an episode or a volume, for a discount on it. The install takes the discount off before the payment provider or the store is reached, so the provider or the store charges the discounted price without being told about the code: a code works with every payment provider, the App Store, and Google Play alike, and nothing is set up for it in any of them. The codes are issued under **Payments** › **Promotion codes**, which only a Tenant admin sees.

### What a code holds

- **Code** is what readers enter: 1 to 32 letters and digits, with no spaces. A reader can type it in any case, and the console shows it in capitals. Two codes of the tenant that are not deleted cannot be spelled the same, whatever their case.
- The discount is **Percent off**, a whole percentage from 1 to 100 of the price, what it comes to rounded down to the smallest unit of the currency, or **Amount off**, an amount in the tenant's currency. It is taken off the price the episode or the volume sells at when the reader buys, a [campaign price](./1-catalog/2-episodes.md#campaign-prices) while one is on sale, and never takes it below zero: `100` percent, or an amount at or above the price, makes the purchase free.
- **Applies to** is the **Whole catalog**, a label, a series, a volume, or an episode. A code applies to buying an episode, to renting one, and to buying a volume, and never to the rest of a series, a subscription plan, a pack of coins, or a tip. A code on a label or a series applies to its episodes and its volumes alike. A code on a volume applies to buying that volume, and not to its episodes bought one by one; a code on an episode applies to that episode, and not to a volume that holds it. A code whose label, series, volume, or episode is later removed applies to nothing.
- **Starts** and **Ends** are when the code works, in the tenant's time zone. Leave either empty for no bound.
- **Total redemptions** is how many purchases the code may discount in all, and **Per reader** how many one reader may make with it. Leave either empty for no limit.

The code, its discount, and what it applies to are fixed once it is created. To change them, delete the code and create another, which can take the same name. **Starts**, **Ends**, and the two limits can be changed at any time.

### Creating a code

1. Open **Payments** › **Promotion codes** and choose **Create promotion code**.
2. Enter the **Code**.
3. Choose **Percent off** and enter the **Percentage**, or **Amount off** and enter the **Amount**.
4. Under **Applies to**, choose what the code applies to. For a label or a series, pick it; for a volume or an episode, pick its series first, then the volume or the episode.
5. Set **Starts**, **Ends**, **Total redemptions**, and **Per reader** if the code needs them, and choose **Create promotion code**.

![The Create promotion code form: Code, the discount as Percent off or Amount off, Applies to, Starts and Ends, Total redemptions and Per reader, and Create promotion code.](./selling-episodes-promotion-code-form.png)

The form refuses, and says so beside the field, a code spelled like another code of the tenant's, a code with anything but letters and digits, a percentage outside 1 to 100, an amount of zero, an **Ends** at or before **Starts**, and a label, series, volume, or episode that has been removed since the form was opened. Once created, the code opens beside the list.

### Watching, pausing, and deleting a code

The list shows each code, newest first, with its discount, what it applies to, when it is valid, how many purchases it has discounted against its limit, and its status:

- **Active**: readers can use it.
- **Scheduled**: its **Starts** has not come yet.
- **Paused**: it was paused, and is refused until it is resumed.
- **Ended**: its **Ends** has passed, whether or not it is paused.

**View** opens a code beside the list with its terms, and under them **Redemptions**: every purchase it discounted, newest first, with the reader, what they bought, its **Price** before the code, what they **Paid**, and when. The title opens the purchase under **Purchases**, which shows the same **Price** and **Paid** and the **Promotion code** that was applied.

![A promotion code beside the list: its status, discount, what it applies to, when it is valid, its redemptions against its limit and per reader, Edit, Pause, and Delete, and under them the redemption of a reader who paid ¥450 for a ¥500 episode.](./selling-episodes-promotion-code-detail.png)

- **Edit** changes **Starts**, **Ends**, **Total redemptions**, and **Per reader**, and nothing else.
- **Pause** refuses the code to every reader, as a code that does not exist is refused, until **Resume** opens it again. A paused code keeps its name.
- **Delete** refuses the code from then on, once you confirm it, and frees its name for another code. The purchases it discounted and its redemptions keep its name. A deleted code cannot be restored.

Creating, editing, pausing, resuming, and deleting a code are each recorded in **Audit logs**.

### Entering a code on the site

A reader enters a code on the page of the episode they are buying, or once in the volumes section of a series, where it applies to every volume listed. While the tenant holds a code that is neither paused, deleted, nor past its end, a signed-in reader finds **Promotion code** under the episode's purchase buttons and above the volumes. A guest sees it once they sign in, and a tenant with no such code shows no field. The rest-of-series offer takes no code.

The reader enters the code and chooses **Apply**. Each button the code applies to then names the discounted price, with the price before the code struck through beside it, and starts the checkout at that price: the payment page charges it and offers no code input of its own. A button the code does not apply to keeps its price. The code stays applied when the page is reloaded, and emptying the field and choosing **Apply** again takes it off.

Back from the payment page of an episode, the episode says what the reader paid, with the price before the code struck through beside it and the code named. **Purchase history** under **Purchases** shows the same for an episode or a volume.

### When a code is refused

A code that does not work is refused before the reader pays, and the reader is told why under the field:

- No code of the tenant is spelled that way, or the code is deleted, paused, or has not started.
- The code has ended.
- The code does not apply to what the reader is buying.
- The code has reached its **Total redemptions**, or the reader has made as many purchases with it as **Per reader** allows, counting the checkouts with it they have started and not paid for.
- The reader has entered codes too many times in a short while, and is asked to wait and try again.

### When a code is redeemed

A code is redeemed when its purchase is recorded, not when the reader starts the checkout, so a checkout the reader abandons is never a redemption. Until then, a checkout started with a code counts toward the reader's **Per reader** limit, so a reader cannot pay for more checkouts at the discount than the limit allows by starting them all before paying for any. Starting the same checkout again counts once.

A checkout counts toward the limit until its payment is recorded or it can no longer be paid. At the **Per reader** limit, a reader who abandons a checkout can use the code again once that checkout stops counting.

| Payment method | When an unpaid checkout stops counting |
| --- | --- |
| Stripe | When Stripe reports that the checkout expired or the payment failed. A delayed payment keeps counting while it can settle. |
| PAY.JP and Paidy | 24 hours after the checkout was last started. |
| PayPay | One hour after the checkout was last started. |
| In-app purchase | Seven days after checkout starts, when the store can no longer charge for the purchase. |

**Total redemptions** is checked when a checkout starts, so checkouts already started when a code reaches it can still be completed, and the code can end up redeemed more times than its total.

A code that takes the whole price off records the purchase at once, with no payment and no payment page: the episode or the volume opens as soon as the reader confirms, and the purchase shows **No payment** under **Purchases**. There is nothing of it to refund.

The episode's Authors are paid royalties on the price before the code, as [Royalties](./6-reports-and-royalties.md#what-an-author-is-owed) describes: the tenant offered the promotion, so the tenant bears it. A purchase in the app with a code is a purchase like any other, and [Selling in the app](#selling-in-the-app) describes the store products its discounted price needs.

## Refunds

A purchase on the site is refunded from the console, as [Refunding from the console](#refunding-from-the-console) describes, or in the Stripe, PAY.JP, or Paidy dashboard. Either way, once the provider reports the refund, the site mails the reader in the tenant's name, as it does the receipt, whatever the reader's notification settings say. The mail names what was bought, the amount refunded and, once there has been an earlier refund, what the refunds add up to against the price paid, and whether the refund closes the episode. A purchase made through the App Store or Google Play is refunded by Apple or Google, who tell the reader themselves, and the site mails nothing for it.

- **A full refund** closes the episode to the reader. The purchase stays in their **Purchase history**, marked **Refunded**, and they can buy the episode again.
- **A partial refund** leaves the episode open until the refunds on the payment add up to what the reader paid. It still lowers the sales the episode's Authors are paid royalties on.

A purchase a [promotion code](#promotion-codes) discounted, one of the tenant's or one entered on [Stripe's checkout page](#stripe-promotion-codes), is refunded at most what the reader paid. Its Authors are paid on the price before the code, so a refund of part of it takes the same share of that price off their sales: refunding half of what the reader paid takes off half of the price before the code. A purchase a code made free took no payment, so there is nothing to refund, and the console offers no refund for it.

Each refund reaches the install the way its purchase did:

- **Stripe and PAY.JP** report it through the webhook above, which is why Stripe's endpoint needs `charge.refunded`. A refund the provider accepted can still fail later, for example when the reader's card has been closed; the provider reports that too, through `refund.updated` on Stripe, and the episode opens to the reader again unless what stays refunded still adds up to what the reader paid.
- **Paidy** reports it through the webhook above too. Paidy makes a refund when it is asked, or refuses it, so a refund Paidy accepted never fails later.
- **PayPay** sends no notification of a refund. Once the console has asked PayPay for one, the install reads the payment's refunds back from PayPay until the refund is made or has failed, and treats a failed one as above. A refund made in PayPay's own tools is one the install never hears of, so refund a PayPay purchase from the console; one refunded elsewhere shows up only in a [reconciliation](#reconciling-with-the-provider), as **Amount differs**.
- **The App Store** reports it to the **App Store Server Notifications URL** the console shows in the **App Store** section, which is registered in App Store Connect as both the Production and the Sandbox Server URL.
- **Google Play** reports it to the **Google Play real-time developer notifications URL** the console shows in the **Google Play** section, through the Pub/Sub push subscription [In-app purchase and sign-in](../5-mobile-app/5-purchases-and-sign-in.md#what-each-store-needs-for-in-app-purchase) describes. The install also reads Google Play's voided purchases once an hour, for the last 30 days, which applies a refund whose notification never arrived; without the notifications, a refunded purchase can keep its episode open for up to an hour. That reading runs in `publira worker`, which the operator keeps running, as [Overview](../2-deployments/1-overview.md) describes.

A refund that arrives before the purchase it reverses is kept, and applied when the purchase is recorded.

### Refunding from the console

**Payments** › **Purchases** lists the tenant's purchases, newest first, and narrows them by the reader's email address, the series, the episode, and the days they were made on, in the tenant's time zone. **View** opens a purchase beside the list with what the reader paid, where they paid it, and what has been refunded so far. A purchase that recorded [tax](#tax-included-in-prices) shows it under its amount in the list, such as **Includes ¥100 tax**, and as **Tax included**, with its rate, beside the list. A rental is marked **Rental** under its episode, and a [tip](#tips) **Tip**. Only a tenant admin sees the screen.

A purchase of [the rest of a series](#the-rest-of-a-series) is listed with how many episodes it covered, such as **Remaining episodes (2)**. **View** names each of them under **Episodes**, in the order the series listed them when the reader started the checkout, and a title opens that episode's edit screen. Episodes published later are not among them, and one taken down since still is, so the list says whether the reader paid for a given episode.

![A purchase of the rest of a series, opened beside the list: Active, the reader, Remaining episodes (2) with the series, the title of each of the two episodes under Episodes, when it was bought, Readable until, the amount, Paid through, the Purchase ID with a copy button, and Refund.](./selling-episodes-purchase-detail.png)

A purchase of a pack of coins is listed there as the coins it granted, in the tenant's word for them in its default language, and with no series, so narrowing the list to a series or an episode leaves it out. It is refunded like any purchase, except that it is always refunded in full, so the dialog asks for no amount. Its coins stay with the reader until the provider reports the refund in full, or a dispute of the payment: then what the pack has left is taken back, and what of it the reader had already spent is recorded as owed, and taken out of the next pack they buy. The episodes those spent coins paid for stay open, and each of their purchases shows what the coins were worth as refunded.

A purchase of an episode paid with coins shows **Paid with coins** where the others name the provider, and as its price what the coins spent were worth, which is the sale its Authors are paid royalties on, as [Royalties](./6-reports-and-royalties.md#what-an-author-is-owed) describes. The reader sees the coins they spent, and no price.

**Refund** asks the provider the reader paid through to give back the **Amount to refund**, in the tenant's currency, once you have written a reason; the reason is recorded in the audit log with the refund. The amount starts at all that is left to refund, and the dialog says, as you change it, whether the episode stays open to the reader or closes.

- **All that is left** closes the episode to the reader at once, and the purchase shows **Refund requested** until the provider reports the refund, when it shows **Refunded**. A refund the provider refuses, or one that fails after the provider accepted it, opens the episode to the reader again. Until the provider reports it, the reader's **Purchase history** marks the purchase **Refund requested** as well, with the amount waiting, and says that reading the episode again takes a new purchase.
- **Less than that** leaves the episode open to the reader. The purchase shows **Refund requested**, with the amount beside it, until the provider reports the refund, when it shows **Partly refunded** and the amount is added to what has been refunded. Until then the purchase can be refunded again only for that same amount, which is how you ask again when the request did not reach the provider. A refund the provider refuses takes the request back. Once the provider has reported it, refund the rest to close the episode, as above. Meanwhile **Purchases** on the reader's account keeps the purchase on their **Bookshelf** as **Readable**, and says what of the refund is waiting.

A refund asked for here is recorded even when the provider's notification of it never arrives. About ten minutes after the request, `publira worker` reads the payment's refunds back from the provider, and keeps reading while one is still pending. What it finds is recorded as the notification would have been, and a notification that arrives later changes nothing more.

The console offers no refund for a purchase made in the app, one the reader disputed with their bank, or one paid through a provider the tenant no longer takes payments through: refund those where the reader paid. Nor does it offer one for a purchase paid with coins, which took no payment: the money is the pack's, and refunding the pack is what takes it back.

## Disputes

When a reader disputes a Stripe payment with their bank, Stripe reports it through the same webhook, which is why its endpoint needs `charge.dispute.created`. The episode closes to the reader as soon as the dispute is opened, whichever way the bank later decides it, and the purchase stays in their **Purchase history**, marked **Canceled**. Respond to the dispute in the Stripe Dashboard; nothing is done in the console.

How the bank decides changes only the royalty statement, which learns of the decision through `charge.dispute.closed`:

- A dispute decided for you leaves the payment with you, so the purchase stays a sale. The episode stays closed to the reader.
- A dispute decided against you returns the payment to the reader, so the purchase stops being a sale, as a full refund does. When the month it was bought in is already closed, the next statement takes it back as an adjustment, as [Royalties](./6-reports-and-royalties.md#a-refund-after-the-close) describes for a refund.

## Abandoned checkouts

A reader who leaves the payment page without paying can start the purchase again at any time. Once Stripe reports the abandoned checkout expired, which is why its endpoint needs `checkout.session.expired`, the reader's next attempt opens a new payment page instead of the expired one. PayPay sends no such report, so the install asks PayPay for the code again on the reader's next attempt, and starts a new one once PayPay answers that the code has expired. Paidy's checkout runs out on no clock of Paidy's, so a reader's next attempt within a day of the first opens the same payment page, and a later one a new page.

## Reconciling with the provider

Royalty statements and **Revenue** count the purchases the install recorded, and nothing else. A notification that never arrived, a refund that matched no purchase, or a store purchase the app never confirmed leaves those figures apart from what the provider or the store actually charged. A reconciliation compares the two sides over a period of your days, and lists every line that matches nothing on the other side. It reads the provider's and the stores' records with the credentials saved under **Payments** › **Payment methods**, and changes nothing in them or in the purchases: what to do about a line is yours to decide, in the provider's dashboard or in the console.

**Payments** › **Reconciliation** is where a reconciliation is started and read, and only a Tenant admin sees it. Choose the days with **From** and **To**, which start at the last whole month, and select **Reconcile**. A period covers at most 366 days, starts at most 10 years before today, and ends today at the latest.

A reconciliation of a period runs against every source the tenant has **Ready**: its payment provider, the App Store, and Google Play, each as a run of its own. The worker takes a run up within seconds and finishes it once it has read the source's records of the period, which for a long period of a busy tenant takes a while. Running the same period again replaces the last run of it, unless that one has not finished yet. The worker takes the tenants of the install in turn, so a tenant's runs wait behind at most one run of each other tenant. A tenant may have five periods waiting for the worker at once; another is refused until one of them has finished, though a period already waiting can still be started again.

The list shows each run with its status, **Waiting**, **Running**, **Finished**, or **Failed**, and refreshes itself while a run is unfinished and its tab is visible. When no run starts or finishes for about six minutes, it stops, and **Check again** refreshes it. A finished run counts the payments the source recorded in the period, the purchases recorded in it, how many of the two matched, and the findings left over. A failed run says why: the source's credentials are not saved or were refused, which is fixed under **Payments** › **Payment methods** before reconciling again, or the source could not be read, which a later run of the period may get past. A run is kept, with its findings, for 90 days after it finishes, and then deleted; reconcile the period again to see it after that.

Each source is read where it keeps its records:

- **Stripe**: the account's balance transactions, each matched by the payment intent the purchase records. A payment that paid a [subscription plan](./5-subscription-plans.md)'s invoice is not a purchase, and is left out.
- **PAY.JP**: the account's payment flows, and the refunds made on them.
- **PayPay**: the payment of each PayPay checkout started in the period, and the refunds made on it. PayPay lists no payments, so a payment taken with no checkout the install started is one the reconciliation cannot see.
- **Paidy**: the payment the install captured for each Paidy checkout started in the period, dated by its capture, and the refunds made on it. Paidy lists no payments, so a payment the install never captured is one the reconciliation cannot see.
- **The App Store**: the transaction history of every customer the tenant has an App Store purchase from in the period. Apple keeps a history per customer and none for the whole app, so a purchase by a customer whose every purchase the app failed to record is one the reconciliation cannot see.
- **Google Play**: each of the tenant's Google Play purchases of the period, with its order, and Google Play's voided purchases. Google Play lists no other purchases, and keeps the voided ones for 30 days, so a purchase the app failed to record shows up only once it is refunded within that time.

A run lists these lines as its findings:

- **Payment with no purchase**: the source took the payment, and no purchase records it. This is what a payment whose notification never reached the install looks like. The line names the source's own ID of the payment, a payment intent on Stripe, a payment flow on PAY.JP, the checkout's merchant payment ID on PayPay, a payment (`pay_…`) on Paidy, a transaction on the App Store, and a purchase token on Google Play, so it can be found in the source's dashboard.
- **Purchase with no payment**: a purchase of the period that the source has no record of.
- **Amount differs**: a purchase and its payment that disagree on the amount, on the currency, or on what has been refunded. A store charges the reader in their own currency, so for a store the amounts are compared only when it charged in the tenant's currency, and otherwise only whether the payment was refunded.
- **Held refund** or **Held dispute**: a refund or a dispute that arrived for a payment no purchase named, and has been waiting for its purchase since before the period began. One that finds its purchase is applied then, as [Refunds](#refunds) describes, so one still waiting points to a purchase that was never recorded.

A purchase is dated when the install recorded it, which follows the payment by however long its notification took, so each source is read from a day before the period to a day after it. A payment taken late on the last day of the period still meets the purchase recorded the next morning, and neither side's lines outside the period are listed.

Payments made in the provider's test mode or the stores' sandboxes are matched only with test purchases, and listed apart from the live ones. A held refund or dispute names no mode, and is listed with the live lines.

**View** on a run opens its findings beside the list, which can be narrowed to one kind and to **Live** or **Test**. Each finding shows the **Payment ID at the source**, the **Purchase amount**, and the **Amount at the source**, each with what of it has been refunded. A finding about a purchase has **Open the purchase**, which opens it under **Purchases**.

### Downloading the purchases

**Download CSV** on **Payments** › **Purchases** saves the purchases of the period the **From** and **To** filters name as a CSV for your accounting: one row for each purchase made in the period, and one for each refund dated in it, each with the provider's and the store's IDs the purchase carries. A file covers at most 366 days, so without **To** it ends today, and without **From** it starts 366 days before its end. The reader, the series, and the episode filters are not applied to it. A refund in full is dated when it reached the install; a refund in part carries no date of its own, so it is listed with the period its purchase was made in. A purchase paid with coins, or granted without a payment, charged the reader nothing, and is not in the file. Each download is recorded in **Audit logs**. A file holds at most 100,000 purchases, so a period that holds more cannot be downloaded until you narrow it. **Download CSV** then leaves you on **Purchases** with a message saying so.

## Testing before going live

Test the whole setup with the provider's test keys before readers can pay: the webhook is the part that most often goes wrong, and only a purchase shows that it works.

A purchase made in the provider's test mode opens the episode but is recorded as a test, and left out of royalty statements and the content statistics. The reader still gets a receipt by mail, which says that the purchase was made in test mode and that no money was charged. An episode with a purchase cannot be deleted, a test purchase included, so keep the test in a series of its own, which you hide afterwards.

1. Set up the provider with its **test** secret key, and register the webhook in test mode, as above. Check that its card under **Payment settings** shows **Ready**. A tenant that holds more than one provider tests each in turn, choosing it under **Pay with** on the episode in step 3.
2. Create a series for the test, shown on **Web and app** or **Web only** and published now. In it, create an episode with a **Price** such as `100` and a **Reading period** such as `1`, published now, and sold on the web.
3. On the site, sign in with a reader account that holds no console role, open the episode, and choose **Buy for** the price.
4. Pay with a test card. `4242 4242 4242 4242`, with any future expiry date and any three-digit security code, works with Stripe and PAY.JP. PAY.JP then shows its test 3-D Secure screen, where you choose the outcome. On PayPay, pay as one of the test users PayPay for Developers lists for the sandbox. On Paidy, enter any name and an address with a seven-digit postal code, such as `100-0001`, on the payment page, then `successful.payment@paidy.com` and `08000000001` in Paidy's checkout, and `8888` as the code it asks for.
5. Back on the episode, wait for it to open, then check that it is listed under **Purchases**. If it does not open within a minute, read the delivery in the provider's dashboard, as [When a payment does not open the episode](#when-a-payment-does-not-open-the-episode) describes. A Paidy purchase opens the episode through the payment page whether the webhook works or not, so for Paidy it is the refund in step 6 that shows the webhook works.
6. Refund the purchase from **Payments** › **Purchases**, or the payment in full from the provider's dashboard, which proves that refunds reach the install too. Refund a PayPay purchase from **Payments** › **Purchases**, since a refund made in PayPay's own tools never reaches the install. Reload the episode: it is locked again, and **Buy for** the price is back.

When both pass, set the test series' **Shown on** to **Not shown anywhere**. Then replace the test secret key with the live one, register the webhook in live mode, enter its signing secret or token, and save. For PayPay, enter production's API key, API secret, and merchant ID, and empty **Environment**. For Paidy, enter the live public key and secret key, and register the webhook URL as the live one.

To test in-app purchase, use the stores' own test buyers as [Testing a purchase](../5-mobile-app/5-purchases-and-sign-in.md#testing-a-purchase) describes. Those purchases are recorded as tests as well.
