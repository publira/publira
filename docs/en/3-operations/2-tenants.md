---
title: Tenants
description: Create a tenant, choose its domain, console host, and image host, change them later, and suspend or delete a tenant.
published: 2026-10-06
updated: 2027-01-02
---

Each publisher an install serves is a tenant, with a public site on its own domain and a console on a second host name. `publiractl setup` created the first one. This page adds the next, and covers what can be changed about a tenant afterwards.

Every `publiractl` command here is shown bare; run it the way [The Platform Console and publiractl](./1-platform-console.md#choosing-between-them) describes, with `PUBLIRA_PLATFORM_DB_URL` set to the `publira_platform` connection. Its full list of flags is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#tenant).

## Before you create a tenant

Decide these first, since the tenant is served on its host names from the moment it exists:

- **Its domain**, the host its public site is served on, such as `comics.example.com`.
- **Its console host**, the host its staff sign in on. Unless you give it one of its own, it is `admin.` followed by the domain, such as `admin.comics.example.com`.
- **Its image host**, only if its site's images are to be served on a host name of their own, such as `images.comics.example.com`, as [An image host](#an-image-host) describes. Without one, they are served on its domain.
- **Its default language**, which its site and console start in. The Platform Console's form starts on the platform's default language, and `publiractl tenant create` has you name one. Its administrators can change it later from the tenant console.
- **The languages its site offers** readers, the default language among them. Left as it is, the site offers its default language alone. Its administrators can change these later too.
- **Its first administrator**, and how they get access: an invitation mailed to them, or an account you create with a password. [A tenant's staff](./3-tenant-staff.md) compares the two.

Write each host name alone and in lowercase: no `https://`, no path, and no trailing `/`. Each host name belongs to one tenant, as its domain, its console host, or its image host, never two of them: the proxy sends a host name to one place, so a name used twice would leave one of the two unreachable. Publira refuses a domain, console host, or image host that another tenant already uses as any of the three, the `admin.<domain>` a console is given by default included, a console host equal to the tenant's own domain, and an image host equal to the tenant's own domain or console host. When the `admin.<domain>` a tenant would be given is already taken, give it an admin domain of its own.

Then make its host names reach the install, in the order [Adding a tenant](../2-deployments/4-edge/index.md#adding-a-tenant) gives: DNS, certificates, and the edge's routing. You can do this before or after creating the tenant, but its staff cannot open the console until it is done.

### A console host on a domain of its own

The console host does not have to be under the tenant's domain: a site on `example.com` can have its console on `admin.example.net`, given with **Admin domain** or `--admin-domain` below. When you can register a second domain for it, that is the safer choice. Every certificate a public certificate authority issues is published in the Certificate Transparency logs, which services such as crt.sh let anyone search by domain, so a console host under the site's domain is listed beside the site from the moment its certificate is issued, whatever it is named. A wildcard certificate keeps the name out of the logs, but `admin.<domain>` is the first name anyone tries. A console host on another registrable domain, with a certificate that names none of the site's hosts, is not linked to the site that way. The console still asks its staff to sign in, so what this keeps out of sight is its sign-in page. `admin.<domain>` stays the default, and works as it is.

Choose it before staff register passkeys: a passkey is bound to the console's host, so moving the console to another host later leaves the passkeys already registered unusable, as [Multi-factor authentication](./12-security/2-multi-factor-authentication.md#tenant-staff) describes.

The edge can go further and accept the console host only from your staff's IP addresses; the [sample configurations](../2-deployments/4-edge/1-sample-configurations.md) do not do this for you. That covers the console's pages. Its APIs need no such rule: the console calls them over the private network, and an edge configured as [Only the public API goes through the edge](../2-deployments/4-edge/index.md#only-the-public-api-goes-through-the-edge) describes forwards them on no host.

### An image host

A tenant's site images are served on its domain, through the same edge as its pages. An image host serves them on a host name of their own instead, such as `images.comics.example.com`, which lets them reach Publira through a load balancer or a CDN of their own, apart from the pages and the public API, as [Serving the images and the public API apart](../2-deployments/7-scaling-out.md#serving-the-images-and-the-public-api-apart) describes. A tenant that needs no such thing needs no image host.

Once a tenant has one, the public API gives the addresses of its site's images on that host, and Publira answers that host for the tenant's site images and nothing else: its pages, the API, and the console are not served there. The tenant's site and its mobile app load their images from it; the tenant console keeps loading its images on the console host.

The image host has to reach the install like the tenant's other host names: in DNS, with a certificate, and with `/images` on it routed to `publira server`, as [A tenant's image host](../2-deployments/4-edge/index.md#a-tenants-image-host) describes. The sample configurations route it once it is in `PUBLIRA_EDGE_IMAGE_HOSTS`. Have it ready before you set it, since the site loads its images from it from then on.

Setting, changing, or clearing it later is a move like any other host name's, as [Moving a tenant to another host name](#moving-a-tenant-to-another-host-name) describes: a page the site prepared before the change links its images on the previous host until `publira worker` has told the web apps about the change, so keep the previous host serving until then.

## Creating a tenant

### From the Platform Console

Choose **Create tenant** under **Tenants** in the sidebar, and fill in:

- **Tenant name**: the publisher's name, which the invitations and the rest of the tenant's mail call it by.
- **Domain**: the domain you chose.
- **Admin domain**: the console host, only when it is not `admin.<domain>`. Left empty, the console is served on `admin.<domain>`, as the line under the field shows.
- **Image host**: the host the tenant's site images are served on, only when they are not served on its domain. Left empty, they are served on the domain, as the line under the field shows.
- **Default language**: the language the tenant's site and console start in. The field starts on the platform's default language, which is set under [**General**](./9-platform-policies.md#platform-defaults).
- **Languages offered**: a box for each language, ticked for each one the tenant's site offers. The default language's box is always ticked and cannot be cleared, and the rest start cleared. Choosing another default language clears the box of the one before it, unless you had ticked it yourself.
- **Initial admin emails (optional, multiple allowed)**: the addresses to invite as the tenant's administrators, separated by commas or line breaks. Each one is mailed an invitation as soon as the tenant is created.

![The Create tenant form: Tenant name, Domain with the notes on domain settings, Admin domain and Image host with the line under each, Default language, Languages offered with the default's box ticked, Initial admin emails, and Create.](./tenants-create-tenant.png)

**Create** creates the tenant and opens its page. Its time zone is the platform's default, which its administrators can change from the tenant console.

### From publiractl

```bash
publiractl tenant create \
  --name "Example Comics" \
  --domain comics.example.com \
  --default-locale en \
  --supported-locale en \
  --supported-locale ja \
  --initial-admin-email owner@comics.example.com
```

`--supported-locale` names a language the tenant's site offers, and can be repeated; the default language has to be one of them. Left out, the site offers its default language alone. `--admin-domain` gives the console a host of its own, `--image-domain` gives the site's images one, and `--timezone` an IANA time zone other than the platform's default. `--initial-admin-email` can be repeated, and each address is invited as it would be from the Platform Console.

### After creating it

The invitations are mailed by `publira worker`, which has to be running, with the platform's SMTP settings saved. An install that sends no mail gives the tenant its first administrator with `publiractl tenant admin create` instead, as [A tenant's staff](./3-tenant-staff.md#creating-an-account-without-mail) describes.

Once an administrator has signed in, the rest of the tenant's setup — its site, branding, payments, and other staff — is done from its console.

## Finding a tenant

The other `publiractl` commands take the tenant they act on as `--tenant`, by its domain or its public ID. `publiractl tenant list` prints both, with each tenant's name, status, and the date it was created, newest first:

```bash
publiractl tenant list --domain comics
```

`--name` keeps the tenants whose name contains the text you give, and `--domain` those whose domain does, in any letter case. Given both, it prints the tenants that match the two. Given neither, it prints every tenant. `--domain` looks at the domain a site is served on, not at its console host or its image host.

A script reads the list with `--format json`, which prints an array with one object per tenant: `public_id`, `name`, `status`, `domain`, `admin_domain`, `image_domain`, `timezone`, `default_locale`, `supported_locales`, and `created_at`. `admin_domain` and `image_domain` are `null` for a tenant with no console host or image host of its own. When nothing matches, the array is empty and the command still succeeds, so a script that needs one tenant checks how many it got:

```bash
publiractl tenant list --domain comics.example.com --format json |
  jq -r 'if length == 1 then .[0].public_id else error("expected one tenant, got \(length)") end'
```

## Changing a tenant

A tenant's name, domain, console host, and image host can be changed after it is created. Its languages and time zone belong to its administrators, who change them from the tenant console.

### From the Platform Console

Open the tenant from **Tenants**. **Profile** changes its **Tenant name**, and **Domain settings** changes its **Domain**, **Admin domain**, and **Image host**. Emptying **Admin domain** moves the console back to `admin.<domain>`, and emptying **Image host** serves the site's images on the domain again.

![A tenant's page: Profile with Tenant name, when it was created, its status, and Save, and Domain settings with its notes, Domain, Admin domain and Image host with the line under each, and Save.](./tenants-profile-domain.png)

### From publiractl

```bash
publiractl tenant update --tenant comics.example.com --name "Example Comics Ltd."
```

`--tenant` names the tenant by its domain or its public ID. Each of `--name`, `--domain`, `--admin-domain`, and `--image-domain` replaces only that value and keeps the rest, `--admin-domain ""` moves the console back to `admin.<domain>`, and `--image-domain ""` serves the site's images on its domain again. `publiractl tenant show --tenant comics.example.com` prints the tenant as it is now.

### Moving a tenant to another host name

The site stops answering on its old domain, and its pages link to the new one, as soon as `publira worker` has told the web apps about the change; a worker without `PUBLIRA_REVALIDATE_TOKEN` cannot, as [The outbox](./10-scheduled-jobs.md#the-outbox-mail-push-and-cache-revalidation) describes, and the old domain then keeps answering for up to five minutes. The new domain answers at once, unless someone opened it before the change: the site remembers a host name that belonged to no tenant for up to five minutes. The console keeps every host name it has looked up for up to five minutes, so a new console host takes that long to answer, and the old one keeps answering until then.

Follow the order in [Adding a tenant](../2-deployments/4-edge/index.md#adding-a-tenant): put the new name in DNS, the certificates, and the routing before the change, and take the old one out once the change has taken effect. A tenant with no admin domain of its own has its console on `admin.<domain>`, so moving its domain moves its console too, and both new names have to be ready.

Moving the domain also moves everything built on it:

- Readers and staff are signed in on one host name, so they sign in again on the new one.
- Staff passkeys belong to the console's host, so a move that changes it — a new admin domain, or a new domain for a tenant whose console is on `admin.<domain>` — leaves them unusable, as [Multi-factor authentication](./12-security/2-multi-factor-authentication.md#tenant-staff) describes.
- The tenant's mobile app is built for one host, and opens links only on that host. Build and submit it again with the new host in its [app manifest](../5-mobile-app/1-app-manifest.md).
- The **Webhook URL** the tenant console shows for payments, and the return URLs it shows for sign-in with Apple, Google, and Microsoft, are on the domain. Register the new ones with each provider. The **Callback URL** staff sign in to the console through with [Google or Microsoft](../4-console/7-sign-in.md#signing-in-to-the-console) is on the console's host, so register it again when that changes.
- Mail sent before the change links to the old host.

## Suspending a tenant

**Suspend** on a tenant's page in the Platform Console, or `publiractl tenant suspend --tenant comics.example.com`, marks the tenant **Suspended**. **Resume**, or `publiractl tenant resume`, marks it active again. In the Platform Console, **Suspend** opens a dialog that says what stops, and suspends the tenant once **Suspend** in it is chosen, while **Resume** takes effect as soon as it is pressed. When either is refused, the reason is shown under the button and the tenant stays as it was. Either way the change is recorded in **Audit logs**, and the dashboard counts the tenant among its **Suspended tenants**.

![The top of an active tenant's page: Back to list, View audit logs, and Suspend.](./tenants-suspend.png)

![A suspended tenant's page: Resume in place of Suspend, Delete tenant beside it, and Suspended as its status under Profile.](./tenants-suspended.png)

![The dashboard's tenant counts: Total tenants, Active tenants, Suspended tenants, and Pending users.](./tenants-dashboard-counts.png)

Suspension stops serving the tenant, and changes nothing else about it:

- Its site, its app, and its console stop working. The API refuses every request for the tenant, signing in included, and its images are no longer served. Images a reader's browser, or a cache in front of Publira, already holds stay visible for up to an hour, which is how long Publira lets them be kept.
- Readers see that the site is unavailable, and nothing more. Every page of the site answers with one saying so, with the status `503`, which tells search engines that the site is away for a while rather than gone. The app shows the same in place of every screen, with **Retry**, and opens again once the tenant is resumed and the reader taps it or comes back to the app.
- Staff see that the console is unavailable because the site is suspended, on every page of the console, its sign-in page included. Nothing on it names an internal detail.
- The web apps keep the host names they have looked up for up to five minutes. For that long after the suspension, a page they had already prepared can still be shown, and any other shows the apps' error page in place of the pages above.
- The notifications its payment providers and its inbound mail provider send are refused as well. Each provider retries a refused notification on its own schedule, so one it is still retrying when the tenant is resumed is processed then, and one it has given up on is not.
- Readers and staff stay signed in. Their sessions are not honoured while the tenant is suspended, and work again once it is resumed.
- Mail and push notifications to its readers and staff are not sent, and are not kept to send later: what they link to is unavailable, and by the time the tenant is resumed they would be out of date. An invitation to administer the tenant, which you send from the Platform Console or `publiractl`, is the exception and goes out; its link works once the tenant is resumed, and **Resend** issues a new one if it has expired by then.
- Its scheduled publications, free reading periods, royalty closing, and the rest of its scheduled work carry on, so a resumed tenant is where its own schedule would have put it.
- Its details, members, and invitations can still be changed from the Platform Console and `publiractl`, as [A tenant's staff](./3-tenant-staff.md) describes.

Nothing about the tenant is deleted or changed by suspending it or resuming it, and resuming it serves it again at once, with nothing else to do.

## Deleting a tenant

A suspended tenant can be deleted, which erases everything the install keeps for it: its series, episodes, and images, its readers with their purchases and coins, its staff, its settings, and its own audit log. It cannot be undone, and only a **Super admin** can do it.

An active tenant cannot be deleted, so suspend it first and leave it suspended for as long as you want its readers and staff to be refused before anything is erased. Once it is deleted it can no longer be resumed.

Nothing outside the install is told. A subscription a reader holds with the tenant's payment provider or app store goes on renewing there, and nothing is refunded: a refund the publisher owes is theirs to make with that provider before the tenant is deleted.

### From the Platform Console

Open the suspended tenant from **Tenants**. **Delete tenant**, beside **Resume**, opens a dialog that says what is erased and asks for the tenant's name. Type it exactly as it is saved; the dialog's **Delete tenant** stays unavailable until the two match. An Operator or an Auditor is not shown the button.

![The Delete tenant dialog: what is erased, that nothing outside Publira is told, the tenant's name typed under Type the tenant's name to confirm, Cancel, and Delete tenant.](./tenants-delete.png)

From then on the tenant is shown as **Deleting** in the list and on its page, which says it is being deleted and lets nothing on it be changed: **Resume** and the **Save** buttons are unavailable.

### From publiractl

```bash
publiractl tenant delete --tenant comics.example.com --name "Example Comics"
```

`--name` has to be the tenant's name exactly, which is how the command confirms which tenant it is deleting. `publiractl tenant show` prints the tenant as `deleting` until it is erased.

### What happens next

`publira worker` erases the tenant within a minute: its rows in every table, its objects in the bucket, its documents in the search engine's index, and the converted images and rate limit counters it left in Valkey, and then the tenant itself. Until then it is refused like a suspended tenant. Once it is erased its host names belong to no tenant, and can be taken out of DNS, the certificates, and the edge's routing, or given to another tenant.

The tenant then leaves the list. The Platform Console keeps a list it has read for up to a minute, so a reload can still show the tenant as **Deleting** for that long. Every operator gets a notification titled "A tenant was deleted" under **Notifications**, and **Audit logs** keeps an entry of the request and one of the deletion, with the tenant's name, domain, and console host.

A tenant that stays **Deleting** is one the worker could not finish erasing; [Other scheduled jobs](./10-scheduled-jobs.md#other-scheduled-jobs) says what happens then.
