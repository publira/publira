---
title: Settings
description: Set the site's copy, time zone, languages, reader comments, review before publishing, episode page delivery, author pages, age verification, legal pages, reader sign-up, refused email addresses, crawler exclusions, search engine verification codes, and the tax and invoice details, tighten the platform's limits for the tenant, and choose what readers can show as their icon.
published: 2026-10-07
updated: 2027-01-02
---

**Settings**, under **Administration**, has three tabs. **General** holds what the tenant decides about its own site. **Limits and retention** holds the values the operator sets for every tenant, which a tenant may change within bounds. **Reader icons** holds what readers can show as their icon, and the icons the tenant offers them to pick from.

Each card on these tabs has its own save button and saves only its own fields, so save one card before you move on to the next. Every member of the staff can open **Settings**, but only a Tenant admin can save it. An Editor or an Auditor sees each card with "Only a tenant administrator can change this setting. You have read-only access."

![The Public site display card as an Editor sees it: its fields and Save the settings turned off, and the notice that only a tenant administrator can change the setting.](./settings-read-only.png)

## General

### Public site display

Three pieces of copy, each of which may be left empty:

- **Copyright notice**: shown at the foot of every page of the site, and of its sign-in screens.
- **Site tagline**: a short line shown on the sign-in, sign-up, and password screens, and on the picture a link to the site's home page is shared with (see [Link previews](./2-branding.md#link-previews)).
- **Site description**: shown in the site's footer, and given to search engines and link previews as the site's description.

