---
title: Series
description: Create a series, give it a title and synopsis in each of the site's languages, decide when and where it is shown, set its age rating, reading direction, comments, cover image, Free if you wait, and Free after publication, and sell its episodes in volumes with links to where their printed books are sold, and delete a series that holds nothing.
published: 2026-10-07
updated: 2027-01-02
---

A series is the work a reader follows: it has a title, a synopsis, a cover, a label, and its Authors, and it holds the episodes readers open. **Series**, in the sidebar's **Catalog** group, lists the tenant's series, newest first, twenty to a page. **Title or ID**, **Serialization status**, **Age rating**, and **Label** above the list narrow it.

**Title or ID** searches every series of the tenant, not only the page on screen. It finds a series by any part of its title in the site's default language, whatever the case of its letters, or by its whole ID. The ID stands under each title in the list and in the address of the series' page, and tells two series with the same title apart.

Each row opens the series with **Edit**, or **View** for an Auditor, and its episodes with **Episodes**. A row's **Status** is **Published** once the series' **Publication date and time** has passed, **Scheduled** while that time is still ahead, and **Draft** without one. A series not shown on both the site and the app carries **Web only** or **App only** beside its title.

![The Series list: Create series and Import from a ZIP at the top, the Title or ID search and the Serialization status, Age rating, and Label filters with Apply and Reset, and rows giving each series' title with its ID under it, label, publication time, reading period, synopsis, serialization status, age rating, and status, with Edit and Episodes.](./series-list.png)

## Creating a series

Choose **Create series**. The form is the same one the series is edited with later, and every field on it can be changed afterwards. Choose **Create series** at the bottom to save it, which opens its edit page.

Once the series exists, its edit page saves it with **Update series**. When the series is saved elsewhere after that page was opened — by another member, in another browser tab, or by a system through an API key — **Update series** saves nothing and says that the series changed while the page was open, so the other save is not undone. Reload the page to see the series as it is now, and make the change again.

The title and synopsis are written in the site's default language. A title and synopsis in the site's other languages are added once the series exists, as [Titles in other languages](#titles-in-other-languages) describes.

![The top of the Create series form: Title, Reading period, Rental period, Bundle discount, Synopsis, Authors with Add author, and Label.](./series-create-form.png)

### What readers see first

- **Title**: up to 255 characters.
- **Synopsis**: the description on the series page, up to 10,000 characters.
- **Authors**: the people credited on the series, each in a role, as [Authors and Author roles](./4-authors.md#crediting-authors) describes. The percentage beside each is their share of the sales of the series' episodes, which [Reports and royalties](../6-reports-and-royalties.md#what-an-author-is-owed) explains. These credits are copied onto each episode when it is created: changing them later leaves the existing episodes as they are.
- **Label**: the imprint the series is published under. A series must have one, so create a label first, as [Labels](./3-labels.md) describes.
- **Genres**: any number of the tenant's genres, shown in the order set under **Genres**.
- **Tags**: up to 20 free words, each up to 50 characters, that readers can browse by. A tag that matches one already in use, ignoring case, is filed under it.
- **Cover image**: a JPEG, PNG, or WebP image of at most 10 MB and at least 2400 × 3200 pixels. On an install that runs the image processing service, HEIC, AVIF, and JPEG XL images are taken as well. It is offered on this form only when creating the series; afterwards it is changed on the **Cover image** tab, as [The cover image](#the-cover-image) describes.

![The Genres field, searched for the tenant's genres, and the Tags field with its Add button.](./series-genres-and-tags.png)

![The Cover image field of the Create series form: an upload preview and the file picker, with the formats and sizes it takes.](./series-cover-image-field.png)

### Publication date and time

**Publication date and time** is what makes a series public. It is read in the tenant's time zone, which the field names.

![The Publication date and time field, empty, with the note that an empty field keeps the series unpublished and that the time is read in the tenant's time zone.](./series-publication-date.png)

- **Empty**: the series is hidden. Its page answers as if it did not exist, and none of its episodes can be read, whatever their own state.
- **A time that has passed**, or the current time: the series is public as soon as it is saved.
- **A time in the future**: the series stays hidden until then. `publira worker` looks for series whose time has passed once a minute and refreshes the site's cached pages, so its lists and its top page include it within about a minute of that time.

Clearing the field later takes a public series off the site again, with its episodes. This is how a series is withdrawn while it has an episode or a volume, or while anything else refers to it: until then it cannot be deleted, as [Deleting a series](#deleting-a-series) describes.

When a hidden series becomes public, for the first time or again, the episodes published while it was hidden are announced to the readers following them, the series, or an Author credited on them, and are dated from the moment the series became public. An episode announced while the series was public before keeps its date and is not announced again. [Episodes](./2-episodes.md#when-a-scheduled-episode-appears) describes who is told.

### Shown on and Sold on

**Shown on** decides where readers can find the series: **Web and app**, **Web only**, or **App only**. A new series starts on **Web and app**. On a surface it is not shown on, the series and its episodes do not exist for the reader, and an episode can narrow this setting but never widen it.

**Sold on** decides where its paid episodes can be bought. It starts on **Follow the tenant setting**, which follows **Where episodes are sold** under **Payments** › **Payment methods**, including after that changes. [Selling episodes](../4-selling-episodes.md#where-episodes-are-sold) covers both settings and why a tenant with an app might keep a series on the site alone.

![The Shown on field set to Web and app, and the Sold on field set to Follow the tenant setting.](./series-shown-on-and-sold-on.png)

### Serialization status and update schedule

**Serialization status** is **Ongoing**, **Completed**, or **On hiatus**. Readers see it on the series page and can filter the series list by it. It changes nothing else: a **Completed** series can still be given episodes.

**Update schedule** marks the weekdays a new episode is expected on. The series page then reads "Updates on" followed by those days, and the series is listed under each of them in **Browse by weekday** on the site's top page. With no day checked, the series page says nothing about a schedule, and the series is under no day. Nothing publishes an episode on those days: that is still each episode's own **Publication date and time**.

![The Serialization status field set to Ongoing, and the Update schedule with a checkbox for each weekday, none of them checked.](./series-serialization.png)

### Age rating

**Age rating** is **All ages**, **R15**, or **R18**. A series rated **R15** or **R18** carries the rating on the site and in the app, and its pages ask the reader to confirm their age before they open. Until a reader has confirmed it, rated series are also left out of the site's top page and the app's **Home**, of search results, which say that some were hidden, and of the reader's recommendations, reading history, and new episodes from their follows. The lists of a label, an Author, a genre, or a tag keep them, with the rating and without the synopsis, so a reader can open one there and confirm.

![The Age rating field set to All ages, with what All ages, R15, and R18 each ask of a reader.](./series-age-rating.png)

Whether confirming is enough, or the reader must also be signed in with a date of birth that proves their age, is decided for the whole tenant by **Ratings that need a proven age**, as [Settings](../3-setup/1-settings.md#age-verification) describes. A series cannot set this for itself.

### Comments

**Comments** decides how readers' comments on the series' episodes are published: **Do not accept comments**, **Publish straight away**, or **Publish after approval**. It starts on **Follow the tenant setting**, which follows **How comments are published** under **Settings**, including after that changes, as [Settings](../3-setup/1-settings.md#reader-comments) describes. Approving and moderating the comments is covered in [Comments](../2-readers/2-comments.md).

![The Comments field set to Follow the tenant setting, which shows the tenant's choice, Do not accept comments, in brackets.](./series-comments.png)

A choice made here applies to the series whatever the tenant setting is, so a series set to **Publish straight away** takes comments even while the tenant does not accept them.

### Reading direction and spreads

**Reading direction** is the way the series' pages are turned: **Right to left**, the way Japanese manga reads and the default, or **Left to right**. It sets the direction of a page turn, the order of the two pages in a spread, the progress bar, and which side the previous and next episode are on.

**Spreads start at page** decides where pages begin to be shown in pairs, on a screen wide enough for two. Pages before it are shown alone. `2`, the default, keeps the first page, usually the cover, on its own; `1` pairs from the first page. An episode with fewer pages than this is shown one page at a time.

![The Reading direction field set to Right to left, and Spreads start at page set to 2.](./series-reading-direction.png)

An episode can set its own of either, as [Page layout](./2-episodes.md#page-layout) describes. One that does not follows the series, including after it changes.

### Reading period

**Reading period**, in hours, is where the **Reading period** of each new episode in the series starts. A purchase keeps an episode open for the episode's own period, not the series': an episode can be given a different one when it is created or [changed later](./2-episodes.md#changing-the-price-and-reading-period), and changing the series' period later leaves the episodes already created as they are. A new series starts at `0`, which keeps a purchase open with no end. [Selling episodes](../4-selling-episodes.md#price-and-reading-period) describes how the period is used.

![The Reading period field set to 0, with the note that new episodes start with this period.](./series-reading-period.png)

### Rental period

**Rental period**, in hours, is where the **Rental period** of each new episode in the series starts. It rents no episode by itself: an episode is rented only once it is given a **Rental price**, and the period is then how long a rental keeps it open. As with **Reading period**, an episode keeps the value it was created with when the series' changes. `0`, where a new series starts, sets none, and a new episode's **Rental period** then starts empty. [Selling episodes](../4-selling-episodes.md#price-and-reading-period) describes the rental.

### Bundle discount

**Bundle discount**, in whole percent, is what a reader saves by buying the rest of the series in one checkout: every paid episode of it they do not own yet, for the sum of their prices less this percentage. `0`, where a new series starts, takes nothing off, and `99` is the most. A change applies from the next checkout, and reaches nothing a reader already bought. [Selling episodes](../4-selling-episodes.md#the-rest-of-a-series) describes the sale.

## Titles in other languages

A series has a title and a synopsis in each language the site offers, which a Tenant admin chooses under [**Settings**](../3-setup/1-settings.md#languages). Above the form on the **Basic information** tab, **Languages** has a tab for each of them, and the form below edits the title and synopsis of the one selected. The note under **Title** names that language. A language the series has no title in yet is marked **(not added)**: its tab opens the form with **Title** and **Synopsis** empty, and choosing **Update series** there adds them. Until it has one, readers in that language, on the site and in the app, see the series in another language, with a note saying so, and search engines are not told the series has a page in that language.

![The Languages tabs above the series form, English selected and the other languages marked as not added, and the Title field with the note naming the language it is written in.](./series-languages.png)

Every other field on the form belongs to the series rather than to one language, so changing it on any language's tab changes it for all of them. **Delete this translation**, beside the tabs, removes the selected language's title and synopsis, but not the last ones a series has.

The **Series** list, and the console's other screens that name a series, show its title in the site's default language. A series that has none in it is named in the language it was first written in, among those the site offers. A title in a language the site no longer offers is shown, to readers as well, only while the series has no other.

## The cover image

The **Cover image** tab of a series replaces or removes the image chosen when the series was created. Under **Cover image**, select a new image and choose **Update cover image**, or choose **Delete the current cover image** to leave the series without one. A new image must be a JPEG, PNG, or WebP image of at most 10 MB and at least 2400 × 3200 pixels. On an install that runs the image processing service, HEIC, AVIF, and JPEG XL images are taken as well. Saving the image changes nothing else about the series: a title, an Author, or a publication time saved on the **Basic information** tab after this tab was opened stays as it was saved.

The site does not show the image as uploaded. Saving it cuts four images of fixed shapes out of it, which **Aspect ratio images** below shows. Each slot is headed by the shape's name, with a line under it saying where that shape is used:

| Slot | At least | Where it is used |
| --- | --- | --- |
| **Portrait (3:4)** | 1200 × 1600 | The cover on shelves on the site and in the app, and on the series' page on the site |
| **Square (1:1)** | 1200 × 1200 | The small picture beside the series and its episodes in the site's lists, and, unless the series is rated **R15** or **R18**, one of the images the site offers search engines |
| **Landscape (16:9)** | 1600 × 900 | Wide banners on the site and in the app, and the small picture beside each episode on the series' page and at the end of an episode on the site |
| **Link preview (1200:630)** | 1200 × 630 | The preview shown when a link to the series or one of its episodes is shared. A series without one, or rated **R15** or **R18**, is shared with a card the site draws from its title, the logo, and the theme's colors, as [Link previews](../3-setup/2-branding.md#link-previews) describes |

Each shape is cropped from the centre of the image. To give one shape a different crop or a picture of its own, click its image under **Aspect ratio images** and select an image at least as large as the slot asks, in any format the cover image takes, which may be the same image as before. **Adjust the frame** then sets which part of it the shape shows, and **Replace** saves it, leaving the other three as they are. In a browser that cannot show the image, as most cannot show a HEIC image, there is no frame to adjust, and the shape is cropped from the centre. A shape can be replaced only once the series has a cover image, so upload one under **Cover image** first. Uploading a new cover image there replaces all four.

![A series' Cover image tab: the cover cut into its portrait, square, landscape, and link preview shapes, Delete the current cover image and Update cover image under them, and Aspect ratio images, where each shape's slot gives its size, where it is used, and Replace.](./series-cover-image.png)

Labels and genres have the same tab, with the same sizes. Where each shape is used differs for them, and the line under each slot says where for the record being edited: a label's square image is its tile in the app and the small picture beside it in the site's lists, and its portrait image is not shown anywhere yet, for example.

## Free if you wait

**Free if you wait**, below the series form on the **Basic information** tab, lets signed-in readers open the series' paid episodes free, one at a time, with a ticket that comes back after a wait:

- **Offer free tickets on this series** turns it on. Turning it off keeps the numbers below for the next time, and an episode a reader already opened with a ticket stays open until its time is up.
- **Hours until the next ticket**: how long after using a ticket a reader gets the next one, from 1 to 8760. It starts at `23`. A change applies from each reader's next use.
- **Hours an episode stays open**: how long an episode opened with a ticket stays readable, from 1 to 8760. It starts at `72`.
- **Newest episodes a ticket cannot open**: how many of the latest published episodes, counted back from the last one in the series' order, are kept for buyers. `0` lets a ticket open any paid episode.

Choose **Save free-if-you-wait settings** to save. While the tenant [requires review before publishing](./2-episodes.md#review-before-publishing), only a Tenant admin can save them. A reader holds one ticket per series, and tickets do not pile up while unused. A ticket cannot open an episode that is already free to everyone, one the reader can already open, or one their age does not allow. The series page tells readers how the tickets work, and marks the episodes a ticket cannot open with **No free ticket**. A signed-in reader also sees there whether their ticket is ready, or when the next one will be. After they use a ticket, the episode it opened says until when it stays open and when their next ticket is ready. These times are in the site's time zone.

![The Free if you wait section below the series form, with the switch that offers free tickets, the three numbers that govern them, and Save free-if-you-wait settings.](./series-free-if-you-wait.png)

[Selling episodes](../4-selling-episodes.md#free-reading-periods-and-free-if-you-wait) describes how tickets sit beside prices and free reading periods.

## Free after publication

**Free after publication**, below **Free if you wait** on the **Basic information** tab, makes each paid episode of the series free to everyone a set number of days after it was published:

- **Make episodes free after publication** turns it on. Turning it off keeps the numbers below for the next time.
- **Days after publication**: how many days after an episode is published it becomes free, from 1 to 3650. It starts at `30`.
- **Newest episodes that stay priced**: how many of the latest published episodes, counted back from the last one in the series' order, keep their price however old they are. `0` makes every paid episode free once its day comes.

Choose **Save free-after settings** to save. While the tenant [requires review before publishing](./2-episodes.md#review-before-publishing), only a Tenant admin can save them. The worker opens each episode on its day by adding a free reading period to it, which the episode's [Free reading periods](./2-episodes.md#free-reading-periods) lists as **By the series rule** and which cannot be deleted there. The period lasts as long as the rule covers the episode: saving the rule turned off, or with numbers that leave an episode out, prices those episodes again at once, and an episode that later moves among the newest is priced again on the worker's next pass. A free reading period scheduled by hand stays as it is, and the rule's period starts where it ends.

![The Free after publication section below Free if you wait, with the switch that turns the rule on, the days after publication, the newest episodes that stay priced, and Save free-after settings.](./series-free-after-publication.png)

## Volumes

A volume is a run of the series' episodes sold together, in one checkout, at a price of its own. Buying a volume opens every episode it holds, for good: a volume is never rented and has no reading period. An episode is in one volume at most, and stays on sale on its own beside it.

The **Volumes** tab of a series lists its volumes in their order, each with its cover, its price, how many episodes it holds, how many bookstore links it has, and whether it is **On sale**. Drag a volume by its handle to change the order, which is saved as soon as it is dropped. An Auditor sees the list without the handles, and opens each volume with **View**.

![The Volumes tab of a series: the Create volume form with Title and Price, and two volumes, one on sale holding two episodes with two bookstore links and one not on sale holding none, each with Edit.](./series-volumes.png)

### Creating a volume

Under **Create volume**, enter a **Title**, up to 255 characters, and a **Price** in the tenant's currency, which has to be more than `0`. Choosing **Create volume** opens the new volume. It holds no episodes and is not on sale yet. A series holds at most 100 volumes.

The volume's screen has five parts:

- **Details** changes the title and the price together, with **Update volume**. A new price applies to purchases made after it is saved.
- **Episodes** is the list of what the volume holds, as described below.
- **Cover image** takes a JPEG, PNG, or WebP image of at most 10 MB and at least 2400 × 3200 pixels, cut into the same four shapes as [the series' cover image](#the-cover-image). On an install that runs the image processing service, HEIC, AVIF, and JPEG XL images are taken as well. A volume without one is shown with the series' cover image.
- **Bookstore links** lists where the volume's printed book is sold, as described below.
- **Sale** puts the volume on sale, or takes it off.

### Choosing the episodes

Under **Episodes**, search the series' episodes in **Add an episode** and choose **Add** to put one at the end of the list. Drag an episode by its handle to change its place in the volume, and take one out with the button at the end of its row. Nothing is saved until **Save episodes**. Drafts and scheduled episodes can be added as well as published ones.

An episode another volume holds is not offered: take it out of that volume first.

Once a volume has been on sale, the episodes it held cannot be taken out of it any more, even after it is taken off sale. A reader who started a checkout while it was on sale can still complete it, and the purchase opens what the volume holds. Episodes can still be added and reordered.

![The Episodes section of a volume that has been on sale: two episodes, each with its handle and its place in the series and no way to take it out, the Add an episode search, and Save episodes.](./series-volume-episodes.png)

### Bookstore links

Under **Bookstore links**, **Add a link** adds a row at the end of the list. Give each row a **Label**, the words its button says, such as the bookstore's name, of 1 to 50 characters, and a **URL** that starts with `https://`, of at most 2,048 characters. A volume has at most 10 links. Drag a link by its handle to change its place in the list, and take one out with the button at the end of its row.

Nothing is saved until **Save bookstore links**, which saves the list as it stands, in its order: saving with every row taken out leaves the volume with none. When a row cannot be saved, the message under its field names the row, and nothing in the list is saved. Whether a URL answers is not checked.

While the volume is on sale, the series page lists its links under the volume, beneath **Buy the book**, in the list's order, on the site and in the app. Each is a button carrying its label, which opens the bookstore in a new tab on the site, and in the device's browser from the app, never inside the app.

![The Bookstore links section of a volume: two links, each with its handle, its Label and URL, and the button that takes it out, then Add a link and Save bookstore links.](./series-volume-bookstore-links.png)

### Putting a volume on sale

Under **Sale**, **Put on sale** offers the volume to readers, and **Take off sale** stops offering it. A volume holding no episodes cannot be put on sale. Taking a volume off sale takes back nothing a reader already bought. The first time a volume goes on sale, a dialog asks for confirmation, because from then on [the episodes it holds cannot be taken out](#choosing-the-episodes). Putting it on sale again later asks nothing.

A volume is sold only where every one of its episodes can be bought, since buying it buys each of them: if one of its episodes is sold on the site alone under **Sold on**, so is the volume. [Selling episodes](../4-selling-episodes.md#where-episodes-are-sold) describes where episodes are sold.

![The Sale section of a volume on sale, with the On sale status and Take off sale.](./series-volume-sale.png)

## Deleting a series

A Tenant admin deletes a series with **Delete this series**, at the end of the **Basic information** tab of its edit screen; an Editor or an Auditor is not offered it. The dialog asks for the series' title, the one in the site's default language that the **Series** list shows, and **Delete series** stays unavailable until it is typed exactly. Choosing it deletes the series with its titles and synopses in every language, its credits, genres and tags, cover images, Free if you wait and Free after publication settings, and its readers' follows. It leaves the site, the app, and the search index at once, and the console returns to the **Series** list. A deletion cannot be undone, and **Audit logs** records it with the series' title.

![The dialog that deletes a series: what is deleted with it, which series are kept and that the reason is shown, the series' title typed into the confirmation field, Cancel, and Delete series.](./series-delete.png)

A series is deleted only once it holds nothing and nothing refers to it. While any of these does, the dialog says which instead of deleting it, with a link to where it is:

- An episode, whatever its state. Delete each one first, as [Deleting an episode](./2-episodes.md#deleting-an-episode) describes. **View its episodes** opens the series' episode list.
- A volume. A volume cannot be deleted, so a series that has one is kept. **View its volumes** opens the **Volumes** tab.
- A subscription plan whose **Opens** includes the series. Take the series out of what the plan opens, as [Subscription plans](../5-subscription-plans.md#changing-unpublishing-and-deleting-a-plan) describes. **View subscription plans** opens **Subscription plans**.
- A promotion code for the series that has not been deleted, or that a reader redeemed. Delete a code nobody redeemed, as [Selling episodes](../4-selling-episodes.md#watching-pausing-and-deleting-a-code) describes; a code that was redeemed keeps the series. **View promotion codes** opens **Promotion codes**.

The dialog names the first of these, in this order, so a series held by more than one is refused again for the next once the first is gone. A series that cannot be deleted is taken off the site instead, by emptying its **Publication date and time**.
