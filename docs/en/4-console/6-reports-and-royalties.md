---
title: Reports and royalties
description: Read the Dashboard and the Analytics screens, close a month of royalties into a statement for each Author with the tax and withholding it states, and export it as CSV.
published: 2026-10-07
updated: 2027-01-02
---

Several screens in the console turn what happens on the site into numbers. **Dashboard** shows where the catalog's publishing stands. Under **Analytics**, **Revenue** shows what sold, **Audience** how readers followed, read, and reacted to each series, **Episodes** how far members read each episode and the page at which readers leave it, and **Cohorts** how the readers who signed up each week kept coming back and how many of them bought. **Royalties** under **Reports** works out what the tenant owes each Author for a month of sales, then closes that month into a statement that never changes.

Every member of the staff sees **Dashboard**, **Audience**, **Episodes**, and **Cohorts**. Only a **Tenant admin** sees **Revenue**, **Royalties**, and the **Funnel** on **Cohorts**, downloads a report or a statement as CSV, closes a month, or changes how months are closed; for anyone else those screens and controls are not there.

## Which day a sale or a read falls on

Every date these screens count by is a calendar day in the tenant's time zone, set under **Settings** › **General** › **Time zone**. A tenant that has never set one uses the install's default, which the operator chooses. A day runs from midnight to midnight in that zone, and a month from 00:00 on its first day to 00:00 on the first day of the next. A sale made at 08:30 on 1 April in Tokyo belongs to April for a tenant on `Asia/Tokyo`, and to March for a tenant on `UTC`, where it is still 23:30 on 31 March.

- A sale falls on the moment the purchase was recorded, which for a payment that settles later, such as konbini, is when the payment arrived.
- A read falls on the day the member opened or finished the episode.
- A follow falls on the moment it was made, and its end on the moment the reader took it back or deleted their account.
- A statement keeps the zone its month was cut in, and shows it under the month as **Cut in the tenant's time zone at close**.

Changing the time zone after a statement has been closed leaves that statement as it was closed. The month after it starts where the statement ended, at midnight in the old zone, and ends at midnight in the new one, so a sale made in the hours between the two midnights is counted once, in whichever month the old zone put it in. Every month after that runs from midnight to midnight in the new zone. Days the daily statistics have already counted, which **Audience** and **Episodes** read, are not recounted; the change applies from the next day they count. **Revenue** and the followers on **Audience** are read from the sales and the follows themselves, so they follow the new zone at once.

## Dashboard

**Dashboard**, the first entry of the console, is an overview of the catalog's publishing, not of sales or reading. Its figures count the whole tenant, with no date range:

| Figure | What it counts |
| --- | --- |
| **Published series** | Series that are published |
| **Draft episodes** | Episodes saved as a draft |
| **Scheduled releases** | Episodes with a release date that has not come yet |
| **Waiting for review** | Scheduled episodes waiting for a Tenant admin's decision, shown only while the tenant [requires review](./1-catalog/2-episodes.md#review-before-publishing) |

