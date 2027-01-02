---
title: Email
description: Set the SMTP account the install sends mail through, let a tenant send through its own, and control what the mail looks like and where its links lead.
published: 2026-10-06
updated: 2027-01-02
---

The install sends mail for its readers, for each tenant's staff, and for the Platform Console's operators. All of it is sent by `publira worker`, through an SMTP server you provide: `publiractl setup` saved the platform's SMTP account, and a tenant can save one of its own. This page covers both, how to test them, and the settings that decide how a mail looks and where its links go.

Every `publiractl` command here is shown bare; run it the way [The Platform Console and publiractl](./1-platform-console.md#choosing-between-them) describes, with `PUBLIRA_PLATFORM_DB_URL` set to the `publira_platform` connection and the same `PUBLIRA_SECRET_ENCRYPTION_KEYS` and `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID` the processes run with. Every flag is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#smtp).

## The mail the install sends

| To | Mail |
| --- | --- |
| A tenant's readers | The link that confirms a new account's address; password reset, and the notice that the password changed; confirming a new email address, and the notice to the old one that it changed; the notice that their multi-factor authentication was turned on or off, or removed by staff, or that their recovery codes were regenerated; the notice that someone tried to sign up with an address that already has an account; the notice that they deleted their account; a staff member's answer to a contact message; a new episode of a series or by an author they follow, an announcement the tenant posted, and the approval of their comment |
| A tenant's staff | The invitation to join the staff, whatever the role; password reset, and the notice that the password changed; confirming a new email address, and the notice to the old one; the notice that the authenticator app was turned on or off, a passkey was added or removed, the recovery codes were regenerated, or someone else removed their multi-factor authentication; a new contact message from a reader; the comment an episode they submitted for review was returned with |
| Platform operators | Password reset, and the notice that the password changed; confirming a new email address, and the notice to the old one; the notice that the authenticator app was turned on or off, or the recovery codes were regenerated |

Each mail is written in the tenant's default language, or for an operator in the platform's.

The last three reach a reader the way their notification preferences choose: each kind of notification has its own email setting, on unless the reader turned it off, and only a confirmed address receives one. An announcement the tenant sends to everyone is mailed to every reader with a confirmed address whatever their settings, so a tenant with many readers sends that many mails at once through its SMTP account. Each of these mails names, in its `List-Unsubscribe` header, a link of its own on the tenant's site that turns that kind of mail off for that reader, and offers it as a one-click unsubscribe (`List-Unsubscribe-Post`, [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058)): the reader's mail app can stop the mail from beside the sender, without the reader signing in. A reader who opens the link in a browser instead is asked on the site to confirm before anything is turned off, because mail scanners and link previews follow links too. An announcement sent to everyone names none, since no setting stops it. A worker hosting the `outbox` queue requires the same `PUBLIRA_AUTH_JWT_SECRET` as `publira server` to sign these links. A link works for a year after the mail was sent or until that key is replaced. RFC 8058 has a mail app offer the one click only for a mail whose DKIM signature covers both headers, so have the SMTP server sign the mail it relays with DKIM.

The worker queues every mail and retries one it could not send, waiting twice as long after each failure: one second, then two, then four, up to an hour between attempts. After the sixteenth failed attempt, about four hours after the first, it gives the mail up, and the worker does not send it again on its own. An outage of the SMTP server longer than that, or of `email-renderer` once it is on, therefore stops the mail queued during it rather than only delaying it. `PUBLIRA_OUTBOX_MAX_ATTEMPTS` on `publira worker` sets the number of attempts; each one past the sixteenth adds an hour. Mail that only a change of settings can send is not given up: while the SMTP settings it goes through are not saved, or hold a password no key in `PUBLIRA_SECRET_ENCRYPTION_KEYS` opens, the worker looks at it again every ten minutes without spending an attempt, and sends it once the settings are put right.

A mail its address can never receive is not retried for that address, and not counted as given up. When the SMTP server refuses the address for good, with a `5xx` reply such as `550` for a mailbox that does not exist, or the address is not an email address at all, the worker logs a warning and drops that mail. A notification goes further: the worker records the address as one that does not take mail, and mails that reader no notification again, neither on a retry of the same one nor for a later one. The record is cleared when the reader follows a password reset link mailed to that address, or changes to another address. Every other mail to that reader, such as a password reset, is still sent. A mail provider that takes every mail and finds out about the mailbox afterwards refuses nothing here, and reports it later instead, as [Bounce and complaint reports](#bounce-and-complaint-reports) describes. The mail telling a tenant's staff about a new contact message does not stop at such an address: the worker goes on to try every other Tenant admin, and an attempt repeated after it failed for one of them does not mail the others a second time. The one exception is an admin whose mail the SMTP server accepted just as the worker failed to record that it had: the worker cannot tell that mail from one never sent, so it sends it again. A refusal the server marks as temporary, a `4xx` reply such as `452` for a full mailbox, is retried like any other failure.

Each mail given up on is logged by the worker as `outbox event dead`, and counted in the `publira.outbox.events.dead` metric when the worker exports OpenTelemetry metrics, so alert on either. Once the SMTP server is back, `publiractl outbox requeue` sends those mails again, as [Seeing what was given up](./10-scheduled-jobs.md#seeing-what-was-given-up) describes. A password reset, a confirmation mail, and an administrator invitation cannot be sent again, because the mail no longer holds its link: a reader asks for a new password reset or confirmation mail, and an administrator invitation is resent, as [A tenant's staff](./3-tenant-staff.md) describes. Nor can the notice that someone tried to sign up with an address that already has an account, because the mail no longer holds the address it was sent to; it asks nothing of the reader, so nothing takes its place.

An install with no worker running sends no mail at all.

## Which SMTP account sends it

| Mail | Sent through |
| --- | --- |
| A tenant's mail, to its readers and its staff | The tenant's own SMTP account if it saved one and turned it on, and the platform's otherwise |
| The Platform Console's mail | The platform's SMTP account, always |

The platform's account is required: without it, no operator can reset a password, and every tenant without an account of its own sends nothing. A tenant's own account is optional, for a publisher who wants its mail to come from its own domain and its own provider.

## The platform's SMTP account

| Setting | `publiractl smtp set` | Platform Console |
| --- | --- | --- |
| The SMTP server | `--host`, `--port` | **Host**, **Port** |
| How the connection is encrypted | `--encryption`: `tls`, `starttls`, or `none` | **Encryption**: **TLS**, **STARTTLS**, or **None** |
| The user to sign in as | `--username` | **Username** |
| Its password | `--password-file`, `--password-stdin`, a masked prompt, or, where the platform sets secrets only as environment variables, `--password-env` | **Password** |
| The address mail is sent from | `--from-address` | **From address** |
| The address replies go to, when it is not the sender's | `--reply-to` | **Reply-to address (optional)** |

![Email settings: Host, Port, Username, Password, Encryption, From address, Reply-to address (optional), Test connection, and Save.](./email-smtp-settings.png)

Use the values your mail provider gives for SMTP submission. Port 587 is almost always STARTTLS and port 465 TLS from the start. Choose **None** only for a relay on your own private network that takes no credentials: a username is refused beside **None**, since its password would cross the network unencrypted.

Leave the username empty for a relay that takes mail without signing in; the worker then sends without authenticating, and no password is kept. The password is stored encrypted with the install's encryption keys, so `publira worker` has to run with the same keys that saved it.

The from address has to be one your provider lets that account send as, and your domain should publish the SPF and DKIM records the provider asks for. Otherwise much of the mail ends up in spam, or is refused by the reader's mail server.

### Testing the account

A test sends one short message through the account and reports whether the server took it.

- In the Platform Console, **Test connection** under **Email** opens **SMTP connection test**, which sends with the values in the form, before they are saved, to you with **Send to me** or to another **Recipient email address**. It sends from `publira server`. The saved password is sent only to the server it was saved for, so to test another host, port, username, or encryption, choose **Change** beside **Password** and enter it again.
- `publiractl smtp test --to operator@example.com` sends with the settings already saved, from wherever `publiractl` runs, and exits `1` when the server refuses it.

![The SMTP connection test dialog: Send to me, ticked, Close, and Send test.](./email-connection-test.png)

A server that took the test message may still deliver it to spam; check the inbox it went to. And since the test is sent by `publira server` or `publiractl`, while real mail is sent by `publira worker`, make sure the worker can reach the SMTP server too.

### Changing it

In the Platform Console, choose **Email** under **Services** in the sidebar, change the values, and choose **Save**. A saved password is kept until you enter another after **Change**, or choose **Remove**, and only for the server it was saved for: to save another host, port, username, or encryption, choose **Change** and enter the password again. Saving the field empty after **Change** keeps it. An Operator or a Super admin can save; an Auditor sees the screen read-only.

![Username and Password with a password saved: the password is hidden, with Change and Remove under it.](./email-saved-password.png)

From `publiractl`:

```bash
publiractl smtp set \
  --host smtp.example.com --port 587 --encryption starttls \
  --username mailer --password-file /run/secrets/smtp-password \
  --from-address no-reply@example.com
publiractl smtp test --to operator@example.com
publiractl smtp show
```

`smtp set` saves the flags it is given over the saved settings and keeps every other one, so name only what changes. An empty value clears its setting: `--reply-to ""` sends replies to the sender again, and `--username ""` sends without signing in and removes the saved password. While the host, port, username, and encryption stay as they were saved, it keeps the saved password when none is given; with any other, it is refused until the password is given. When the settings were saved by someone else after `smtp set` read them, it saves nothing and says so; run it again to apply your flags over theirs.

The worker reads the settings for every mail it sends, so a save applies to the next mail, with no restart. Each save and each test is recorded in **Audit logs**.

### Bounce and complaint reports

Amazon SES, SendGrid, and Mailgun take a mail first and deliver it afterwards, so they find out that a mailbox does not exist only once the SMTP server has already accepted the mail. Each of them can report such a bounce to a URL, and a reader who marks a mail as spam as well. Turn the reports on when the platform's account is with one of the three: a sender that keeps mailing such addresses loses its reputation, and in the end its account.

Once they are on, a report about a notification stops the notifications mailed to the reader that mail was sent to, and to nobody else. When readers of several tenants share an address, the others go on being mailed.

| The report | Notifications are mailed again once the reader |
| --- | --- |
| The mail bounced for good | Follows a password reset link mailed to that address, or changes to another address |
| The reader marked the mail as spam | Changes to another address |

Every other mail to that reader, such as a password reset, is still sent. A bounce that may pass, such as a full mailbox, changes nothing, and neither does a report about a mail sent more than 30 days ago. Mail that went out through a tenant's own SMTP account is not covered: only the provider that delivered a mail can report on it, and these settings are for the platform's.

The settings are in the Platform Console, in **Bounce and complaint reports** under **Services** › **Email**. Choose the **Mail provider**, tick **Enable** beside **Act on the reports**, enter the credentials that provider's reports are checked with, and choose **Save**. **Webhook URL** is the address to register with the provider, which the sections below take one at a time.

![Bounce and complaint reports with Amazon SES chosen: Mail provider, Act on the reports, Webhook token, SNS topic ARN, Webhook URL, and Save.](./email-bounce-reports.png)

The provider posts from the internet to the Platform Console's host. When only your operators' network reaches that host, let requests to `/api/v1/webhook/mail-events/` through from any address, as [Webhooks](../2-deployments/4-edge/index.md#webhooks) describes. The path needs no sign-in, and a report that does not carry the saved credentials is refused.

A saved secret is shown only by its first and last characters; **Change** replaces it. Saving with another provider deletes the credentials of the one before. An Operator or a Super admin can save, and each save is recorded in **Audit logs**.

#### Amazon SES

1. In Amazon SNS, create a standard topic, such as `publira-mail-events`, in the region SES sends from.
2. In Amazon SES, open the identity the from address belongs to, and choose that topic for both **Bounce feedback** and **Complaint feedback**, with **Include original email headers** on for each. Publira finds the reader by a header of the mail, so a report without the headers does nothing.
3. In the Platform Console, choose **Amazon SES** and tick **Enable**. Make up a random string of at least 32 characters, such as with `openssl rand -hex 32`, enter it as **Webhook token**, enter the topic's ARN as **SNS topic ARN**, and choose **Save**.
4. In SNS, create a subscription to the topic with the protocol **HTTPS** and the **Webhook URL** as its endpoint, the token in place of `<token>`. Leave **Enable raw message delivery** cleared. The subscription turns **Confirmed** within a minute; if it stays **Pending confirmation**, check the token and the topic, save, and choose **Request confirmation** on it.

#### SendGrid

1. In the Platform Console, choose **SendGrid** and copy the **Webhook URL**.
2. In SendGrid, create an Event Webhook that posts **Bounced** and **Spam Reports** to that URL, turn on its signature verification, and copy the verification key it shows.
3. In the Platform Console, enter the key as **Verification key**, tick **Enable**, and choose **Save**.

#### Mailgun

1. In Mailgun, copy the **HTTP webhook signing key** from **API Security** in the settings. For a domain on a subaccount, the subaccount's key and the primary account's both work.
2. In the Platform Console, choose **Mailgun**, enter the key as **HTTP webhook signing key**, tick **Enable**, and choose **Save**.
3. In Mailgun, add the **Webhook URL** to the sending domain as the webhook for **Permanent Failure** and for **Spam Complaints**.

## A tenant's own SMTP account

A tenant's administrators set its own account from the tenant console, under **Integrations** › **Email**. They turn on **Use this tenant's own SMTP server** with **Enable the override**, and enter the same values as the platform's, with a **Sender name (optional)** as well. **Test the connection** sends a test message through what the form holds, and **Save** saves it. Only a tenant administrator can change it, and [Email](../4-console/3-setup/7-email.md) walks them through it.

From the next mail on, every mail of that tenant goes through its account, invitations to new administrators included. Turning the override off sends them through the platform's account again.

Neither the Platform Console nor `publiractl` changes a tenant's account. A tenant's server is reached only at a public address: one whose host resolves to a private or loopback address fails its test and sends no mail until you allow that address, as [A tenant's SMTP server on your own network](./12-security/index.md#a-tenants-smtp-server-on-your-own-network) describes. If a tenant's mail stops arriving while the platform's test passes, its own account is the first thing to check.

## Plain text and HTML

Without `email-renderer`, every mail is plain text. With it, every mail carries an HTML version beside the same text, and the reader's mail app shows whichever it prefers. Turning it on is a matter of running it and pointing `publira worker` at it with `PUBLIRA_EMAIL_RENDERER_URL`, as [HTML mail with email-renderer](../2-deployments/2-installing.md#html-mail-with-email-renderer) describes.

Once it is on, the renderer is part of sending mail: while it is down, the worker retries each mail rather than sending it as text alone, within the same attempts as an SMTP outage, so a renderer down for longer than that loses mail too. To go back to plain text, remove the variable and restart the worker.

A mail the renderer refuses is not retried, because it would refuse it again on every attempt: its data is something its template does not accept, or its template or its language is one the renderer's build does not have, as when the worker is upgraded before the renderer. The worker sends that mail as text alone and logs a warning, `email renderer refused the mail; sending it as text alone`, with the template and the renderer's reason. A mail that arrives without its HTML version while the renderer is running is the sign to look for that warning.

## Where the links in a mail lead

Most mail carries a link — to confirm an address, reset a password, or accept an invitation. The worker builds each one without knowing which host the request came in on, so the host and the scheme come from the install's settings, read by `publira worker`:

| Mail | Links lead to |
| --- | --- |
| To a reader | The tenant's domain, such as `https://comics.example.com` |
| To a tenant's staff | The tenant's console host, `admin.<domain>` unless the tenant was given another |
| To a platform operator | The address in `PUBLIRA_PLATFORM_APP_URL`, such as `https://platform.example.com` |

The scheme of a tenant's links is `PUBLIRA_TENANT_URL_SCHEME`, `https` unless set; set it to `http` only when browsers really open the tenant over HTTP. `PUBLIRA_PLATFORM_APP_URL` has to be set on `publira worker` on any install that runs the Platform Console: without it, an operator's link leads to the address of a local development machine.

A tenant's links follow its domain, so after a tenant moves to another host name the mail sent from then on leads to the new one, and the mail sent before still leads to the old one, as [Moving a tenant to another host name](./2-tenants.md#moving-a-tenant-to-another-host-name) describes.