Each language the site offers, as chosen under [Languages](#languages), has a tab under **Languages** with its own three pieces of copy. The card opens on the default language's tab, and a language with no copy of its own is marked **(not added)**. **Save the settings** saves the three fields of the open tab, and leaves the other languages' copy as it is. Save before you switch tabs: an edit that was not saved is not kept. Emptying all three fields and saving removes the language's copy.

The site shows a reader the copy of the language they read it in, and the default language's copy where that language has none. A language with copy of its own is shown only that copy: a field left empty on its tab stays empty there, rather than showing the default language's.

![The General tab of Settings: the Public site display card with a tab for each language the site offers, the English one open, Copyright notice, Site tagline, Site description, and Save the settings.](./settings-public-site-display.png)

### Time zone

**Time zone** is the zone every date and time is shown and entered in, both in the console and on the public site. A publication time entered on a series or an episode is read in it, and so is the time a banner stops, and the days the reports and the audit log are counted by. It also decides where one month's sales end and the next month's begin for royalties, and the calendar day a reader's age is counted on. Type a city or a region to narrow the list, and choose **Save the time zone**.

![The Time zone card: the Time zone field and Save the time zone.](./settings-time-zone.png)

Set it before the first sales: changing it later moves where the open month is cut, while a month already closed for royalties keeps the time zone it was cut in.

A new tenant starts on the platform's default time zone, which is `UTC` unless the operator chose another.

### Languages

**Languages** decides which languages the site offers its readers, and which of them it starts in.

**Languages offered** has a box for each language Publira is translated into: 日本語, English, 한국어, 简体中文, and 繁體中文. Tick the ones readers can use the site in. Switching a language off hides the page translations written in it, without deleting them, and they come back when the language is switched on again, as [Translations](./3-pages.md#translations) describes.

Readers see the ticked languages alone. The site's **Language** menu lists them, and so do the sitemap and the language links search engines read. An address in a language that is switched off, from a bookmark or a search result, opens the same page in the default language instead.

The tenant's app follows the same choice. It has no **Language** menu and reads the languages set on the reader's device instead: it opens in the first of them the site offers, and in the default language when the site offers none of them.

**Default language** is the language the site and this console start in for someone who has not chosen one. A reader or a member of staff who has already chosen a language keeps it. The default language is also:

- the language of the mail the tenant sends, invitations to new staff included;
- the language a new page is first written in.

The default language is always offered: its box stays ticked and cannot be cleared, and choosing a language that is not ticked as the default ticks it. The operator chose the default when creating the tenant, and a new tenant offers that language alone unless the operator chose more. **Save the languages** saves both.

![The Languages card: the Default language field, a box for each language under Languages offered with the default's ticked and turned off, and Save the languages.](./settings-languages.png)

### Reader comments

**How comments are published** decides whether readers can comment on episodes, and when others see a comment:

| Choice | What it does |
| --- | --- |
| **Do not accept comments** | Episode pages show no comment section, and no comment can be posted. A new tenant starts here |
| **Publish straight away** | A comment is readable by everyone from the moment it is posted |
| **Publish after approval** | Only its commenter sees a comment until a moderator approves it under **Comments**, as [Working the approval queue](../2-readers/2-comments.md#working-the-approval-queue) describes |

**Reports that remove a comment** is how many different readers must report a comment before it is hidden without waiting for staff. A hidden comment waits in the [report queue](../2-readers/2-comments.md#reported-comments) under **Comments**, its commenter still sees it, and staff can put it back. It starts at `3`; `0` leaves every removal to your moderators.

A series can set its own **Comments** choice on its form, which then applies to that series instead of this one. A series left on **Follow the tenant setting** follows any later change here. Choose **Save the comment settings** to save.

![The Reader comments card: How comments are published, Reports that remove a comment set to 3, and Save the comment settings.](./settings-reader-comments.png)

### Review before publishing

**Require review before publishing**, off on a new tenant, makes every episode wait for a Tenant admin's approval before it is published. With it on, saving an episode's publication time submits the episode for review, and it is published at that time only once a Tenant admin approves it; a Tenant admin can also return it with a comment saying what to fix. While it is on, only a Tenant admin can change a published episode's pages, title, price, free reading periods, campaign prices, layout, cover image, credits, or **Shown on** and **Sold on**, or a series' **Free if you wait** and **Free after publication**. [Review before publishing](../1-catalog/2-episodes.md#review-before-publishing) describes the round on the episode's edit screen.

Turning it on submits every scheduled episode for review, so none of them goes out until it is approved. Turning it off lets every scheduled episode be published at its time, whether it was in review, returned, or approved. Choose **Save the review setting** to save. Either way the console asks first, saying what happens to the scheduled episodes: choose **Save and require review** or **Save and stop requiring review** to go ahead.

### Episode page delivery

**Deliver episode pages as shuffled tiles**, off on a new tenant, cuts every episode page into tiles and sends readers the tiles in a shuffled order. The site, the app, and the console's preview put them back together as they show the page, so an image saved from the reader holds only shuffled tiles. It makes pages harder to save, not impossible: it does not prevent a screenshot, or stop a reader from putting together the tiles their browser received.

An app from before the site could shuffle pages does not put the tiles together, and shows its reader broken pages. Publish a version of your app that does, and turn this on once your readers have updated to it.

Choose **Save the page delivery setting** to save. Before turning it on, the console warns about older apps and asks first: choose **Save and shuffle pages** to go ahead. It covers every episode of the tenant, the published ones included, and turning it off sends the pages whole again.

Shuffling takes the platform's [image processing service](../../2-deployments/2-installing.md#the-image-processing-service-with-image-processor). Where the operator has not set one up, the card says so and the setting cannot be turned on. If the service is taken away while the setting is on, pages are sent whole, and the setting can still be turned off.

![The Episode page delivery card: Deliver episode pages as shuffled tiles, what it does not prevent, the notice about older apps, and Save the page delivery setting.](./settings-episode-page-delivery.png)

### Author pages

Two boxes, both off on a new tenant. **Show Authors their own pages** lets a reader linked to an Author open that Author's pages, as [Linking an Author to a reader account](../1-catalog/4-authors.md#linking-an-author-to-a-reader-account) describes. While it is off, those pages stay hidden, even when the second box is on.

**Show statements and sales figures** adds each episode's sales and the Author's part of every closed royalty statement to those pages. It can be saved while the pages are off, and it takes effect when the pages are turned on. With the pages on and this box off, the reader still sees the follower count and each episode's views and completions, and not the sales or the statements.

Choose **Save the author page settings** to save.

![The Author pages card: Show Authors their own pages, Show statements and sales figures, and Save the author page settings.](./settings-author-pages.png)

### Age verification

Every series has an **Age rating**: **All ages**, **R15**, or **R18**. **Ratings that need a proven age** decides how strictly the site holds a reader to it:

| Choice | R15 series | R18 series |
| --- | --- | --- |
| **Check no ages** | The reader confirms they are 15 or older | The reader confirms they are 18 or older |
| **Check R18 only** | The reader confirms they are 15 or older | Open only to a reader whose date of birth shows they are 18 or older |
| **Check R15 and R18** | Open only to a reader whose date of birth shows they are 15 or older | Open only to a reader whose date of birth shows they are 18 or older |

A new tenant starts on **Check no ages**. A series rated **All ages** is never gated.

To "confirm", a reader presses **I am 15 or older** or **I am 18 or older**, and the browser remembers it for the site. To "prove" an age, a reader signs in and has a date of birth saved on their account. A reader can give it when signing up or later in their settings, and cannot change it once it is saved. A reader without a date of birth is offered **Add your date of birth**, and one who is too young is told the work is not available for their age. A reader whose date of birth was entered wrongly contacts the site, and a Tenant admin corrects it from the reader's page under **Readers**.

Choose **Save the age verification** to save.

![The Age verification card: Ratings that need a proven age and Save the age verification.](./settings-age-verification.png)

### Terms and privacy policy

**Terms of service** and **Privacy policy** each name one of the tenant's published pages. The site and the app link to them, and a reader agrees to them when creating an account, and again when a new version of either asks readers to agree to it, as [Publishing a new version](./3-pages.md#publishing-a-new-version) describes. Write and publish the pages first, as [Pages](./3-pages.md#the-terms-of-service-and-the-privacy-policy) describes, then choose them here and choose **Save the terms and privacy policy**. **None** leaves either one unset.

![The Terms and privacy policy card: a Terms of service and a Privacy policy field, each naming one of the tenant's pages, and Save the terms and privacy policy.](./settings-terms-and-privacy-policy.png)

If a page chosen here is later taken off the site, the card says that nothing links to it any more, and sign-up stops asking readers to agree to it. Publish it again, or choose another page.

### Reader sign-up

Whether visitors can create a reader account on the site. Close sign-up to keep the site serving the readers it has while no new one is let in, for a site opened to an invited group before its launch, or while a wave of unwanted sign-ups is dealt with. Readers who already have an account keep signing in, buying, and reading.

- **Accept new readers** is on until you turn it off. While it is off, nobody can create an account on the site, with an email address or with a first sign-in with Apple, Google, or Microsoft. The site's sign-up page shows **Sign-up is closed** and your message in place of the form, and **Sign in** shows the same notice where it would offer **Sign up**.
- **Message while sign-up is closed** is the text visitors see, up to 1000 characters, shown as written with its line breaks. Leave it empty and the site says "This site is not accepting new accounts right now." The message is kept while sign-up is open, so closing it again shows the same text.

Choose **Save the sign-up settings** to save. While sign-up is closed the card says so above the switch: "Sign-up is closed. Nobody can create a new reader account on the site, with an email address or with Apple, Google, or Microsoft, until you open it again." Turning the switch back on and saving opens sign-up at once.

![The Reader sign-up card: Accept new readers switched on, an empty Message while sign-up is closed, and Save the sign-up settings.](./settings-reader-sign-up.png)

Saves are recorded in the [audit log](./8-audit-log.md) as **Reader sign-up updated**.

### Refused email addresses

Addresses that readers cannot sign up with or change their email address to, and that staff cannot change their console address to under [Your account](./9-your-account.md#changing-your-email-address). A reader who tries one is told "This site does not accept this email address. Use another email address."

- **Refuse disposable email domains** refuses the domains of throwaway mail services, from a list the platform keeps. If the operator has set no list, the switch says it has no effect.
- **Addresses and domains to refuse** takes one entry per field, up to 1000. An entry with `@` is one address, and also refuses that address with a `+tag` added. Any other entry is a domain, such as `example.net`, and also refuses its subdomains. Pasting several lines into a field adds a field for each line. There are no wildcards.

Choose **Save the refused email addresses** to save. The list applies to the next sign-up or address change. Readers and staff whose accounts already have a refused address keep their accounts.

![The Refused email addresses card: Refuse disposable email domains, a field for an address or a domain with Add an address or domain, and Save the refused email addresses.](./settings-refused-email-addresses.png)

A first sign-in with Apple, Google, or Microsoft that would create an account with one of these addresses is refused too. A reader who already has an account keeps signing in with Apple, Google, or Microsoft, whatever its address. Only a Tenant admin can see this card's contents.

### Crawler exclusions

What the site's `robots.txt` asks crawlers to stay away from. A crawler that follows `robots.txt` stops fetching what is excluded here. Nothing is hidden from readers, and a crawler that ignores the file can still fetch every page, so this is not a way to keep a page private.

- **Crawlers kept off the whole site** lists the crawlers Publira knows, grouped by what they fetch pages for: **AI training**, **AI assistants**, and **Image search**. Each one is named by the token its operator documents for `robots.txt`, with the operator under it. A ticked crawler is asked not to fetch any page of the site. The list is fixed by Publira; a crawler that is not on it cannot be added.
- **Paths kept from every crawler** takes one path per field, up to 100, such as `/drafts`. A path starts with `/` and also covers everything under it. Pasting several lines into a field adds a field for each line. There are no wildcards, and a path cannot hold spaces, `*`, `$`, `?`, or `#`. `/robots.txt`, `/sitemap.xml`, and `/sitemap` cannot be excluded, since crawlers need them to read the site.

Choose **Save the crawler exclusions** to save. Each path is saved without a trailing `/`, and the list is shown in alphabetical order.

![The Crawler exclusions card: Crawlers kept off the whole site with a box for each crawler under AI training, AI assistants, and Image search, a field for a path with Add a path, and Save the crawler exclusions.](./settings-crawler-exclusions.png)

Saves are recorded in the [audit log](./8-audit-log.md) as **Crawler exclusions updated**.

### Search engine verification

The codes Google Search Console and Bing Webmaster Tools give to prove that the site is yours. Each code that is set is added to every page of the site as a `<meta>` tag, which is the method both services call **HTML tag** or **HTML Meta Tag**.

- **Google Search Console** takes the tag Search Console shows when the site is added as a URL-prefix property, such as `<meta name="google-site-verification" content="…" />`.
- **Bing Webmaster Tools** takes the tag Bing Webmaster Tools shows, such as `<meta name="msvalidate.01" content="…" />`.

Paste the whole tag, or only its `content` value. Only the value is saved, and the field shows it once you leave it. A tag copied from the other service is refused. Leave a field empty to remove that tag from the site.

Choose **Save the verification codes** to save, then ask the service to verify the site.

![The Search engine verification card: a Google Search Console field and a Bing Webmaster Tools field, each with what to paste under it, and Save the verification codes.](./settings-search-engine-verification.png)

Only a Tenant admin can see this card's contents. Saves are recorded in the [audit log](./8-audit-log.md) as **Search engine verification updated**.

### Tax and invoices

The tax the tenant's prices include, what is withheld from its Authors' royalties, and the details its receipts are issued under. Every member of the staff sees what is saved here, and only a Tenant admin saves it.

- **Tax rate (%)** is the rate every price includes, such as `10`, with up to two decimal places. Prices stay as they are entered: a rate does not add tax to a price, it states how much of the price is tax. Leave it empty if the prices include none.
- **Withholding rate (%)**, such as `10.21`, is withheld from each Author's payout, less the tax it includes, when a month of royalties is closed. Leave it empty to withhold nothing.
- **Legal name** is the name the receipts are issued under, up to 200 characters.
- **Registration number** is the tenant's registration number under the qualified invoice system, such as `T1234567890123`, up to 32 characters without spaces.

Choose **Save the tax and invoice settings** to save. A rate applies to the purchases made from the moment it is saved; a purchase already made keeps the rate it was made at, so changing the rate or clearing it leaves every earlier purchase and its tax as they were. While a rate is set, the card says since when it has applied, such as "The current rate has applied since Jan 16, 2026, 12:00 AM." Saving the card with the rate unchanged leaves that moment as it is.

What a purchase records at the rate is in [Selling episodes](../4-selling-episodes.md#tax-included-in-prices), what a royalty statement states in [Reports and royalties](../6-reports-and-royalties.md#tax-and-withholding), and what the receipt says in [Email](./7-email.md#what-goes-through-it). A month of royalties records the withholding rate it is closed with, so set it before the close.

![The Tax and invoices card: Tax rate (%), Withholding rate (%), Legal name, and Registration number, each with what it is for under it, and Save the tax and invoice settings.](./settings-tax-and-invoices.png)

Saves are recorded in the [audit log](./8-audit-log.md) as **Tax and invoices updated**.

## Limits and retention

**Limits and retention** holds two forms:

- **Community limits**: how often one reader may post or report comments, rate episodes, write through the contact form, save their viewer's layout, and save their notification settings, and how long a reader is refused when posting the same comment again.
- **Retention periods**: how long withdrawn comments, content events, and daily and weekly ranking snapshots are kept before they are deleted.

Each group on these forms starts with **Use the platform default** ticked, and shows the operator's value beside it. A tenant on the default follows the operator's later changes. To set the tenant's own value, clear the box, enter the value, and save the form with **Save the community limits** or **Save the retention periods**. To return to the platform's value, tick the box again and save.

![The Community limits form: each limit with Use the platform default ticked and the platform's limit under it, and Save the community limits.](./settings-community-limits.png)

![The Retention periods form: each period with Use the platform default ticked and the days kept, and Save the retention periods.](./settings-retention-periods.png)

- A community limit can only be made stricter than the platform's: a lower count, or a longer duplicate comment window. A looser value is refused with a message that names the setting. If the operator later tightens the platform's limit below the tenant's, the platform's applies.
- A retention period can be longer or shorter than the platform's default, from 1 to 36500 days. **Content events** start at 30 days instead, and a shorter period is refused: the site's recommendations are built from the last 28 whole days of them.

Saving a period shorter than the one in effect deletes records at the next purge, and they cannot be restored, so the console asks first with "Delete older records?" and names the kinds of record affected. Choose **Save and delete** to go ahead. Ticking **Use the platform default** asks as well when the platform's period is the shorter one. A save that shortens nothing is made without asking.

If someone else saved the same form after you opened it, your save is refused with "These settings were changed elsewhere while this page was open. Reload the page and enter the change again."

What each limit and record is, and what each purge leaves in place, is explained from the operator's side in [Platform defaults and policies](../../3-operations/9-platform-policies.md#community). Saves on this tab are recorded in the [audit log](./8-audit-log.md) as **Community limits updated** and **Retention periods updated**.

## Reader icons

### Reader icon policy

**What readers can show** decides what a reader can show as the icon beside their name, on their comments and on their account:

| Choice | What it does |
| --- | --- |
| **Upload their own image** | A reader uploads an image of their choice. A new tenant starts here |
| **Choose a preset icon** | A reader picks one of the icons under [Preset icons](#preset-icons), and cannot upload an image |
| **No icons** | No reader shows an icon, and the site shows a plain outline for everyone |

Choose **Save the reader icon policy** to save. Saving **Choose a preset icon** or **No icons** takes down the icons that choice does not allow, so the console asks first with "Remove readers' icons?":

- **Choose a preset icon** removes every image readers uploaded. Readers who chose a preset keep it.
- **No icons** removes every icon readers show.

Choose **Save and remove** to go ahead. The console asks whichever policy the card shows as saved, since another Tenant admin may have changed it since the page was opened. A removed icon cannot be restored, so when the policy allows icons again, each reader chooses one again. **Upload their own image** removes nothing, and is saved without asking.

![The Reader icon policy card: What readers can show with Upload their own image, Choose a preset icon, and No icons, and Save the reader icon policy.](./settings-reader-icon-policy.png)

### Preset icons

The icons readers pick from under **Choose a preset icon**, up to 50. Presets can be added under any policy, so fill the set before switching to that policy: while it is empty, readers have nothing to pick.

To add one, choose a JPEG, PNG, or WebP image of 10MB or smaller under **Icon image**, and choose **Add the icon**. A square is cut from the centre of the image, and it has to be at least 128 × 128 px. Each preset is shown as the site draws an icon, with the size it is stored at.

To delete one, choose **Delete** under it and confirm with **Delete**. Readers who chose it are left without an icon, and show the plain outline until they choose another.

![The Preset icons card of a tenant that has none yet: No preset icons yet, the Icon image field, and Add the icon.](./settings-reader-icon-presets.png)

Saves on this tab are recorded in the [audit log](./8-audit-log.md) as **Reader icon policy updated**, **Reader icon preset added**, and **Reader icon preset deleted**.