**Publishing queue** lists up to ten of those episodes: the scheduled ones first, soonest release first, then the drafts, newest first. **Scheduled for** is shown in the tenant's time zone, and **Not set** on a draft with no date. While the tenant requires review, a scheduled episode waiting for a decision is marked **In review** beside its status, and one sent back **Returned**. An episode's title opens its edit screen, where a Tenant admin [approves or returns it](./1-catalog/2-episodes.md#review-before-publishing). **Waiting for review** opens the [list of the episodes waiting for a decision](./1-catalog/2-episodes.md#episodes-waiting-for-review), with who submitted each one and when. **Open calendar**, beside **Publishing queue**, opens the [Calendar](./1-catalog/2-episodes.md#what-goes-out-when), which shows every scheduled and published episode by the day it goes out.

![The Dashboard: one published series, one draft episode, and one scheduled release, and the Publishing queue, with Open calendar beside its title, listing the scheduled episode with its time first and the draft, Not set, after it.](./reports-and-royalties-dashboard.png)

The screen updates as soon as a member of the staff saves a series or an episode, and when a scheduled episode goes live on its own, which then leaves the queue.

## Analytics

**Revenue**, **Audience**, **Cohorts**, and the drop-off of an episode each report a period of the tenant's days. Choose it with **From** and **To** and **Apply**; it covers at most 366 days. Without a choice a screen covers the 28 days up to and including yesterday, and the line under the dates names the period and the zone. **Reset** goes back to those 28 days.

A screen opens with the totals of its period and a chart of them by day, and below them a table. **By day**, **By series**, and **By episode** choose what the table's rows are, and choosing a column's heading sorts the table by it; choosing it again sorts it the other way. The period, the rows, and the sort are all in the page's address, so a bookmark or a link reopens the same report.

Figures that come from the daily statistics reach a day once that day is over. `publira worker` counts each day after midnight in the tenant's time zone, on its next hourly pass, so a read made today appears tomorrow. While the worker is stopped no new day is counted, and when it starts again it catches up on the days it missed. [Overview](../2-deployments/1-overview.md) describes keeping `publira worker` running.

### Revenue

**Revenue** shows what sold over the period, in the tenant's currency.

| Figure | What it counts |
| --- | --- |
| **Purchases** | Purchases made in the period, refunded ones included |
| **Gross sales** | What those purchases were paid |
| **Refunded** | What went back to the readers of them: refunds, and disputes the tenant lost |
| **Subscriptions** | What subscribers paid for the tenant's [subscription plans](./5-subscription-plans.md) in the period |
| **Subscription refunds** | What went back on those payments: refunds, and disputes the tenant lost |
| **Net sales** | **Gross sales** less **Refunded**, and **Subscriptions** less **Subscription refunds**: what the tenant kept |
| **Tax** | The tax **Net sales** includes: for each purchase and subscription payment, the tax that what the tenant kept of it includes, at the rate it recorded when it was made |

**Tax** is shown only for a period whose net sales include some, so a tenant that never set a rate under [Settings › Tax and invoices](./3-setup/1-settings.md#tax-and-invoices) does not see it, and a sale made while no rate was set adds nothing to it. **Subscriptions** and **Subscription refunds** are shown only for a period in which a subscription payment was made, so a tenant that sells no plans sees the other four figures alone. Such a period's chart stacks each day's subscription payments, net of their refunds, on its net sales of purchases, in a lighter shade named under the chart, and the table **By day** has a column for each of the two figures. A payment counts on the day Stripe was paid it, and what went back on it is taken off that day, as a purchase's refund is. A dispute the tenant lost takes the whole payment back; one still open, or one the tenant won, takes nothing. A payment belongs to no series, so the tables **By series** and **By episode** leave it out, and their **Net** is the purchases'. A payment made with Stripe's test keys is in no figure.

The chart is the net sales of each day. A sale counts on the day it was made, and what went back on it is taken off that same day, however much later it went back, so a day already reported can fall afterwards, and a day on which more went back than sold is drawn below the line. A dispute still open takes nothing back until it is lost. A purchase of a volume or of the rest of a series is a sale of each episode it opened, at the part of the price the episode accounts for, the part a royalty statement credits, and a sale of their series at all of it. A purchase paid in a currency other than the tenant's current one is in no figure. An episode paid with the tenant's coins is a sale at what its coins were paid for, the amount a royalty statement credits, and a purchase of a pack of coins is in no figure: its money is counted as its coins are spent, and a refund of the pack in full or a dispute of it is taken off the sales its spent coins made. A [tip](./4-selling-episodes.md#tips) counts as a purchase of its episode, at what was given. Revenue reads the purchases themselves, so a sale made a moment ago is already in it.

### Audience

**Audience** shows how readers followed, read, and reacted to the tenant's series over the period.

| Figure | What it counts |
| --- | --- |
| **Followers** | Readers following at the end of the period. A follow is counted as soon as it is made, and ends when the reader takes it back or deletes their account |
| **Views** | Views of a series' page and of its episodes, by every reader, signed in or not |
| **Completions** | Members finishing one of its episodes for the first time |
| **Reactions** | Presses of an episode's reaction control that added to the reader's score of it |

The chart is the followers at the end of each day. **By series** lists every series, with the follows made and ended in the period, and its **Rating** and **Raters**: the rating the series stands at now, the one its page shows, over every reaction it has ever collected rather than the period's. A series no reader has rated shows `—`.

### Episodes

**Episodes** shows how many members finish each episode they open. Its figures cover the last 28 days in the tenant's time zone, up to and including yesterday, whatever period the other screens show; the line under the title states the dates and the zone.

| Figure | What it counts |
| --- | --- |
| **Completions** | Members finishing an episode. Each member counts once for each episode, on the day they first finished it, however often they read it again |
| **Member views** | Times signed-in members opened an episode. A member's opens of one episode count once in each half hour of the clock, from :00 to :29 and from :30 to :59, so opening it again in the same half hour adds nothing, while opening it at 10:29 and again at 10:30 counts twice |
| **Read-through rate** | **Completions** divided by **Member views**, shown as `—` when there are no views |

Only signed-in members count. A reader who is not signed in cannot be recorded as finishing an episode, so their views are left out as well. How a member came to read the episode makes no difference: an episode bought, opened with a ticket, or free counts the same, and a purchase alone counts nothing.

**Read-through** lists each episode read in the period, the most completions first, twenty to a page. The totals at the top cover the whole period, whichever page is shown.

![Episodes below the line naming its dates: Completions, Member views, and Read-through rate, how the rate is worked out, and the Read-through list.](./reports-and-royalties-read-through.png)

#### Drop-off

Choosing an episode in **Read-through** opens its **Drop-off**: how far into the episode its readers got over a period, page by page.

| Figure                    | What it counts                              |
| ------------------------- | ------------------------------------------- |
| **Readers**               | Readers who reached the first page          |
| **Reached the last page** | Readers who reached the episode's last page |
| **Pages**                 | The pages the episode has now               |

The chart steps down from the first page to the last, and the table gives each page the readers who reached it, their share of those who reached the first, and the readers who left at it: those who reached it but not the next. Sorting by **Left here** brings the page most readers leave at to the top. A reader is counted at the page where their place in the episode stood at the end of a day, so a reader who read on several days of the period is counted once on each. A page past the episode's last, marked **(removed)**, was reached before pages were taken out of the episode.

### Cohorts and funnel

**Cohorts** follows the readers who signed up in each week of the period. A reader here is an account of the tenant's site; the staff's own accounts are left out.

**Retention by sign-up week** has a row for every week with a day in the period, Monday to Sunday in the tenant's time zone, so its first row can begin before **From** and its last end after **To**. Each row gives the week, the readers whose accounts were created in it, and, under **Week 0** to **Week 12**, the share of them who viewed, finished, or bought an episode on any day of the sign-up week and of each of the twelve weeks after it. A reader is counted once in a week however many days they came back. The deeper a cell's shade, the larger the share. A week reaches the table once it is over and its days have been counted, so a week still under way is blank; a row for a week nobody signed up in shows `—`.

Choose a series under **Series** to count only the reading and buying of that series. The rows are still every reader who signed up, so the shares show how many of the week's new readers went on to that series.

**Funnel**, shown to a **Tenant admin**, counts the readers who signed up in the period and how far they got:

| Step | What it counts |
| --- | --- |
| **Signed up** | Readers whose accounts were created in the period and still exist |
| **Read or bought an episode** | Of them, those who viewed, finished, or bought an episode on any day that has been counted |
| **Bought within 7 days** | Of them, those whose first purchase came less than 7 days after their account was created |
| **Bought within 30 days** | The same within 30 days |
| **Bought** | Of them, those who have bought at all |

**Share of sign-ups** is each count over **Signed up**. **Median days to first purchase** is the middle of the waits, in days, from an account being created to its first purchase, over the readers who bought; it is `—` until one has. A purchase counts as soon as it is made, a refunded one included, while one made in a store's sandbox or a payment provider's test mode does not.

A deleted account leaves its row and every count over it at once. The reading and buying these screens count is kept from the day the install began keeping it, which for an install upgraded to the release that added **Cohorts** is the oldest day whose analytics events were still kept at the upgrade: a week before that shows the readers who signed up in it but none of what they did, and is never filled in afterwards.

![Retention by sign-up week for one week of three readers, all of them active in Week 0 and a third of them in Weeks 1 and 2, and below it the Funnel with each step's readers, their share of the sign-ups, and the median days to first purchase.](./reports-and-royalties-cohorts.png)

### Downloading a report as CSV

**Download CSV**, beside the table of **Revenue**, **Audience**, and **Drop-off**, downloads that table's report over the period the screen shows: by day, by series, or by episode, as the table is. The file holds every row of the report, whatever the table's sort, in the order the report keeps: the days in order, the series or episodes of **Revenue** by net sales and the series of **Audience** by followers, highest first, and the pages of a drop-off in order. **Read-through** on **Episodes** and **Cohorts** have no download. A file holds at most 100,000 rows, so a report by series or by episode over a period that has more cannot be downloaded until you narrow the period. **Download CSV** then leaves the report on screen, with a message saying how many rows a file holds.

The file is named after the report, the tenant, and the period, such as `revenue-by-series-<tenant>-2025-03-03--2025-03-09.csv`, and for a drop-off `drop-off-<tenant>-<episode>-<from>--<to>.csv`. It is UTF-8, with a byte order mark so that Excel reads it correctly, one row for each row of the report under a header row, and no total row. Its columns are:

| Report | Columns |
| --- | --- |
| Revenue by day | `date`, `purchase_count`, `gross_amount`, `refunded_amount`, `net_amount`, `subscription_amount`, `subscription_refunded_amount`, `currency` |
| Revenue by series | `start_date`, `end_date`, `series_id`, `series_title`, `purchase_count`, `gross_amount`, `refunded_amount`, `net_amount`, `currency` |
| Revenue by episode | `start_date`, `end_date`, `series_id`, `series_title`, `episode_id`, `episode_title`, `purchase_count`, `gross_amount`, `refunded_amount`, `net_amount`, `currency` |
| Audience by day | `date`, `follower_count`, `followed_count`, `unfollowed_count`, `view_count`, `complete_count`, `reaction_count`, `reaction_points` |
| Audience by series | `start_date`, `end_date`, `series_id`, `series_title`, `follower_count`, `followed_count`, `unfollowed_count`, `view_count`, `complete_count`, `reaction_count`, `reaction_points`, `rating_average`, `rating_count` |
| Drop-off | `start_date`, `end_date`, `episode_id`, `page_index`, `reader_count` |

`date`, `start_date`, and `end_date` are the tenant's days, `YYYY-MM-DD`; the last two are the period of the download, the same on every row. `subscription_amount` is what subscribers paid for the tenant's [subscription plans](./5-subscription-plans.md) on the day, apart from the purchases, and `subscription_refunded_amount` what went back on those payments, a refund or a dispute the tenant lost, which counts as the whole payment, taken off the day they were paid as a purchase's refund is; a payment made with Stripe's test keys is in neither. A payment belongs to no series, so the reports by series and by episode carry none. Unlike **Net** on the screen, `net_amount` is the purchases' alone. Amounts are in the smallest unit of the currency, yen for JPY and cents for USD, and `currency` is the tenant's. `rating_average` has one decimal, and is `0.0` for a series no reader has rated. `page_index` counts from `0` for the first page, and `reader_count` is the readers who reached it. Titles are in the tenant's default language, and the IDs keep a row tied to its series or episode across renames. A cell that a spreadsheet would read as a formula is written so that it stays text.

A report is read when it is downloaded, so a period that includes today can download different figures later. Each download is recorded in **Audit logs** as **Analytics CSV downloaded**.

## Royalties

**Royalties** works out, month by month, what each Author is owed on the sales of the episodes they are credited on, and on the subscription payments shared to those episodes. A month stays open, its figures following every sale, refund, and change of a share, until it is closed. Closing it writes a statement that never changes again. The statement is what the tenant pays its Authors from: Publira pays no one, and the statement is the record of what is owed.

### What an Author is owed

An Author is paid a share of each episode they are credited on. The share is set on the credit, as a percentage of the episode's sales, and whatever the shares on an episode leave is the publisher's:

- **On the series form**, **Authors** sets each credit's share under **Share of author**. These credits are the template a new episode is created with; changing them leaves the existing episodes as they are.
- **On an episode**, **Authors** changes that episode's own credits and shares, and **Save authors** stores them.
- **On the series' episode list**, **Credits** › **Set share** changes one credit's share on many episodes at once.

A share is between 0 and 100 percent, with up to two decimal places, and the shares on an episode add up to no more than 100. A share of 0 credits an Author without paying them.

Only a Tenant admin can change a share. An Editor still corrects who a series or an episode credits, as long as no credit ends up paid differently, and the console offers them only what that leaves:

- Under **Authors**, on the series form and on an episode, each **Share of author** is shown but cannot be typed into, and an Author added with **Add author** is paid nothing. A credit paid a share keeps its Author and its role, and cannot be removed, since dropping it or putting someone else in its place would move what is paid. A credit paid nothing can be changed or removed as before.
- **Credits** on the series' episode list offers **Add**, **Replace**, and **Remove**, without **Set share**. **Replace** and **Remove** are refused on a credit that is paid on any of the selected episodes, with a message that says so: leave those episodes out of the selection, or ask a Tenant admin.

![The Authors field of a series form as an Editor sees it: Royalty Writer, paid nothing, whose Author and role can still be changed, and Royalty Artist, paid 30%, with the Author, the role, and the remove button unavailable, both shares read-only, the note that only a tenant admin can change a share, and Add author.](./reports-and-royalties-editor-series-authors.png)

![The Authors section of an episode as an Editor sees it: Royalty Writer and Royalty Artist, both paid a share and marked Episode only, with their Authors, roles, and remove buttons unavailable and their shares read-only, the note that only a tenant admin can change a share, Add author, and Save authors.](./reports-and-royalties-editor-episode-authors.png)

![The Edit credits on selected episodes dialog as an Editor sees it: Add, Replace, and Remove under Operation, without Set share.](./reports-and-royalties-editor-bulk-credits.png)

For each credit, a month's payout is:

> (the episode's sales in the month − the refunds on those sales) × the share, rounded down to the smallest unit of the tenant's currency, such as a yen or a cent

The sales of a month are:

- Purchases of the episode on the site, through Stripe, PAY.JP, PayPay, or Paidy, at the price before any promotion code: one of the tenant's own [promotion codes](./4-selling-episodes.md#promotion-codes), or one the reader entered on [Stripe's checkout page](./4-selling-episodes.md#stripe-promotion-codes). The tenant offered the promotion, so the tenant bears the discount. A purchase a code made free is a sale at that price too. A purchase recorded before the install kept the price before a code is a sale at what the reader paid.
- Purchases on the site of a volume holding the episode, each a sale of the episode at its part of the volume's price before any promotion code. That price is divided among the volume's episodes in proportion to their own prices when the purchase was recorded, or evenly when none of them has a price, so a free episode in a volume with priced ones takes no part and has no sale. The parts are fixed with the purchase: repricing an episode or changing what the volume holds afterwards does not move them. A partial refund of the volume is divided in the same proportion, each episode's part rounded down.
- Purchases on the site of the rest of a series, each a sale of every episode it opened at its part of the price after the bundle discount. A code the reader entered on [Stripe's checkout page](./4-selling-episodes.md#stripe-promotion-codes) does not lower it: the tenant offered the promotion, so the tenant bears the discount, as on an episode. Each episode's part is fixed when the reader starts the checkout: the bundle discount is spread over the episodes in proportion to the prices they sold at, a campaign price while one was open, so a later change to an episode's price or to the series' discount does not move it. A partial refund is divided in the same proportion as the price, each episode's part rounded down. A purchase recorded before the install kept the price before a code is a sale at what the reader paid.
- Purchases in the tenant's app through the App Store or Google Play, at the episode's price before any of the tenant's promotion codes. The store's commission is not taken off.
- Purchases of the episode with the tenant's coins, on the site or in the app, at what the coins spent were paid for. Each coin of a pack is worth an equal part of what the reader paid for the pack, its bonus coins included, so the bonus is a discount the tenant gives: a pack of 1,100 coins, 100 of them a bonus, bought for ¥1,000 makes each coin worth ¥0.909, and an episode of 100 coins a sale of ¥90, rounded down to the smallest unit of the currency. A coin granted without a payment is worth nothing, and so is one of a test purchase or of a pack paid in a currency other than the tenant's current one. What a sale is worth is fixed when the coins are spent: a pack edited afterwards does not move it.
- [Tips](./4-selling-episodes.md#tips) readers gave on the episode, on the site or in the app, at what they gave. A month's tips are split by the same shares, on lines of their own beside the episode's lines of sales.

Every amount is in the tenant's currency, and a closed statement keeps the currency it was closed in. A purchase paid in another currency, which happens only when a reader completes a payment started before the tenant changed its currency, opens the episode but is not a sale on the statement.

Nothing else is a sale. A purchase of a pack of coins is not one: its money is the sales its coins make as they are spent. Access tickets, **Free if you wait**, free reading periods, and an Author reading their own episode open an episode without one. A purchase from the App Store sandbox or a Play license tester, and one made with a payment provider's test keys or in its sandbox, is a test and is left out. So is a tip paid in any of those ways.

A purchase that is refunded in full drops out of the month it was bought in. A partial refund leaves the sale in, and its amount is taken off under **Refunded**. On a purchase a promotion code discounted, what is taken off is the same share of the price before the code as the refund is of what the reader paid: refunding half of a ¥400 payment for a ¥500 episode takes ¥250 off, rounded down to the smallest unit of the currency. Either way, while the month of the purchase is open, the refund counts against that month, not the month of the refund.

A Stripe payment whose [dispute](./4-selling-episodes.md#disputes) the reader's bank decides against you counts as refunded in full from the moment Stripe reports the decision, here and after the close alike. A dispute that is still open, or that is decided for you, leaves the sale in.

A pack of coins refunded in full or disputed refunds, on each purchase its spent coins paid for, what those coins were worth. The reader keeps the episodes they opened, so each purchase stays a sale, with that amount under **Refunded**: all of its price when every coin it spent came from the pack, and the pack's part of it when some came from another. Like any refund, it counts against the month of the purchase while that month is open, and after its close is taken off the next statement.

### Subscription payments

A payment Stripe takes for one of the tenant's [subscription plans](./5-subscription-plans.md) is shared among the Authors of what its subscriber read, in the month the period it paid for ends in. A payment recorded after its period ended, one the subscriber paid late or that Stripe reported late, is shared in the month it was recorded in instead. The payment is divided evenly among the episodes of its plan that the subscriber finished during that period, and each episode's part is paid to the episode's Authors at their shares, as a sale of the episode is. The parts are rounded down so that they add up to the payment exactly, and an episode the rounding leaves nothing to takes no part.

- An episode counts once per subscriber, in the period they first finish it. An episode read again in a later period takes no part of that period's payment.
- A payment whose subscriber finished no episode of the plan in its period is shared with no one: it is not on the statement, and all of it is the publisher's. So is a payment whose subscriber has since deleted their account.
- The episodes a payment is shared among are fixed when the month is closed. An episode the subscriber finishes after the close, within the period, does not move a closed month.
- A partial refund of the payment is divided over the episodes in the same proportion, each part rounded down, and a payment refunded in full drops out, as a purchase does. A payment made with Stripe's test keys, or in a currency other than the tenant's current one, is left out.
- A payment whose dispute the reader's bank decides against you counts as refunded in full and drops out, as a payment refunded in full does. One lost after the close is taken back as a full refund. A dispute that is still open, or that is decided for you, leaves the payment in.

A payment's parts are lines of their own, apart from the episode's lines of sales, under the same Author, series, episode, and role. **Sales** on such a line is the number of payments shared to the episode, and **Gross** the parts of them it was given.

### A refund after the close

A refund recorded after the month of the purchase was closed cannot change that statement. It is taken off the next statement closed after it instead, as an adjustment line: a line under the same Author, series, episode, and role as the closed line that counted the sale, naming the closed month it adjusts. An adjustment comes after the month's own lines, and its figures are changes, so for a refund they are negative where a line of sales has them positive:

- **Sales** is minus the purchases refunded in full, and **Gross** minus their price.
- **Refunded** is the change in the refunds of the purchases that are still sales. It is negative when a purchase that was partly refunded at the close has since been refunded in full, since that purchase now leaves through **Gross** instead.
- **Payout** is what the refund takes off the closed line's payout: the line's payout worked out again, at the share the closed month applied and rounded down as before, over what is left of its sales, less what it was. A share changed since the close, or an Author credited since, changes nothing about it. The closed line and its adjustments together pay what the line would have paid had the refunds come before the close, so nothing once every sale on it is refunded.

A refund of a purchase a promotion code discounted is taken off at the same share of the price before the code as before the close, so the closed line and its adjustments still pay nothing once the purchase is refunded in full.

A refund of a subscription payment after the close is taken off in the same way, from the subscription lines of the episodes the closed month shared it among, each by its part of the refund. A payment whose dispute was lost after the close is taken off as a full refund. A refund of a tip after the close is taken off in the same way, from the closed line of tips.

Each part of a refund is taken off once. A purchase refunded in part after one close and in full after the next is taken off in two adjustments, the second for what the first did not cover, and the statements together pay nothing for it.

A refund can fail at the payment provider after it was recorded, which leaves the tenant with the money. When a statement has already taken that refund off, the next statement closed after the failure puts it back, as an adjustment of the same closed line with the signs turned: **Sales** and **Gross** count a purchase that was refunded in full back in, **Refunded** is the change in what stays refunded, and **Payout** is what the closed line's payout gains, worked out as above. The closed line and its adjustments then pay what the line would have paid had the refund never been made. A subscription payment is put back in the same way, to the episodes it was shared among. A purchase refunded in full before its own month was closed is in no statement, so one whose refund fails afterwards is counted by the next month closed as a sale recorded after the close, as [A sale recorded after the close](#a-sale-recorded-after-the-close) describes.

An adjustment is carried only into a month later than the one it adjusts. A month closed out of order, before an earlier one, carries none of that earlier month's refunds; the next month closed after both carries them. When a month's adjustments outweigh its own sales, its **Payout to authors** is negative, and so is an Author's subtotal when their adjustments outweigh their lines of sales.

### A sale recorded after the close

A sale can reach Publira after the month it was made in was closed: a purchase that was still being completed as the month ended, or a subscription payment that falls in a month already closed. The closed statement cannot change, so the next month closed after it counts the sale as one of its own, on the same lines as its own sales of the episode and at the shares as they stand at that close. A subscription payment counted this way is shared among the episodes its subscriber finished in its period, as they stand at that close.

Such a sale is counted once. No statement after the one that counted it counts it again, and a refund of it afterwards is taken off as an adjustment of the line that counted it. As with refunds, only a later month counts it: a month closed out of order, before the month of the sale, leaves it to the next month closed after both.

### Tax and withholding

Once a Tenant admin sets a **Tax rate (%)** under [Settings › Tax and invoices](./3-setup/1-settings.md#tax-and-invoices), every sale and subscription payment records the rate in effect when it was made, as [Selling episodes](./4-selling-episodes.md#tax-included-in-prices) describes, and the statement follows it:

- **A line per tax rate.** A line counts the sales or payments of one rate, the one each recorded. A month whose rate changed has a line per rate for each credit, the line of the sales made without a rate first. An adjustment has the rate of the line it adjusts.
- **The tax a line's payout includes.** A line's **Tax** is its payout less its payout without tax at the line's rate, which is rounded down to the smallest unit of the currency. On an adjustment, it is the tax the adjustment takes off the line it adjusts, so a line and its adjustments together include the tax of what they pay together. A line of sales made without a rate has no tax.
- **Withholding on each Author's subtotal.** Where a **Withholding rate (%)** is set, each Author is withheld that rate of their payout less the tax it includes, rounded down to the smallest unit of the currency, and nothing when their payout is not above its tax. At 10.21%, an Author paid ¥2,200, of which ¥100 is tax, is withheld ¥214.
- **The rate a closed statement keeps.** A closed statement keeps the withholding rate it was closed with, as it keeps the time zone, so a rate changed afterwards reaches only the months closed after the change. The open month withholds at the tenant's rate as it stands.

Publira works these amounts out and states them; paying the tax and the withheld amounts is the tenant's to do, outside Publira, as paying the Authors is. A tenant that sets neither rate sees its statements exactly as before: no tax, no withholding, and the same CSV columns.

### Reading the open month

**Royalties** opens on the month after the newest closed statement, or on last month when nothing has been closed yet. **Month**, with **Show**, opens any other month that is not closed and has started.

**Open month** gives four totals, and two more where the month states [tax and withholding](#tax-and-withholding):

| Total | What it is |
| --- | --- |
| **Sales** | Every sale of the month, at its price, including sales of episodes that credit no Author, and every [subscription payment](#subscription-payments) the month shares |
| **Refunds** | The refunds on those sales and payments |
| **Refund adjustments** | What the month takes back of the sales and the subscription payments of closed months refunded since their close, less what it puts back for refunds that failed afterwards, as [A refund after the close](#a-refund-after-the-close) describes, each counted once: negative when the refunds outweigh, and positive when the failed refunds do |
| **Payout to authors** | What the month owes its Authors, the sum of the lines below, adjustments included. The rest of **Sales** after **Refunds** and **Refund adjustments** is the publisher's |
| **Tax in payouts** | The tax **Payout to authors** includes, the sum of the lines' tax. Shown only where a line has a tax rate |
| **Withholding** | What is withheld from the Authors, the sum of their withholding. Shown only where a withholding rate applies |

**Lines by author** groups the month by Author, with a line for each credit on an episode that sold in the month and a **Subtotal** for the Author. Each line gives the **Series**, the **Episode**, the credit's **Role**, the number of **Sales**, the **Gross** amount, the amount **Refunded**, the **Share**, and the **Payout**. An Author credited twice on the same episode, in two roles, has a line for each. An episode readers tipped in the month has a line for the tips beside its line of sales, which says **Tip** under its episode, and an episode the month shared subscription payments to has a line for those, which says **Subscription share**. An adjustment comes after the month's own lines in its Author's group, says **Refund adjustment for** the closed month under its episode, and counts in the Author's **Subtotal**. An Author with a line of tips or of subscription payments has a **Sales subtotal** above their **Subtotal**, and a **Tip subtotal** and a **Subscription subtotal** where they have lines of those, each counting the lines of its kind and the adjustments to them.

Where a line has a tax rate, every line also gives its **Tax rate** and its **Tax**, `—` on a line of sales made without a rate, and each Author's **Subtotal** the tax of their lines. Where the month states tax or withholding, **Payouts by author** above the lines gives each Author's **Payout**, the **Tax** it includes, and the **Withholding** from it, and says the rate it withholds at.

Above the totals the screen says where the month stands:

- **This month is still in progress.** It can be closed five minutes after its last day is over in the tenant's time zone.
- **This month is over and ready to close.** **Close month** closes it.
- **This month closes automatically on** a date. The month is closed by `publira worker` on that date, and the console offers no way to close it by hand.

![Royalties showing January 2026: Closed statements and Closing settings at the top, the Month field with Show, the open month with Provisional CSV and the note that the amounts may change, its Sales, Refunds, Refund adjustments, and Payout to authors, This month is over and ready to close with Close month, and Lines by author, with each Author's line of sales and line marked Subscription share, followed by their Sales subtotal, Subscription subtotal, and Subtotal.](./reports-and-royalties-open-month.png)

### Before you close a month

Closing a month fixes it as it stands at that moment, and nothing that happens afterwards reaches it. Check, before closing:

- **The credits and shares.** The statement takes each share as it stands when the month is closed, not as it stood when the episode sold. Change a share before the close and the whole month is paid at the new share; change it after, and only the open months are.
- **The refunds you expect.** A refund recorded after the close is taken off the next statement rather than the closed month, as [A refund after the close](#a-refund-after-the-close) describes, so the Author is paid for the sale first and the payout comes back out of a later month. Wait for a refund you know is coming to have it counted in its own month.
- **That the month is over.** A sale made late on its last day counts in the tenant's time zone, which may not be yours. A month can be closed five minutes after it ends, so that a purchase still being completed as it ends is counted in it.

Close the months in order. The console offers the month after the newest statement for this reason, and a month passed over has to be picked with **Month** to be closed later.

### Closing a month

1. Open **Reports** › **Royalties**. The month shown is the one to close next.
2. Check that it says **This month is over and ready to close**, and read through **Lines by author**.
3. Choose **Close month**. The dialog states the **Payout to authors** that will be fixed. Choose **Close month** again to confirm.

![The dialog that closes a month, giving the payout to authors that will be fixed, with Cancel and Close month.](./reports-and-royalties-close-month.png)

If **Payout to authors** has changed since the dialog opened, because a refund or a purchase was recorded in the meantime, the month is not closed. The page shows the month's figures as they are now, with a message saying that they changed. Check them and choose **Close month** again.

The console then opens the month's **Statement**, which shows **Closed on**, who closed it, and the same totals, **Payouts by author**, and lines as the open month had. **Payouts by author** counts every line of the statement, while an Author's **Subtotal** among the lines counts the lines on that page. The close is recorded in **Audit logs** as **Royalty month closed**.

![The statement of December 2025: Closed on, who closed it, and the time zone it was cut in, its totals, Download CSV, and each Author's lines as they stood at the close.](./reports-and-royalties-statement.png)

Once closed, a statement keeps each Author's, series', episode's, and role's name as it was at the close: renaming an Author, editing a share, refunding a purchase, or deleting a credit afterwards leaves it as it is. A refund recorded afterwards is taken off the next statement instead. A closed month cannot be reopened, by staff or by the operator. A mistake found afterwards is corrected outside Publira, in what the tenant pays.

**Closed statements** lists every closed month, newest first, with when it was closed, who closed it, and its totals, with **Tax** and **Withholding** columns where a statement on the page states them. A month closed automatically shows `—` under **Closed by**.

![Closed statements: December 2025, closed on 5 January 2026 by the tenant's admin, with its sales, refunds, refund adjustments, and payout to authors, and Download CSV.](./reports-and-royalties-closed-statements.png)

### Exporting a statement as CSV

**Download CSV** downloads a closed statement: on the **Statement** itself, or on its row in **Closed statements**. An open month is downloaded as a [provisional CSV](#exporting-an-open-month-as-csv) instead. A statement of more than 100,000 lines cannot be downloaded: **Download CSV** opens its **Statement** with a message saying so, and its lines are read there instead.

The file is named `royalties-<tenant>-<YYYY-MM>.csv`. It is UTF-8, with a byte order mark so that Excel reads it correctly, one row for each line of the statement under a header row, and no total row. A statement that states [tax or withholding](#tax-and-withholding) also has a row for each Author's subtotal after the lines, in the order of **Payouts by author**. Its columns are:

| Column | Holds |
| --- | --- |
| `period` | The month, `YYYY-MM` |
| `creator_id`, `creator_name` | The Author |
| `role_id`, `role_name` | The credit's role, empty for a credit without one |
| `series_id`, `series_title` | The series |
| `episode_id`, `episode_title` | The episode |
| `sale_count` | The number of sales |
| `gross_amount` | The sales, in the smallest unit of the statement's currency: yen for JPY, cents for USD |
| `refunded_amount` | The refunds on them, in the same unit |
| `share_percent` | The share, with two decimals, such as `12.50` |
| `payout_amount` | The payout, in the same unit |
| `currency` | The statement's currency, such as `USD`: the tenant's when the month was closed, and the only one whose sales it counts |
| `adjusted_period` | Empty for a line of the month's own sales. On an adjustment, the closed month it adjusts, `YYYY-MM`, and its amounts are the changes [A refund after the close](#a-refund-after-the-close) describes |
| `source` | `sale` for a line of sales, `subscription` for a line of [subscription payments](#subscription-payments), `tip` for a line of [tips](./4-selling-episodes.md#tips). An adjustment has the source of the line it adjusts |
| `row_type` | `line` on a line, `creator_subtotal` on an Author's subtotal. A subtotal fills `period`, `creator_id`, `creator_name`, `payout_amount`, `currency`, and the columns below, and leaves the others empty |
| `tax_rate_percent` | A line's tax rate, with two decimals, such as `10.00`. Empty on a line without one, and on a subtotal |
| `tax_amount` | The tax a line's payout includes, or the sum of an Author's lines' tax on a subtotal, in the same unit. Empty without a rate |
| `withholding_amount` | What is withheld from the Author, in the same unit, on the subtotal of a statement that withheld. Empty otherwise |

The last four columns are there only on a statement with a line that has a tax rate or that withheld anything. Any other statement, every statement closed before the install recorded tax among them, has the columns above them alone.

Names are as they were at the close, and the IDs keep a line tied to its Author and episode across renames. A cell that a spreadsheet would read as a formula is written so that it stays text. A statement downloads the same file every time, and each download is recorded in **Audit logs** as **Royalty statement CSV downloaded**.

### Exporting an open month as CSV

**Provisional CSV**, on the open month, downloads the month as it stands, so that its lines can be checked in a spreadsheet, beside the report **Revenue** [downloads](#downloading-a-report-as-csv), before the month is closed. The amounts may change until then: a later download differs wherever a sale, a refund, a credit, or a setting has changed since. The CSV with the final amounts is the one **Download CSV** gives for the statement once the month is closed.

The file is named `royalties-provisional-<tenant>-<YYYY-MM>.csv`, and only that name marks it as provisional. Its rows and columns are the ones [Exporting a statement as CSV](#exporting-a-statement-as-csv) describes, holding what the statement would hold if the month were closed at that moment. A month of more than 100,000 lines cannot be downloaded: **Provisional CSV** leaves the month on screen with a message saying so. Each download is recorded in **Audit logs** as **Provisional royalty CSV downloaded**.

### What a linked Author reads of a statement

A reader whose account is linked to an Author, as [Authors and Author roles](./1-catalog/4-authors.md#linking-an-author-to-a-reader-account) describes, can read that Author's part of every closed statement once the tenant turns on its Author pages and shows its Authors their sales. They read:

- For each closed month, the number of sales, the gross, the refunds, and the payout of the Author's own lines, each summed, adjustments included. A month that credited the Author nothing shows zeros.
- The Author's own lines of a month, in the order of the statement, with each line's series, episode, role, number of sales, gross, refunds, share, and payout, whether it is a line of sales, of [tips](./4-selling-episodes.md#tips), or of [subscription payments](#subscription-payments), and the month an adjustment adjusts.

They never read the statement's totals, another Author's lines, or the open month. Lines are as they were at the close, like everything else on a statement.

**Download CSV** on a month saves the Author's own lines of it in the file [Exporting a statement as CSV](#exporting-a-statement-as-csv) describes, with three columns left out: `creator_id` and `creator_name`, which would name the same Author on every row, and `role_id`. It has no tax or withholding columns and no subtotal row. `series_id` and `episode_id` hold the IDs the site's addresses carry rather than the internal ones the console's file holds. The file is named `royalties-<author>-<YYYY-MM>.csv`, after the Author's public ID and the month. A file holds at most 10,000 lines: past that, **Download CSV** leaves the month on screen with a message saying the download failed. In the app, **Share CSV** on a month hands the same file to the device's share sheet.

### Closing months automatically

**Closing settings**, on **Royalties**, chooses how months are closed:

- **Close each month myself**, the default: a month stays open until a Tenant admin closes it as above.
- **Close automatically**: each month is closed on the **Close day** of the following month, a day from 1 to 28 in the tenant's time zone.

Choose **Save the closing settings** to apply the choice; the change is recorded in **Audit logs** as **Royalty closing settings updated**.

![Closing settings, with Close each month myself chosen over Close automatically, and Save the closing settings.](./reports-and-royalties-closing-settings.png)

An automatic close happens on the first hourly pass of `publira worker` after midnight on the close day, closes the month exactly as **Close month** would, and records no one under **Closed by**. If the worker was stopped on the close day, it closes the months it owes when it starts again, oldest first. Without `publira worker` running, no month is closed automatically.

**Close automatically** applies to the months that end after it is chosen. A month already over when you switch stays a manual close: close it from **Royalties** as above. Choose a **Close day** that leaves time for the checks in [Before you close a month](#before-you-close-a-month), since no one is asked before the close, and fix a share before that day rather than after.
