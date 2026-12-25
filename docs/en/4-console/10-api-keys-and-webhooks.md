---
title: API keys and webhooks
description: Give the tenant's own systems a key that reads the admin API or puts series and episodes in through it, send them signed events for sales, refunds, sign-ups, subscriptions, episodes published or taken off the site, readers' comments, and contact messages, verify the signature, and resend a delivery that was given up.
published: 2026-11-04
updated: 2026-12-25
---

**Integrations** › **API keys and webhooks** connects the tenant to systems the publisher runs itself, such as a CRM, a data warehouse, or an accounting system. A system reads the tenant's catalog and purchases, or puts series and episodes into the catalog, with an **API key**, and learns of a sale, a refund, a new reader, a subscription, an episode published or taken off the site, a reader's comment, or a reader's contact message as it happens from a **webhook endpoint**, a URL of its own that each event is sent to. **Deliveries** lists what was sent to each endpoint and what was given up.

Only a Tenant admin sees **API keys and webhooks**, and every change on it is recorded in **Audit logs**: **API key created**, **API key revoked**, **Webhook endpoint created**, **Webhook endpoint updated**, **Webhook endpoint deleted**, **Webhook signing secret rotated**, and **Webhook delivery resent**.

## API keys

![The API keys part: Tenant ID with its copy control, a table of three keys with their prefix, scopes, when each was created and last used, and whether it is active or revoked, a Revoke button beside each active one, the note that the list shows up to 20 keys a page with Previous and Next, and the Create API key form with Name and the Catalog, Purchases, and Catalog changes scopes.](./api-keys-and-webhooks-api-keys.png)

A key calls the admin API for this tenant with nobody signed in. It reads and changes only what its scopes name, and only a key with **Catalog changes** changes anything.

### Creating a key

