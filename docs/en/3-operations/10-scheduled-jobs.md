---
title: Scheduled and maintenance jobs
description: What publira worker does on its own schedule, how it catches up after downtime, how it retries outgoing mail, push, and cache revalidation, and when to run a job by hand with publiractl job.
published: 2026-10-07
updated: 2027-01-02
---

Everything an install does without a request is done by `publira worker`: it publishes the episodes scheduled for now, tells the web apps which cached pages a change made stale, sends mail and push notifications, rebuilds the statistics and rankings, and deletes what has passed its retention period. Nothing else has to run on a timer, and no host cron or Kubernetes CronJob is needed. This page says what runs when, how to tell which job is behind a symptom, and how to run one by hand with `publiractl job`.

The interval of each job, the variables that tune it, and the full list of jobs are in the [`publira worker` reference](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#publira-worker) and the [`publiractl job` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#job); this page does not repeat them.

## Which job is behind a symptom

Start from what you see, and look at the job that owns it:

| What you see | Job | Where to look |
| --- | --- | --- |
| An episode is still **Scheduled** after its time | Scheduled publication | [Scheduled publication](#scheduled-publication) |
| An episode's site page still shows it priced inside its free reading period, or free after it ended | Free reading periods | [Free reading periods](#free-reading-periods-and-other-cached-pages) |
| The storefront's weekly schedule still shows yesterday as today | The tenant day rollover | [Free reading periods](#free-reading-periods-and-other-cached-pages) |
| A site banner is still up after its **Stop showing at** time | Pinned announcements | [Free reading periods](#free-reading-periods-and-other-cached-pages) |
| A series is still missing from the site's lists after its **Publication date and time** | Scheduled series | [Free reading periods](#free-reading-periods-and-other-cached-pages) |
| A campaign banner is still missing from the site after its window opened, or still up after it closed | Campaign banners | [Free reading periods](#free-reading-periods-and-other-cached-pages) |
| An episode's site page still quotes its regular price after a campaign price started, or the campaign price after it ended | Campaign prices | [Free reading periods](#free-reading-periods-and-other-cached-pages) |
| A reader's coin history does not show the coins that expired unspent | Coin expiry | [Other scheduled jobs](#other-scheduled-jobs) |
| An episode is still priced after the day its series' free-after-publication rule makes it free | Free after publication | [Other scheduled jobs](#other-scheduled-jobs) |
| A scheduled announcement has not gone out after its time | Scheduled announcements | [Other scheduled jobs](#other-scheduled-jobs) |
| A page keeps showing what it showed before a change | Cache revalidation, in the outbox | [The outbox](#the-outbox-mail-push-and-cache-revalidation) |
| A mail or a push notification never arrives | The outbox | [The outbox](#the-outbox-mail-push-and-cache-revalidation) |
| The rankings, series ratings, or recommendations stop moving | The statistics and ranking chain | [Statistics and rankings](#statistics-and-rankings) |
| A month is not closed on a tenant's close day | The royalty close | [Other scheduled jobs](#other-scheduled-jobs) |
| An episode bought on Google Play stays open after a refund | The Google Play refund sync | [Other scheduled jobs](#other-scheduled-jobs) |
| The search does not move to a newly saved engine | The search index build | [Search](./7-search.md#when-the-build-fails) |
| A payment reconciliation a Tenant admin started never finishes | The payment reconciliations | [Other scheduled jobs](#other-scheduled-jobs) |
| A reader's download of their data stays pending | The data downloads | [Other scheduled jobs](#other-scheduled-jobs) |
| A tenant deleted from the Platform Console or with `publiractl tenant delete` is still listed as **Deleting** or `deleting` | The tenant erasure | [Other scheduled jobs](#other-scheduled-jobs) |
| Old records are not deleted | The purges | [Other scheduled jobs](#other-scheduled-jobs) |

Every one of them first needs `publira worker` to be running and ready: an install whose worker is stopped serves every page, but publishes nothing, sends nothing, and rebuilds nothing. `GET /readyz` on the worker names a check for each database login it signs in as, so a login that stopped answering is named there. On an install that splits the worker by queue, each job also needs a running worker that takes its queue, as [Workers that take some of the jobs](#workers-that-take-some-of-the-jobs) describes.

### Where a job's failures are recorded

The worker logs every failure, and the log line names the job. Every run of a scheduled job also leaves a row in the `river_job` table of the database, where the worker queues its own work, so that table shows whether a job ran at all, and when.

What the row says about a failure depends on the job. The publication, free reading period, day rollover, pinned announcement, scheduled series, campaign banner, campaign price, coin expiry, free after publication, and scheduled announcement jobs finish their run even when something in it failed: each logs what it could not finish and leaves it for its next run, a minute later, so their rows read as completed and the failure is in the log alone. Every other job records a failed run in its row, keeping every attempt's error in the `errors` column, naming the tenant and the day it stopped on. Query it with `psql`, connected as the database's [administrative login](../2-deployments/2-installing.md#provision-the-services):

```sql
SELECT kind, state, attempt, finalized_at, errors
FROM river_job
WHERE state IN ('retryable', 'discarded')
ORDER BY id DESC
LIMIT 20;
```

`retryable` is a pass waiting for another attempt, and `discarded` one that ran out of attempts. A finished or cancelled row is deleted after a day, and a discarded one after a week, so look there soon after the symptom. The outbox keeps its own record, described [below](#seeing-what-was-given-up).

## Scheduled publication

An episode staff scheduled is published by the worker once its time has passed, together with the notifications to the series' followers and the drop of the cached pages that listed it as scheduled. The worker looks for due episodes every minute, so an episode goes live within about a minute of its time. An episode with no pages is not due: it stays **Scheduled**, with no notification of a failure, until staff add its pages, and goes out at the next pass after that.

A publication that fails is tried again a few times within the same pass. When every attempt fails, the episode stays **Scheduled**, and the worker writes a notification titled "An episode could not be published" for every member of the tenant's staff, in the tenant console, and for every operator, under **Notifications** in the Platform Console. Each such notification is written once per episode. The worker tries the episode again on every later pass, so once the cause is fixed — a database that was failing, a migration that had not run — the episode goes out on its own. Staff do not have to wait for that: entering the current time under **Publishing settings** on the episode's page in the tenant console publishes the episode in that request, without the worker. Its followers are still told by the worker, through [the outbox](#the-outbox-mail-push-and-cache-revalidation).

![Notifications in the Platform Console: an unread notification titled An episode could not be published, naming the episode, its series, and its tenant, with Mark as read and Mark all as read.](./scheduled-jobs-notifications.png)

## Free reading periods and other cached pages

Six jobs keep the web apps' cached pages on the right side of a time that passed:

- **Free reading periods.** An episode inside a **Free reading periods** entry reads as free from the moment the period starts and is priced again once it ends, with no job involved: every read compares the period against the current time. What the job fixes is the pages a site cached before the boundary, which it marks stale at both ends of every period.
- **The tenant day rollover.** At each tenant's own midnight, in the tenant's time zone, it marks stale the storefront's weekly schedule, the one page whose answer is the tenant's calendar day.
- **Pinned announcements.** Once an announcement's **Stop showing at** time passes, it takes the announcement off the banner and marks the banner stale.
- **Scheduled series.** A series saved with a **Publication date and time** in the future is public from that time, with no job involved: every read compares the time against the current one. What the job fixes is the series lists, the Author pages, and the series' own page that a site cached while the series was still hidden, which it marks stale once the time has passed. At the same pass it dates the episodes published while the series was hidden from that time, and hands their announcements to [the outbox](#the-outbox-mail-push-and-cache-revalidation).
- **Campaign banners.** A published campaign banner shows from the start of its window until its end, with no job involved: every read compares the window against the current time. What the job fixes is the banners a site cached before a boundary, which it marks stale at both ends of every published banner's window.
- **Campaign prices.** An episode under a campaign price is quoted and charged that price from the start of the campaign until its end, with no job involved: every read and every checkout compares the campaign against the current time. What the job fixes is the episode pages and series pages a site cached before a boundary, which it marks stale at both ends of every campaign.

Each runs every minute. None of them drops a cache itself: each records the drop as an entry in the outbox, which the worker then sends to the web apps, so a page that stays stale while the worker has `PUBLIRA_REVALIDATE_TOKEN` is an outbox problem, described [below](#the-outbox-mail-push-and-cache-revalidation).

A worker started without `PUBLIRA_REVALIDATE_TOKEN` has cache revalidation turned off. These jobs then record no drop at all, yet still count each boundary and each series' time as passed and take each banner down, so the outbox has nothing to retry, and restarting the worker with the token does not bring those drops back. The pages they would have dropped keep what they cached until the next change to the same thing drops them, or their cache runs out. Set the token on `publira server` and `publira worker` before the first boundary you need on time, as [Installing](../2-deployments/2-installing.md#generate-the-secrets) describes.

These jobs have no `publiractl job` command, and need none: each acts on every time that has passed whenever it runs, including the first run after the worker starts.

## Statistics and rankings

The statistics, rankings, series ratings, and recommendations are built from the reading activity once each day is over, in the tenant's own time zone. Four jobs do it, one after the other, as one chain:

1. **Reading projection** (`project-episode-reads`) files every finished read as an analytics event, except a read from a period whose analytics events the purge has already deleted: its event was deleted with them, and the read is not filed again.
2. **Daily statistics** (`aggregate-content-stats`) rebuilds each finished day's views, completed reads, purchases, ratings, favourites, and comments per series and episode, and how far into each episode its readers got. The series ratings the storefront shows are computed from them. It also records which signed-in readers viewed, finished, or bought an episode that day, and in which series, which is what the console follows the readers who signed up in a week by. The upgrade to the release that introduced those records files them for every day whose analytics events were still kept; a day already purged by then has none, and cannot be given any afterwards.
3. **Rankings** (`aggregate-rankings`) rebuilds the daily and weekly leaderboards the storefront's **Ranking** pages show.
4. **Recommendations** (`build-recommend-features`) rebuilds the snapshot each reader's recommendations are drawn from.

The chain starts every hour, and each link starts the next when it ends. Since every tenant's midnight falls on a different hour, a tenant's day is rebuilt within about an hour after it ends, plus the time the chain takes. So a ranking that has not moved yet a few hours after a tenant's midnight is normal; one that has not moved for a day is not.

The worker remembers, per tenant, the last day each link finished, and starts from the day after it. A day that fails stops that tenant there while the other tenants carry on: the error is in the `river_job` row of the failing link, the pass is attempted up to three times, and the next hourly pass starts again from the day that failed. Once the cause is fixed, the tenant catches up on its own, every missed day in order.

## Other scheduled jobs

| Job | How often | What it does |
| --- | --- | --- |
| Free after publication | Every minute | Adds a free reading period to each published, priced episode a series' free-after-publication rule has reached: the set number of days have passed since the episode was published, and it is not among the newest episodes the rule keeps priced. The period starts on that day, or where a period scheduled by hand that is still open then ends, and moves back to that day if that period is deleted. It lasts until the rule no longer covers the episode: saving the rule turned off, or with numbers that leave the episode out, removes it at once, and the next pass removes it from an episode that left the rule otherwise, such as one moved among the newest or taken down. The episode's pages are marked stale in the same pass, as a period that starts or ends does. Like the jobs that keep cached pages on time, it has no `publiractl job` command |
| Scheduled announcements | Every minute | Delivers each announcement staff scheduled, as [Announcements](../4-console/3-setup/4-announcements.md#scheduling-an-announcement) describes, once its time has passed: marks it delivered, which is what shows it to readers, hands its notifications to [the outbox](#the-outbox-mail-push-and-cache-revalidation), and marks stale the readers' announcement pages and, for one shown as a banner, the banner. Like the jobs that keep cached pages on time, it has no `publiractl job` command |
| Coin expiry | Every minute | Writes an entry into a reader's coin history for each grant of coins that expired with coins unspent, so the history says where they went. The coins stop counting toward the balance at the moment they expire, with no job involved, and are never restored. Like the jobs that keep cached pages on time, it has no `publiractl job` command |
| Royalty close (`close-royalty-statements`) | Every hour | Closes each month a tenant on **Close automatically** owes, once the tenant's close day has come. A month already closed, by hand or by an earlier pass, is left as it is, and a month that ended less than five minutes before a pass is left to the next one |
| Google Play refund sync (`sync-google-play-voided-purchases`) | Every hour | Reads the purchases Google Play refunded in the last 30 days, for every tenant whose Google Play store keeps its key, switched on or off, and takes them back, as [Selling episodes](../4-console/4-selling-episodes.md#refunds) describes |
| Search index build (`build-search-index`) | Every 30 seconds | Builds the index on a newly saved search engine and moves the search onto it, as [Search](./7-search.md#moving-to-another-engine) describes |
| Payment reconciliations (`reconcile-payments`) | Every 10 seconds | Runs each reconciliation a Tenant admin started, reading the payments of its period from the tenant's payment provider or store, as [Selling episodes](../4-console/4-selling-episodes.md#reconciling-with-the-provider) describes. A run the source refuses is recorded as failed for the Tenant admin to start again, rather than retried. A run a stopped worker was in the middle of is taken up again after two hours. Each pass first deletes the runs that finished more than 90 days ago |
| Data downloads (`build-data-exports`) | Every 10 seconds | Prepares each copy of their data a reader asked for, stores it in the bucket, and tells the reader it is ready, as [Reader accounts](../4-console/2-readers/1-accounts.md#a-readers-download-of-their-data) describes. A request made while no object storage is set up is recorded as failed for the reader to ask again, rather than retried. One that fails for any other reason, or that a stopped worker was in the middle of, is taken up again after 15 minutes, and is recorded as failed for the reader to ask again once it has been tried three times; the error of each try is in the worker's log, under `data export pass failed`. A request that fails does not hold up the ones behind it |
| Tenant erasure (`erase-tenants`) | Every minute | Erases each tenant an operator deleted, from the Platform Console or with `publiractl tenant delete`, as [Deleting a tenant](./2-tenants.md#deleting-a-tenant) describes: its rows in every table, its objects in the bucket, its documents in the search engine's index, and the converted images and rate limit counters it left in Valkey, and then the tenant itself, after which its hosts belong to no tenant. The deletion is recorded in the Platform Console's **Audit logs**, and every operator gets a notification titled "A tenant was deleted" under **Notifications**. A run that stops on an error leaves the tenant `deleting`, refused like a suspended one, and every operator gets a notification titled "A tenant could not be deleted", once per tenant; the next run, a minute later, takes the tenant up again from what is left, and the error is in the worker's log. A worker that is not given `PUBLIRA_REDIS_URL` leaves the converted images and the counters in Valkey to expire on their own: the images once their cache lifetime is up, and a counter once its window ends |
| The purges (`purge-*`) | Every hour or every 24 hours | Delete withdrawn comments, analytics events, and ranking snapshots past their retention period, as [Platform defaults and policies](./9-platform-policies.md#retention) describes; the challenges a multi-factor sign-in has finished with, and the record of each sign-out once the session it ended would have expired; the links mailed to confirm an email address, reset a password, or change an email address once they have expired, keeping a change of address for as long as the outbox holds the mail announcing it unsent; the readers' data downloads seven days after they were ready, and those of deleted accounts; the images nothing on any tenant uses any more, once they are a day old; the webhook deliveries 30 days after they were delivered or given up; and [the outbox's entries](#seeing-what-was-given-up) 30 days after they were sent or given up |

## Workers that take some of the jobs

A worker started with `--queue` runs the jobs of the queues it names and leaves the others to the workers that name them, as [Splitting the worker by queue](../2-deployments/7-scaling-out.md#splitting-the-worker-by-queue) describes. The jobs on this page are on seven queues, which `river_job` names the same way except `outbox`, which it names `default`:

| Queue | Jobs |
| --- | --- |
| `outbox` | [The outbox](#the-outbox-mail-push-and-cache-revalidation): mail, push notifications, cache revalidation, and the search engine's index updates |
| `ticker` | Scheduled publication, free reading periods, the tenant day rollover, pinned announcements, scheduled series, campaign banners, campaign prices, coin expiry, free after publication, and scheduled announcements |
| `maintenance` | The statistics and ranking chain, the royalty close, the Google Play refund sync, and the purges |
| `search_index` | The search index build |
| `payment_reconciliation` | The payment reconciliations |
| `data_export` | The data downloads |
| `tenant_erasure` | The tenant erasure |

Every queue needs at least one running worker that takes it. Whichever worker schedules the jobs schedules all of them, whatever queues it takes itself, so a job whose queue no running worker takes is not lost, but nothing runs it: it waits in `river_job` until a worker that takes its queue starts, and then runs as it would [after downtime](#after-downtime). Each worker logs the queues it leaves to others when it starts, as `worker leaves queues to other replicas` with `not_hosted` naming them. A queue whose jobs are waiting shows in `river_job`:

```sql
SELECT queue, kind, count(*), min(scheduled_at)
FROM river_job
WHERE state = 'available' AND scheduled_at < now() - interval '5 minutes'
GROUP BY queue, kind;
```

A row here is a job that has been due for five minutes and that no worker has picked up: start a worker that takes its `queue`, or add the queue to the `--queue` of a running one.

## After downtime

A worker that was stopped, or that ran without a working database, does nothing for that time, and the work waits in the database rather than being lost. When it starts again:

| Job | On start |
| --- | --- |
| The outbox | Sends every entry that was waiting. An entry a stopped worker was in the middle of is picked up again after 15 minutes |
| Scheduled publication | Publishes every episode whose time passed, and notifies its followers |
| Free reading periods, the tenant day rollover, pinned announcements, scheduled series, campaign banners, campaign prices | Mark stale every page and banner whose boundary passed in the meantime, and take off the banner every announcement whose **Stop showing at** time passed |
| Coin expiry | Writes the coin history entry of every grant that expired with coins unspent, dated when the grant expired |
| Free after publication | Opens every episode whose day passed in the meantime, from that day |
| Scheduled announcements | Delivers every announcement whose time passed, and notifies its readers |
| The statistics and ranking chain | Rebuilds every day each tenant missed, in order, except the days whose analytics events have already passed their retention period, or were purged under a shorter period saved before: those are logged as missing and skipped, and cannot be rebuilt |
| Royalty close | Closes every month that became owed |
| Search index build | Builds a pending index |
| Payment reconciliations | Runs every reconciliation started in the meantime |
| Data downloads | Prepares every copy asked for in the meantime |
| Tenant erasure | Erases every tenant deleted in the meantime, and finishes one a stopped worker was in the middle of |
| The purges | Run only when none has finished in its current hour or day, counted on the clock rather than from when the worker started; the first run then deletes everything that expired in the meantime |
| Google Play refund sync | Runs, like a purge, only when none has finished in its current hour. A worker that was down longer than 30 days misses the refunds Google Play no longer lists |

The waiting interval is what keeps a restart or a deploy from being a sweep of every table and of the whole bucket.

## The outbox: mail, push, and cache revalidation

Every side effect a request leaves for later — a mail, a push notification, the drop of a cached page, an index update for the search engine — is written to the outbox in the same transaction as the change that caused it. So a change is never saved without its side effect, and the worker sends the entry within a few seconds.

An entry that fails is tried again, waiting twice as long after each failure: one second, then two, then four, up to an hour between attempts. After the sixteenth failed attempt, about four hours after the first, the entry is given up: it becomes **dead**, and the worker does not send it again on its own. An attempt that runs past 30 seconds has failed like any other, and so has one cut off because its worker was told to stop. One cut off because its worker was killed is made again within two minutes; an entry still left in processing after that goes back to the queue after `PUBLIRA_OUTBOX_STALE_PROCESSING`, fifteen minutes unless set, with that attempt spent. An entry that can never succeed, such as a mail for a tenant whose default language the release has no translation for, is given up at once. An entry about something deleted before the worker reached it is not given up: a mail to an account that was deleted, about a contact message that is gone, or with a link that was already used or ran out is marked done without being sent, and logged at the `WARN` level as `dropped outbox event`, with `reason` saying what was gone. That is ordinary operation, so it is not counted as a dead entry and needs no alert. An entry of a kind the worker does not know has not failed: during an upgrade it is one only the new release writes, so the worker leaves it for a worker of the new release, looking at it again every minute, and gives it up only a day after it was written. What failing means depends on the entry:

- **Mail** fails while the SMTP server, or `email-renderer` once it is on, refuses or cannot be reached, as [Email](./6-email.md#the-mail-the-install-sends) describes.
- **A push notification** to a phone is skipped rather than failed while the tenant has no Firebase credentials saved, so it is not retried once they are. Browser notifications are sent only once Web Push is turned on, as [Web Push](./8-web-push.md) describes.
- **A cache revalidation** fails while a web app is down. A worker without `PUBLIRA_REVALIDATE_TOKEN` has cache revalidation turned off, and web apps without the token take no drop, so it marks every drop `publira server` or `publiractl` recorded as done without sending it; restarting it with the token does not bring those drops back. The drops of its own jobs it does not record at all, as [Free reading periods](#free-reading-periods-and-other-cached-pages) describes.
- **A webhook delivery**, of `event_type` `webhook_delivery`, sends one event to an endpoint a Tenant admin saved, as [API keys and webhooks](../4-console/10-api-keys-and-webhooks.md#retries-and-resending) describes. It fails while that endpoint is down or answers anything but `2xx`, and is given up at once when it answers another `4xx` but `408` and `429`, or its host resolves to an address that is not public, as [Webhooks to your own network](./12-security/index.md#webhooks-to-your-own-network) defines one. The endpoint is a server the tenant runs, so a failing delivery is the tenant's to fix rather than the install's. A delivery whose endpoint's signing secret no key in `PUBLIRA_SECRET_ENCRYPTION_KEYS` opens waits, without spending an attempt, until the key is back or the secret is rotated.
- **A Google Play purchase or subscription** made in the app is acknowledged through the Google Play Developer API, and Google Play refunds one nobody acknowledged within three days. The acknowledgement fails while that API is down, and keeps being tried for those three days. While the tenant's Google Play store has no key or no app named under **App links**, or its key cannot be decrypted, it waits without spending an attempt, until the three days are out. A store that is only switched off is not one of these: what it sold is still acknowledged.

`PUBLIRA_OUTBOX_MAX_ATTEMPTS` on `publira worker` sets the number of attempts. The wait keeps doubling up to an hour between attempts, so each attempt past the sixteenth lets an entry outlast an hour more of an outage. A webhook delivery has a budget of its own of 20 attempts, about eight hours, and a Google Play acknowledgement one that lasts the three days, whatever `PUBLIRA_OUTBOX_MAX_ATTEMPTS` says: the server a webhook goes to may be down for longer than an install's own services, and a Google Play purchase has a deadline.

The worker sends webhook deliveries over HTTPS to whatever host and port each endpoint names, so an install that restricts the worker's outbound traffic has to allow them for webhooks to arrive.

### Seeing what was given up

The worker logs each entry it gives up on as `outbox event dead`, and counts it in the `publira.outbox.events.dead` metric once its metrics are turned on, as [Monitoring](./11-monitoring.md#the-outbox) describes; alert on either. The entries themselves stay in the `outbox_events` table for 30 days, with the last error:

```sql
SELECT event_type, tenant_id, attempts, last_error, updated_at
FROM outbox_events
WHERE status = 'dead'
ORDER BY updated_at DESC
LIMIT 20;
```

`publiractl outbox list` prints the same entries with the tenant each belongs to. Once whatever failed them is fixed, `publiractl outbox requeue` puts dead entries back in the queue with their attempts back to zero, and the worker sends them within a few seconds. Name them by ID with `--event`, by kind with `--type`, or by tenant with `--tenant`, or give `--all` to requeue every dead entry:

```bash
publiractl outbox list
publiractl outbox requeue --type contact_message_reply_email
```

Run it with the image of the release the install runs, with `PUBLIRA_PLATFORM_DB_URL` set to the `publira_platform` connection. A requeued entry is sent as late as the outage made it: a mail about a comment arrives hours after the comment was written. The flags and what each command prints are in the [`publiractl outbox` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#outbox).

`purge-outbox-events` deletes every entry, sent or given up, 30 days after it was, so a dead entry is requeued within that time or not at all. It keeps for good the entries that announce a published episode to its followers, in the inbox, by push, and by mail: they are what keeps an episode that is taken down and published again from being announced a second time. They are a few per episode, so they grow with the catalog, not with traffic.

What a dead entry costs until it is requeued depends on its `event_type`:

- **A mail** does not arrive. A password reset, a confirmation mail, and an administrator invitation cannot be requeued, because the entry no longer holds the mail's link: a reader asks for a new password reset or confirmation mail, and an administrator invitation is resent, as [A tenant's staff](./3-tenant-staff.md) describes. The notice that someone tried to sign up with an address that already has an account cannot be requeued either, because the entry no longer holds the address it was sent to; it asks nothing of the reader, so nothing takes its place.
- **A push notification** does not arrive, and the notification stays in the reader's list on the site and in the app.
- **A cache revalidation** leaves the pages it named showing what they showed before, until the next change to the same thing drops them again or their cache runs out.
- **A Google Play acknowledgement** leaves the purchase to be refunded by Google Play at the end of its three days.
- **A webhook delivery** is not requeued here. It is listed as **Dead** on the tenant console's **API keys and webhooks**, where a Tenant admin resends it once the endpoint is fixed.

## Running a job by hand

`publiractl job <job>` runs one pass of a maintenance job and exits. It runs the same code as the worker's scheduled pass, not a copy of it, so it behaves the way the scheduled pass does. It is for what the schedule does not do:

- **A backfill**: rebuilding the statistics of a named day the chain has already passed.
- **A dry run**: counting what a purge would delete before it deletes it.
- **Applying a change now**: a shorter retention period you just saved, purged now rather than at the next daily run.
- **Debugging** a pass that fails, with its log in front of you.

Run it with the image of the release the install runs, with `PUBLIRA_CONTENT_STATS_DB_URL` set to the `publira_content_stats` connection:

```bash
docker run --rm -e PUBLIRA_CONTENT_STATS_DB_URL \
  ghcr.io/publira/publiractl:<tag> job purge-content-events
```

On a [Docker Compose](../2-deployments/3-docker-compose.md) install, `docker compose run --rm publiractl job purge-content-events` has the connection already. The image purge, the data downloads and their purge, the Google Play refund sync, the payment reconciliations, the search index build, and the tenant erasure also need `PUBLIRA_SECRET_ENCRYPTION_KEYS` and `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID` when the credential they use is saved in the install, as the bucket's access key, a tenant's payment provider and store credentials, or the search engine's password is. The tenant erasure also takes `PUBLIRA_REDIS_URL`, the one `publira server` is given, to reach the converted images and the counters in Valkey.

A job logs to standard output, and exits `1` when the pass failed. A job that works through the tenants one at a time finishes the others before it exits, and its log names each tenant that failed.

### Dry runs

Every purge takes a variable that makes it count instead of delete, such as `PUBLIRA_CONTENT_EVENTS_PURGE_DRY_RUN=true` for `purge-content-events`; the name for each purge is in its reference. The count is in the log:

```bash
docker run --rm -e PUBLIRA_CONTENT_STATS_DB_URL \
  -e PUBLIRA_CONTENT_EVENTS_PURGE_DRY_RUN=true \
  ghcr.io/publira/publiractl:<tag> job purge-content-events
```

A purge reads the retention periods when it starts, so a dry run counts what the periods saved now would delete. After saving a much shorter period, run one before the real run to see how much the purge will take with it. A dry run of `purge-orphan-images` reports the objects in the bucket that no image row names and that are at least a day old; after a [restore](../2-deployments/9-backup-and-restore.md#what-the-worker-catches-up-on), those include the images uploaded after the backup was taken.

### Rebuilding the statistics of a day

The chain never goes back over a day it has finished, so a day's statistics are not rebuilt again when the data behind them is corrected later. To rebuild one, after such a correction or when a release's notes ask for it, run the four links in their order, naming the day in the tenant's own calendar:

```bash
docker run --rm -e PUBLIRA_CONTENT_STATS_DB_URL \
  ghcr.io/publira/publiractl:<tag> job project-episode-reads
docker run --rm -e PUBLIRA_CONTENT_STATS_DB_URL \
  -e PUBLIRA_CONTENT_STATS_DATE=2026-10-01 \
  ghcr.io/publira/publiractl:<tag> job aggregate-content-stats
docker run --rm -e PUBLIRA_CONTENT_STATS_DB_URL \
  ghcr.io/publira/publiractl:<tag> job aggregate-rankings
docker run --rm -e PUBLIRA_CONTENT_STATS_DB_URL \
  ghcr.io/publira/publiractl:<tag> job build-recommend-features
```

A run rebuilds that day for every tenant. The rankings and the recommendations are rebuilt here for every tenant's yesterday, since the storefront only shows the newest leaderboard and the weekly one ending yesterday covers the last seven days; give them a date, with `PUBLIRA_CONTENT_RANKING_DATE` and `PUBLIRA_RECOMMEND_FEATURES_DATE`, only to rebuild an older leaderboard.

A tenant whose content event retention period no longer covers the day is left out of the run, the same way the worker skips such a day: its analytics events for the day are already gone, so its statistics are kept as they are rather than rebuilt from what is left. So is a tenant whose period was lengthened after the purge had taken the day: a longer period does not bring deleted events back. The run logs each such tenant as skipped and still rebuilds the day for every other tenant.

A run by hand does not move the worker's record of how far each tenant has got, so the worker neither skips nor repeats a day because of it.

### Which jobs are safe to repeat

Every job can be run again, and alongside the worker's own pass of it:

| Job | Running it again |
| --- | --- |
| `project-episode-reads` | Writes nothing once every read is filed |
| `aggregate-content-stats`, `aggregate-rankings`, `build-recommend-features` | Replace what they built with the same result. Two runs of one of them for the same tenant and day wait for each other, and the second fails after 30 seconds rather than both writing |
| Every `purge-*` | Finds nothing left to delete |
| `close-royalty-statements` | Finds every owed month already closed. A first run closes for real only the months the next scheduled pass would close: those of tenants on **Close automatically** whose close day has come |
| `sync-google-play-voided-purchases` | Takes back nothing a second time |
| `build-search-index` | Does nothing when no build is due, or when the worker is already building |
| `reconcile-payments` | Deletes nothing but the runs past their 90 days, and does nothing else when no reconciliation is waiting. One the worker is running is not taken up a second time |
| `build-data-exports` | Does nothing when no reader is waiting for a copy. One the worker is preparing is not taken up a second time |
| `erase-tenants` | Does nothing when no tenant is waiting to be erased, or when the worker is erasing one |

The one exception is timing: do not run `purge-orphan-images`, `purge-data-exports`, or `erase-tenants` while a backup of the bucket is being copied, as [Backup and restore](../2-deployments/9-backup-and-restore.md#1-stop-the-worker) describes.

The jobs on the `ticker` queue, listed under [Workers that take some of the jobs](#workers-that-take-some-of-the-jobs), have no command of their own. To make them act, get a worker that takes the queue running.