1. Under **Create API key**, enter a **Name** that says what the key is for, such as the system it is handed to, of up to 100 characters.
2. Choose its **Scopes**, at least one of:

   | Scope | What the key can do |
   | --- | --- |
   | **Catalog** | Read series, episodes, volumes, labels, genres, Authors, and Author roles |
   | **Purchases** | Read purchases, the tenant's or one reader's, with the email address of each buyer |
   | **Catalog changes** | Create and change series and episodes, add, replace, reorder, and delete an episode's pages, upload their cover images, set an episode's Authors, and schedule an episode, as [Changing the catalog with a key](#changing-the-catalog-with-a-key) describes |

   Choose only what the system needs: **Purchases** hands it every buyer's address, and **Catalog changes** lets it change what readers see. A scope does not include another: a system that changes the catalog and reads it back needs **Catalog** as well.

3. Choose **Create API key**.

The key is shown once, under **Your new API key**, with a control that copies it. Copy it now and store it where the system that uses it can read it: only a hash of it is kept, so it cannot be shown again, and leaving or reloading the page takes it off the screen. A key that was not copied is revoked and replaced with a new one.

The list then shows the key by its **Prefix**, `pbk_` and the twelve characters after it, which is the start of the key the system holds, and **Last used**, to the minute.

The list shows the newest keys first, revoked ones included, 20 to a page; **Next** moves to older keys and **Previous** back to newer ones.

### Making a request

A system sends the key as `Authorization: Bearer <key>` on the admin API, and names the tenant by the **Tenant ID** shown above the list, as in this request for the tenant's series:

```bash
curl <server>/rpc/publira.admin.v1.AdminSeriesService/ListSeries \
  -H "Authorization: Bearer pbk_…" \
  -H "Content-Type: application/json" \
  -d '{"tenant": {"tenantId": "<Tenant ID>"}}'
```

The edge in front of the install does not forward the admin API, so a key is used by a system that reaches `publira server` itself, on the network the web apps call it on. Ask the install's operator for that address.

The procedures and their fields are in the [admin API's definitions](https://github.com/publira/publira/tree/main/proto/publira/admin/v1). Software that shows the tenant's catalog to readers calls the public API instead, which takes no key; [APIs](../6-reference.md#apis) tells the two apart. A key is answered:

- **`unauthenticated`** when it is revoked or unknown, or the request names another tenant.
- **`permission_denied`** on a procedure none of its scopes admits, such as a write made with a key that has no **Catalog changes**.
- **`resource_exhausted`**, with `Retry-After`, past the install's limit on requests made with a key: 600 a minute and 100,000 a day, unless the operator set another.

### Changing the catalog with a key

A key with **Catalog changes** puts an episode in the way the console does, one procedure at a time: `CreateSeries` and `UpdateSeries` for the series, `CreateEpisode` for the episode, `UploadEpisodeImages` for its pages, a ZIP or ePub of them included, and `UpdateEpisodePublishSchedule` for its time. `UpdateEpisodeTitle`, `UpdateEpisodePricing`, `UpdateEpisodeLayout`, `ReplaceEpisodeImage`, `ReorderEpisodeImages`, `DeleteEpisodeImage`, `ReplaceEpisodeCredits`, `UploadSeriesEyeCatchImage`, `UploadSeriesEyeCatchAspectImage`, `DeleteSeriesEyeCatchImage`, `UploadEpisodeEyeCatchImage`, and `UploadEpisodeEyeCatchAspectImage` change the rest. Nothing else changes with a key: the tenant's settings, its members, its payments, its readers, and the decisions of [Review before publishing](./1-catalog/2-episodes.md#review-before-publishing) stay with a signed-in member.

Without `update_mask`, `UpdateSeries` writes the series' publication, tags, genres, and Authors on every request, even when the request holds no value for them, and refuses a request without a title. A request that sends only what it changes therefore takes the series off the site and clears its tags, genres, and Authors. A system that changes one thing, such as the synopsis, names the fields it sends in the request's `update_mask`, and the series keeps every field the mask does not name as it was.

`UploadSeriesEyeCatchImage` and `DeleteSeriesEyeCatchImage` replace and remove the series' cover image and leave everything else about the series as it is. A system that reads a series before saving it sends the `revision` that `GetSeries` answered as the request's `expected_revision`. When someone else has saved the series in between, `UpdateSeries` refuses the request with `failed_precondition` and the reason `SERIES_CHANGED` and writes nothing, rather than putting back what that other save changed.

Each change is recorded in [Audit logs](./3-setup/8-audit-log.md) as the console's are, with the key as its **Actor**: the key's name, its prefix, and **API key** in place of a role. Each counts towards the key's limit on requests like any other.

While **Require review before publishing** is on, a time a key saves submits the episode for review, as one an Editor saves does, and the episode is published only once a Tenant admin approves it. While it is on, a key cannot change a published episode's pages, title, price, layout, cover image, credits, or **Shown on** and **Sold on** either: a published episode is not reviewed again, so those changes are a Tenant admin's alone.

### Revoking a key

Choose **Revoke** beside the key, then **Revoke the key**. Every request made with it is refused from then on, and it stays in the list as **Revoked**. A revoked key cannot be used again.

To replace a key without a gap, create the new one, switch the system to it, and revoke the old one once **Last used** shows the old one has stopped being used.

## Webhook endpoints

![A saved endpoint, headed by its URL with Enabled beside it, the Send test event and Delete buttons, its signing secret's hint and when it was last updated, Rotate secret, and its own form: the URL, the eleven events with three of them chosen, the Enabled switch, and Save the endpoint.](./api-keys-and-webhooks-endpoint.png)

An endpoint is an https URL of the publisher's own that is sent a signed `POST` for each event it subscribes to. A tenant keeps up to five, and each one is a form of its own.

### Adding an endpoint

Under **Add an endpoint**:

1. Enter its **URL**: `https`, with a host name, and without a user name, a password, or a fragment, of up to 2048 characters. An `http` URL is refused.
2. Choose the **Events** it is sent, at least one, as [Events](#events) describes.
3. Leave **Enabled** on to start sending at once.
4. Choose **Add the endpoint**.

The endpoint's signing secret is shown once, under **The endpoint's signing secret**. Copy it now and give it to the receiver, which checks the signature of each delivery with it, as [Verifying a delivery](#verifying-a-delivery) describes. Afterwards the endpoint shows only its hint under **Signing secret**: `whsec_`, a mask, and the secret's last four characters.

A delivery is not sent to a host that resolves to an address that is not public, such as a private, loopback, link-local, or shared address, unless the install's operator has [allowed that address](../3-operations/12-security/index.md#webhooks-to-your-own-network), and never follows a redirect. Where the host resolves is checked at every delivery, so a URL that resolves somewhere else later is refused then.

### Changing, testing, and deleting an endpoint

- **Save the endpoint** saves the endpoint's own form: its URL, its events, and **Enabled**. An endpoint that is not enabled is sent nothing: the events that happen meanwhile are not owed to it, and a delivery still waiting when it was turned off is given up.
- **Send test event** sends the endpoint a `webhook.test` event, whether it is enabled or not and whatever it subscribes to. The test is listed under **Deliveries** with the others, which is how to check a new receiver before a real event reaches it.
- **Rotate secret**, then **Rotate the secret**, replaces the signing secret and shows the new one once, under **The new signing secret**. Every delivery is signed with the new secret from then on, the retries of earlier ones included, and a receiver that still checks with the old one refuses them. Update the receiver at once, and resend what it gave up meanwhile.
- **Delete**, then **Delete the endpoint**, deletes the endpoint and every delivery owed to it.

## Events

| Event | Sent when | `data` |
| --- | --- | --- |
| **Purchase completed** (`purchase.completed`) | A reader's purchase is recorded, whatever paid for it: a payment provider, an app store, the tenant's coins, or a promotion code that took the whole price off | The purchase |
| **Purchase refunded** (`purchase.refunded`) | A refund of a purchase is recorded, in part or in full. Each refund in part is an event of its own | The purchase as it stands after the refund |
| **Reader signed up** (`reader.signed_up`) | A reader's account is opened, with an address and a password or by signing in with Apple, Google, or Microsoft | The reader |
| **Subscription started** (`subscription.started`) | A subscription starts to be billed | The subscription |
| **Subscription ended** (`subscription.ended`) | A subscription stops being billed | The subscription |
| **Episode published** (`episode.published`) | An episode is published: when its scheduled time passes, or at once when it is created, scheduled, or approved with a time that has already passed, each of which sends one event whether or not its series is public yet; or its series is made public, when its **Publication date and time** is saved with a time that has already passed or a time saved ahead arrives, which sends one for each episode published in it. Each publication is an event of its own, so an episode taken back to a draft and published again is sent again, and so is every episode of a series taken off the site and made public again | The episode |
| **Episode unpublished** (`episode.unpublished`) | A published episode is taken off the site: its time under **Publishing settings** is emptied or moved to a time still ahead, or it is deleted with [**Delete this episode**](./1-catalog/2-episodes.md#deleting-an-episode), each of which sends one event whether or not its series is public, or its series' **Publication date and time** is emptied or moved ahead, which sends one for each episode published in it. A draft or a scheduled episode that is deleted is not sent. Each withdrawal is an event of its own, so an episode published again and taken off again is sent again | The withdrawn episode |
| **Comment posted** (`comment.posted`) | A reader's comment appears on an episode: when it is posted where comments are set to **Publish straight away**, or when a moderator approves it under **Comments** where they are set to **Publish after approval**. Each comment is sent once, when it first appears, so one removed and restored is not sent again, and one removed or deleted by its commenter before it is approved is not sent | The comment |
| **Contact message received** (`contact_message.received`) | A reader writes to the tenant: they send a message through the contact form, or their reply to an answer is recorded under **Answers and replies**, which happens once the **Inbound email** section is **Ready** ([When the reader writes back](./2-readers/3-contact-messages.md#when-the-reader-writes-back)). Each message and each reply is sent once | The contact message |
| **Coin pack purchased** (`coin_pack.purchased`) | A reader's purchase of a coin pack is recorded, paid through a payment provider or an app store. Each purchase is sent once, beside the **Purchase completed** that every purchase sends | The coin pack purchase |
| **Tip received** (`tip.received`) | A reader's [tip](./4-selling-episodes.md#tips) to the Authors of an episode is recorded, paid through a payment provider or an app store. Each tip is sent once, beside the **Purchase completed** that every purchase sends | The tip |
| **Test event** (`webhook.test`) | **Send test event** is chosen | Empty |

### The body

Every delivery is a JSON object:

```json
{
  "id": "evt_…",
  "type": "purchase.completed",
  "created_at": "2026-11-02T06:20:00Z",
  "tenant_id": "<the tenant's public ID>",
  "data": {}
}
```

`id` is the event's ID. It is the same for every endpoint the event goes to and for every attempt, so a receiver keeps it and drops an event it has already handled: an event can arrive more than once, when the answer to an earlier attempt was lost. `type` is the event's name above, and `created_at` is when it happened.

`data` names records by the IDs the admin API answers them by, never by an ID of the database's own:

| Object | Fields |
| --- | --- |
| The purchase | `purchase_id`, which `GetPurchase` takes; `kind`: `purchase`, `rental`, or `tip`; `item`: `episode`, `volume`, `series_bundle`, or `coin_pack`, with `series_public_id`, `episode_public_id`, and `volume_public_id` where they apply; `reader_public_id` and `reader_email`, both empty once the reader has deleted their account; `price`, what the reader paid, and `list_price`, before a promotion code's discount, both in the currency's minor unit, with `currency`; `refunded_amount`; `purchased_at`, `expires_at`, and `refunded_at`; `provider`, the payment provider or `coins`, and `store`, `app_store` or `google_play`, both empty for a purchase a promotion code granted; and `test` |
| The coin pack purchase | `purchase_id`, the same purchase **Purchase completed** names, which `GetPurchase` takes; `coin_pack_public_id`; `coins` and `bonus_coins`, what the purchase granted, as the reader was shown them when they started to pay, however the pack has been edited since; `price`, what the reader paid, in the currency's minor unit, with `currency`; `reader_public_id`, empty once the reader has deleted their account; `purchased_at`; `provider`, the payment provider, or `store`, `app_store` or `google_play`; and `test` |
| The tip | `purchase_id`, the same purchase **Purchase completed** names, which `GetPurchase` takes; `episode_public_id` and `series_public_id`; `price`, what the reader paid, in the currency's minor unit, with `currency`; `creator_public_ids`, the public ids of the Authors the episode credits as the tip is recorded, each once and in the order of their credits, and an empty list for an episode that credits no one; `reader_public_id`, empty once the reader has deleted their account; `purchased_at`; `provider`, the payment provider, or `store`, `app_store` or `google_play`; and `test` |
| The reader | `reader_public_id`, `email`, `name`, `email_verified`, false until the reader confirms the address, and `signed_up_at` |
| The episode | `episode_public_id` and `series_public_id`; `title`, in the tenant's default language; `published_at`; and `published`: `episode` when the episode itself was published, `series` when its series was made public |
| The withdrawn episode | `episode_public_id` and `series_public_id`; and `withdrawn`: `episode` when the episode itself was taken off the site, `series` when its series was, and `deleted` when the episode was deleted |
| The comment | `comment_public_id`, `episode_public_id`, and `series_public_id`; `body`; `author_public_id` and `author_name`, the commenter's public ID and display name, never their address; and `published_at`, when it appeared |
| The contact message | `message_public_id`; `subject`, empty when the reader gave none, and on a reply the subject of the message it replies to; `body`, what the reader wrote; `reply`, false for the message sent through the form and true for a reply; `reader_public_id` and `reader_name`, the public ID and display name of the account that sent the message, both empty when the reader was not signed in or has deleted their account since; and `received_at`. Never the address the reader asked to be answered at |
| The subscription | `plan_public_id` and `plan_name`; `reader_public_id` and `reader_email`, both empty once the reader has deleted their account; `provider`: `stripe`, `app_store`, or `google_play`; `status`; `current_period_end` and `cancel_at_period_end`; `started_at`; and `test` |

Every delivery also carries these headers:

| Header                | Value                                               |
| --------------------- | --------------------------------------------------- |
| `X-Publira-Event`     | The event's name                                    |
| `X-Publira-Delivery`  | The delivery's ID, the same for every attempt of it |
| `X-Publira-Signature` | The signature, as below                             |
| `Content-Type`        | `application/json`                                  |
| `User-Agent`          | `Publira-Webhooks/` and the install's version       |

## Verifying a delivery

`X-Publira-Signature` is `t=<unix seconds>,v1=<hex>`, where the hex is the HMAC-SHA256, under the endpoint's signing secret, of the timestamp, a full stop, and the body exactly as it was received. A receiver recomputes it and refuses a delivery whose signature differs, or whose timestamp is more than a few minutes from its own clock, which a replayed one's is:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

// body is the raw request body, before any JSON parsing.
const verify = (secret, header, body, toleranceSeconds = 300) => {
  const parts = new Map(header.split(",").map((part) => part.split("=")));
  const timestamp = Number(parts.get("t"));
  const signature = Buffer.from(parts.get("v1") ?? "", "hex");
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest();

  return (
    Math.abs(Date.now() / 1000 - timestamp) <= toleranceSeconds &&
    signature.length === expected.length &&
    timingSafeEqual(signature, expected)
  );
};
```

Answer a delivery the receiver has accepted with a `2xx` status, and do the work it asks for afterwards: an answer that takes longer than ten seconds counts as no answer.

## Retries and resending

![Deliveries, filtered to All, listing four deliveries newest first: a delivered purchase, a failed refund at its third attempt with HTTP 503, a dead sign-up after 20 attempts with no response and a Resend button, and a delivered test event.](./api-keys-and-webhooks-deliveries.png)

How a delivery goes depends on the endpoint's answer:

- **`2xx`**: it is **Delivered**.
- **Any other `4xx` but `408` and `429`**: the receiver will not take it however often it is sent, and it is given up at once.
- **Anything else**, `3xx`, `408`, `429`, and `5xx` included, a timeout, or no answer: it is **Failed** and tried again, waiting twice as long after each attempt, from a second up to an hour. After 20 attempts in all, about eight hours after the first, it is given up.

A delivery given up is **Dead**. **Deliveries** lists every delivery, newest first, and **Failed** and **Dead** narrow the list to those: each with when it was created, the event, the endpoint, how many attempts were made, its status, and the endpoint's last answer or why there was none.

**Resend** beside a dead delivery sends it again, with the same body and event ID, and with 20 attempts of its own. Its **Attempts** keep counting from where they were. Fix what made the receiver refuse it first, or the resend is given up the same way.

A delivery is deleted 30 days after it was delivered or given up, so a dead one can be resent until then; one still being tried is kept until it is settled. A delivery whose event names a reader, such as a purchase, a sign-up, a subscription, a comment, or a contact message, is deleted with that reader's account. An event about a reader who deletes their account before it is delivered is therefore not sent. Whatever the publisher has to keep of an event, its receiver keeps.
