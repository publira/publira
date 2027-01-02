---
title: Episodes
description: Create an episode, add, replace, and delete its pages, import a series and its episodes from a ZIP, change its title in each language, its price, its reading period, its rental, and its preview pages, set its layout and preview its pages, give it a cover image of its own, set its credits and where it is shown and sold, give it free reading periods and campaign prices, publish it now or on time, see what goes out when on the calendar, and delete an episode nothing has to keep.
published: 2026-10-07
updated: 2027-01-02
---

An episode is what a reader opens and pays for: a run of page images with a title, a price, and a time it is published at. Episodes live inside their series. On the **Series** list, choose **Episodes** on the series' row to open them.

The list shows each episode as its position and title, with its status, **Draft**, **Scheduled**, or **Published**, its price, and, for a scheduled one, the time it is due. While the tenant [requires review](#review-before-publishing), a scheduled episode waiting for a Tenant admin's decision is marked **In review**, and one sent back **Returned**. An episode not shown on both the site and the app is marked **Web only**, **App only**, or **Not shown anywhere**, and a paid one with [preview pages](#preview-pages) is marked with their number, such as **Preview: 3**, so a preview set across a series can be checked at a glance. **Edit** opens the episode, or **View** for an Auditor. Its edit screen has two tabs: **Cover image**, which [The cover image](#the-cover-image) describes, and **Basic information**, which holds every other section of the screen.

![The episode list of a series: Create, Credits, Free reading period, Campaign price, Import from a ZIP, and Back to series at the top, Select all on this page, and a row for each episode with a checkbox, a drag handle, its position and title, its status and price, and Edit. The first episode is published, the second scheduled, with the time it is due, and the third a draft.](./episodes-list.png)

An episode is made of page images, whether the work is a comic or not. Novels written as text are not supported yet ([#505](https://github.com/publira/publira/issues/505)).

## The order of episodes

Episodes are listed, and numbered on the site, in the series' order. A new episode goes to the end. To move one, drag it by its handle. From the keyboard, focus the handle and press Space or Enter to pick the episode up, move it with the arrow keys, then press Space or Enter again to drop it, or Escape to put it back. The list shows twenty episodes to a page, and an episode can be moved only within its page.

The site numbers each episode by its position, **Episode** followed by the number, counting the episodes readers cannot see yet. Keep drafts and scheduled episodes at the end of the order, so that the published ones are numbered without gaps.

A new order reaches the site as soon as it is saved.

## Creating an episode

Choose **Create** on the episode list and fill in:

- **Title**: the episode's title in the site's default language, such as `A beginning morning`. The site and the app show the episode's [number](#the-order-of-episodes) before it, so leave the number out of the title. It can be [changed later](#changing-the-title), and given in the site's other languages there.
- **Price**: the price in the tenant's currency, which the field names, with no more decimal places than the currency has: `500` for 500 yen, `4.99` for 4.99 US dollars. `0` makes the episode free.
- **Reading period**: how many hours a purchase keeps the episode open. `0` keeps it open with no end. It starts at the series' [Reading period](./1-series.md#reading-period).
- **Rental price** and **Rental period**: what renting the episode costs, lower than **Price**, and how many hours a rental keeps it open. Leave **Rental price** empty not to rent the episode. **Rental period** starts at the series' [Rental period](./1-series.md#rental-period).
- **Preview pages**: on a paid episode, how many of its first pages anyone can read before buying it, as [Preview pages](#preview-pages) describes. It starts at `0`, which opens none. While **Price** is `0` the field is not offered, since a free episode opens all its pages.
- **Publication date and time**: when the episode is published, read in the tenant's time zone. Leave it empty to create a draft. A new episode has no pages yet, and an episode is never published without them, so a time that has already passed schedules it: it goes out once its pages are added, as [When a scheduled episode appears](#when-a-scheduled-episode-appears) describes. While the tenant [requires review](#review-before-publishing), a time entered here submits the episode for review, and a note under the field says so.
- **Shown on** and **Sold on**: where the episode can be found and bought, as [Shown on and Sold on](#shown-on-and-sold-on) describes. Both start by following the series.

![The Create episode form: Title, Price, Reading period, Rental price, Rental period, the note that a free episode needs no preview pages, Publication date and time, Shown on, Sold on, Create episode, and Create and add another.](./episodes-create-form.png)

**Price**, **Reading period**, the rental, and **Preview pages** can be [changed later](#changing-the-price-and-reading-period). [Selling episodes](../4-selling-episodes.md#price-and-reading-period) explains them.

Choose **Create episode**. The episode is created with the Authors credited on the series, and its edit screen opens to add its pages.

To enter several episodes in a row, choose **Create and add another** instead. The episode is created the same way, and an empty form for the next one in the same series opens. Nothing carries over from the episode before, its publication time included, so each stays a draft until it is given one of its own. **Create another episode**, on an episode's edit screen, opens the same empty form. When an episode cannot be created, the form stays open with what was entered.

## Changing the title

**Title**, at the top of the episode's edit screen, holds the episode's title in each language the site offers. **Languages** has a tab for each of them, and the field below holds the title in the one selected. Change it and choose **Update title**. The site and the app show the new title as soon as it is saved. A title cannot be left empty.

![The Title section of an episode: the Languages tabs with English selected and the other languages marked as not added, the Title field holding the episode's English title with a note below it that the episode's number is shown before the title and Saved. below that, and Update title.](./episodes-title.png)

Below the field, the section says whether the title in it is saved. A title you change and do not save is kept in the browser you typed it in, so a reload or a closed tab does not lose it: open the episode again and the field holds it, with a note that it is not saved yet. It is kept for you alone, for that episode and that language, and only **Update title** saves it. Once the episode's saved title changes, by your update or by someone else's, the kept title is dropped, so it never replaces a title it was not typed over. **Discard changes** puts the saved title back. A browser that cannot keep it, as some private windows cannot, says so below the field, and asks before you leave the screen.

A language the episode has no title in yet is marked **(not added)**. Its tab opens the field empty: enter the title and choose **Add translation**. Until then, readers of the site and the app in that language see the episode's title in another language. **Delete this translation**, beside the tabs, removes the selected language's title, but not the last one an episode has.

The episode list, and the console's other screens that name an episode, show its title in the site's default language.

## Changing the price and reading period

**Price and reading period**, on the episode's edit screen, holds the values the episode is sold on, with the same rules as when it was created: **Price** is in the tenant's currency, `0` making the episode free, and **Reading period** is a number of hours, `0` keeping a purchase open with no end. **Rental price** and **Rental period** hold the rental: emptying **Rental price** stops renting the episode, and on an episode that is not rented, **Rental period** offers the series' [Rental period](./1-series.md#rental-period), so renting it takes only a price. **Preview pages** holds the episode's [preview pages](#preview-pages). Change any of them and choose **Update price and reading period**. The site and the app sell the episode on the new values as soon as they are saved.

![The Price and reading period section of a paid episode: the Price, Reading period, Rental price, Rental period, and Preview pages fields holding the episode's values, and Update price and reading period.](./episodes-price-and-reading-period.png)

### Preview pages

**Preview pages** is how many of a paid episode's pages, counted from the first in reading order, anyone can read before buying it, signed in or not. `0` opens none, and the field refuses a negative number. A count larger than the pages the episode has is accepted, since pages are often added after the price is set: the field notes how many pages the episode has now, only those open, and each page added later opens as well, up to the count.

The field is offered only while **Price** is above `0`. A free episode opens all its pages anyway, so the field gives way to a note saying it needs no preview, and lowering **Price** to `0` and saving clears the count. Pricing the episode again offers the field at `0`.

A change applies to purchases made after it is saved. A purchase already made keeps the price it was paid and the time it expires, and a reader who opened the payment provider's checkout page before the change pays what that page shows. Changing the series' **Reading period** or **Rental period** does not change these.

An app that sells through the stores buys an episode as the store product of its price, so a new price, or a new [campaign price](#campaign-prices), may need a new product: see [Store products](../4-selling-episodes.md#selling-in-the-app).

## Adding the pages

**Add comic pages**, on the episode's edit screen, adds pages in one of three ways under **Upload method**:

- **Select multiple page images** takes several JPEG, PNG, GIF, or WebP files at once, chosen or dropped onto **Page images**. They are added in the order the browser hands them over, usually by file name, so check the order afterwards. On an install that runs the image processing service, HEIC, AVIF, and JPEG XL images are taken as well.
- **Use a ZIP** takes a ZIP file and adds the `.png`, `.jpg`, `.jpeg`, and `.gif` images inside it, in the order of their paths, so `page2.png` comes before `page10.png`. Other files in it are ignored, WebP images among them, and so are the files macOS adds to a ZIP it makes: those in a `__MACOSX` folder and those with a name starting with `._`. It may hold up to 1000 images. On an install that runs the image processing service, the `.heic`, `.heif`, `.avif`, and `.jxl` images inside it are added as well.
- **Use an ePub** takes an ePub file and adds the JPEG, PNG, GIF, or WebP images its pages show, in reading order, up to 1000 of them.

Choose **Add page images**, **Add a ZIP**, or **Add an ePub** to upload. Each image may be up to 20 MB, and one upload up to 128 MB, whichever of the three it is, so a whole episode can be added as one ZIP or ePub. The images a ZIP or ePub unpacks to may add up to 256 MB. One larger than that is added over several uploads; each adds its pages after the last one. An episode may have up to 1000 pages, and an upload that would take it past that adds none of its images. The card states these formats and limits under the file picker.

![The Add comic pages section: the series and episode the pages go to, the Upload method buttons, the Page images picker with its formats and limits, and Add page images.](./episodes-add-pages.png)

**Registered page images** shows the pages in order. Drag a page by its handle to move it. From the keyboard, focus the handle and press Space or Enter to pick the page up, move it with the arrow keys, then press Space or Enter again to drop it, or Escape to put it back. Under each page:

- **Replace** puts a new image in the page's place. Choose one JPEG, PNG, GIF, or WebP image of up to 20 MB under **New page image**, and choose **Replace page**. On an install that runs the image processing service, HEIC, AVIF, and JPEG XL images are taken as well. Every other page stays where it is.
- **Delete** takes the page out of the episode once **Delete page** confirms it. The pages after it move up one place. A deleted page cannot be brought back; add its image again to restore it.

![Registered page images: the episode's eight pages in order, each with its number, its size, a drag handle, and Replace and Delete.](./episodes-registered-pages.png)

Pages added to an episode that is already published, a page replaced or deleted, and a new order of its pages reach readers as soon as they are saved. While the tenant [requires review](#review-before-publishing), only a Tenant admin can make these changes to a published episode. A published episode with no pages shows readers that its pages have not been published yet.

Deleting pages leaves the episode's own **Spreads start** under [Page layout](#page-layout) as it was. If that page is now past the last one, the episode is shown without spreads until it has that many pages again.

## Importing from a ZIP

**Import from a ZIP**, on the **Series** list and on a series' episode list, creates a series and its episodes from one ZIP of page images, instead of creating each episode and adding its pages by hand. It is for moving a catalog from another service, or delivering a batch of episodes at once.

The ZIP holds the page images, in any folders, and a manifest named `publira-import.json` at its root:

```json
{
  "version": 1,
  "series": {
    "title": "The series title",
    "synopsis": "What the series is about",
    "locale": "en",
    "reading_direction": "rtl"
  },
  "episodes": [
    {
      "title": "A beginning morning",
      "price": 0,
      "scheduled_at": "2030-01-01T00:00:00+09:00",
      "pages": ["ep01/001.png", "ep01/002.png"]
    }
  ]
}
```

- `version` is `1`.
- `series` says where the episodes go. To create a series, give its `title`, and optionally its `synopsis`, its `reading_direction` (`rtl` or `ltr`, right to left unless stated), and the `locale` its text and the episodes' titles are written in, which is the tenant's default language unless stated. The series is created as a draft. To add to a series that exists, give only `{ "id": "<ID>" }`, with the ID the series has in its address, `/series/<ID>`, and at the top of its episode list. On a series' episode list the manifest has to name that series.
- `episodes` lists the episodes in the order they are created, after any the series already has. Each needs a `title` and its `pages`: paths inside the ZIP, exactly as stored in it, in reading order. `price` is written as in **Price**, in the tenant's currency, and is `0` unless stated. `scheduled_at` is a future time with its offset, and schedules the episode once all its pages are in; without it the episode stays a draft.

The manifest takes no other keys. Credits, covers, translations, genres, tags, and rentals are set in the console afterwards.

Choose the ZIP under **ZIP file**. The console checks it before sending anything, and lists everything it finds wrong by episode and path: a key the manifest does not take, a page missing from the ZIP, a path listed twice, a file that is not a JPEG, PNG, GIF, WebP, HEIC, AVIF, or JPEG XL image, and anything over the limits. Nothing is created until the ZIP passes. HEIC, AVIF, and JPEG XL pages pass this check everywhere, but an install that does not run the image processing service refuses them when their episode is imported. If a path you can see in the ZIP is reported missing, write the folder and file names in ASCII: some tools store other characters in a form the manifest cannot match.

![The Import from a ZIP dialog: its description, the ZIP file picker with the limits under it, the message that the ZIP is ready to create a series with two episodes, and Close and Import.](./episodes-import.png)

One ZIP may be up to 256 MB and list up to 200 episodes, an episode up to 1000 pages, and a page up to 20 MB. A larger catalog is imported over several ZIPs that name the same series by its ID. An install on Cloud Run takes at most 32 MiB in one ZIP until [#4239](https://github.com/publira/publira/issues/4239) is resolved.

Choose **Import** and keep the window open until the result appears, which may take several minutes: the ZIP is sent whole, and the console answers once the last episode is in. The result has a row for each episode, with **Imported**, **Failed**, or **Not started**.

The import is not all or nothing. Episodes are created in turn, the first failure stops the ones after it, and what was created stays. To go on, remove the imported episodes from the manifest and import the ZIP again. A failed episode that links to its edit screen was created and left as a draft, which may lack some of its pages: finish it there, adding the rest of its pages and its publication time, and remove it from the manifest too, or delete it and leave it in. If the connection is lost before the result appears, the import may still have finished, so check the series' episodes before importing again.

An imported episode is the same as one created by hand: the [audit log](../../3-operations/12-security/3-audit-logs.md) shows the same actions, and a scheduled one goes through [review](#review-before-publishing) if the tenant requires it.

## Page layout

**Page layout** sets the two things a series decides for its episodes, for this episode alone:

- **Reading direction**: **Follow the series**, **Right to left**, or **Left to right**.
- **Spreads start**: **Follow the series**, or **Set for this episode**, which asks for the page spreads start at, from 1 to the episode's last page. Add the pages first: an episode without any can only follow the series.

Choose **Update page layout** to save. A value that follows the series changes whenever the series does. [Reading direction and spreads](./1-series.md#reading-direction-and-spreads) describes what each does in the viewer.

![The Page layout section: Reading direction and Spreads start, both following the series, and Update page layout.](./episodes-page-layout.png)

The site shows two pages side by side only in a viewer at least 768 pixels wide and no taller than it is wide, and the app only on a tablet or a phone held sideways. Elsewhere pages are shown one at a time.

## Previewing the pages

**Preview**, at the bottom of the episode's edit screen, shows the episode's pages in the viewer the site uses: in their saved order, turned in the episode's reading direction, and paired into spreads from the page its layout starts them at. A draft or a scheduled episode previews the same way as a published one, so the pages can be checked before readers see them.

Turn the pages as a reader does on the site: with the arrow keys, by clicking near either edge of the viewer, or by clicking the middle of it to show **Previous page**, **Next page**, and the reading progress slider under the pages. From the keyboard, press Tab until the viewer has focus: the same controls show, and stay on screen until focus leaves the viewer. The preview follows the same rule for spreads as the site, so a wide enough window shows two pages side by side.

![The Preview section of an episode: the first page alone on the viewer, as the episode's spreads start from the second.](./episodes-preview.png)

A change saved on the edit screen — pages added, replaced, deleted, or moved, or an update to **Page layout** — shows in the preview once it is saved, and the preview starts again from the first page. A value chosen in **Page layout** but not saved yet does not show. An episode with no pages says so in the preview.

Everyone who can open the episode can turn its pages in the preview, including those who cannot change it.

## The cover image

An episode without a cover image of its own shows its series' [cover image](./1-series.md#the-cover-image) wherever the site and the app picture it, so a new episode needs nothing here. Give an episode one of its own where it should look different from its series. Where neither has a **Link preview (1200:630)** image, a link to the episode is shared with a card the site draws from the episode's title, as [Link previews](../3-setup/2-branding.md#link-previews) describes.

The **Cover image** tab of the episode's edit screen sets it. Under **Cover image**, select a JPEG, PNG, or WebP image of at most 10 MB and at least 2400 × 3200 pixels, and choose **Update cover image**. On an install that runs the image processing service, HEIC, AVIF, and JPEG XL images are taken as well. Saving cuts it into the same four shapes as a series' cover, at the same sizes, which **Aspect ratio images** shows: **Portrait (3:4)**, **Square (1:1)**, **Landscape (16:9)**, and **Link preview (1200:630)**. The line under each slot says where that shape of an episode's cover is used.

![An episode's Cover image tab: the Basic information and Cover image tabs under the note that an episode without a cover of its own shows its series' cover image, the episode's cover cut into its portrait, square, landscape, and link preview shapes, Delete the current cover image and Update cover image under them, and Aspect ratio images, where each shape's slot gives its size, where it is used, and Replace.](./episodes-cover-image.png)

Each shape is cropped from the centre of the image. To give one shape a different crop or a picture of its own, click its image under **Aspect ratio images** and select an image at least as large as the slot asks, in any format the cover image takes, which may be the same image as before. **Adjust the frame** then sets which part of it the shape shows, and **Replace** saves it, leaving the other three as they are. In a browser that cannot show the image, as most cannot show a HEIC image, there is no frame to adjust, and the shape is cropped from the centre. A shape can be replaced only once the episode has a cover image, so upload one under **Cover image** first. Uploading a new cover image there replaces all four.

To go back to the series' cover, choose **Delete the current cover image** and then **Update cover image**.

## Credits

**Authors**, on the episode's edit screen, lists the Authors credited on this episode, each in a role, with their share of its sales. A new episode starts with the series' credits, and is changed here on its own: a later change to the series' credits does not reach it. A credit added here is marked **Episode only**, for a guest who worked on this episode alone. Choose **Save authors** to save. An episode may have up to 100 credits.

![The Authors section of an episode: a credit naming an Author, a role, and a share, the authors' and the publisher's shares in total, Add author, and Save authors.](./episodes-credits.png)

The episode page on the site shows these credits, and the series page shows the series' own. The episode's credits are also the ones royalties are paid on, as [Reports and royalties](../6-reports-and-royalties.md#what-an-author-is-owed) describes, and an Author linked to a reader account can read the episodes credited to them, as [Authors and Author roles](./4-authors.md#linking-an-author-to-a-reader-account) describes.

To change the credits of many episodes at once, such as when an artist joins from episode 12, select the episodes on the list and choose **Credits**. Under **Operation**:

- **Add** credits an Author in a role on every selected episode that does not already have them in that role, with no share.
- **Replace** turns one credit into another.
- **Remove** takes a credit off.
- **Set share** changes a credit's share.

Choose the **Author** and **Role** the operation applies to, check the episodes under **Episodes**, which lists every episode of the series, up to 1000 at a time, and choose **Apply**. **Replace**, **Remove**, and **Set share** leave **Episode only** credits alone. The result says how many episodes changed, and why each of the others did not.

![The Edit credits on selected episodes dialog: Add, Replace, Remove, and Set share under Operation, the Author and Role fields, and the Episodes filter, with Cancel and Apply.](./episodes-bulk-credits.png)

## Shown on and Sold on

Each episode has its own **Shown on** and **Sold on**, which start by following the series:

- **Shown on** can narrow where the series is shown, but not widen it. An episode set to **Web only** in a series shown on **App only** is shown nowhere, and the screen warns about it. Choose **Update where it is shown** to save.
- **Sold on** can name a surface the series' own **Sold on** does not, but an episode is only ever sold where it is also shown. Choose **Update where it is sold** to save.

![The Shown on and Sold on sections of an episode, each following the series, with Update where it is shown and Update where it is sold.](./episodes-shown-on-and-sold-on.png)

Setting **Shown on** so that the episode is shown nowhere takes a published episode off the site without unpublishing it. [Selling episodes](../4-selling-episodes.md#where-episodes-are-sold) covers what readers see where an episode is not sold.

## Free reading periods

A free reading period opens a paid episode to everyone, signed in or not, between two times. The episode keeps its price, which applies again when the period ends. A period on a free episode does nothing.

**Free reading periods**, on the episode's edit screen, lists its periods as **Free now**, **Scheduled**, or **Ended**. To add one, enter **Starts** and **Ends**, both in the tenant's time zone, and choose **Add free reading period**. **Ends** must be after **Starts** and still in the future; **Starts** may be in the past, which makes the episode free from now. Two periods of one episode cannot overlap, though one may start exactly when another ends.

![The Free reading periods section of an episode with none scheduled: the Starts and Ends fields, the time zone they are read in, and Add free reading period.](./episodes-free-reading-periods.png)

A period cannot be edited. **Delete** it and add another; deleting a period that has started prices the episode again at once.

A period marked **By the series rule**, with no end, was added by the series' [Free after publication](./1-series.md#free-after-publication) rule, which opens each paid episode a set number of days after it was published. It has no **Delete**: it goes when the rule is turned off or no longer covers the episode, as [Scheduled and maintenance jobs](../../3-operations/10-scheduled-jobs.md#other-scheduled-jobs) describes.

To give many episodes the same period, choose **Free reading period** on the episode list. Under **Episodes**, choose **Selected episodes**, the episodes checked on the list, **First episodes**, the first so many in the series' order, or **All episodes**. Then enter **Starts** and **Ends** and choose **Add**. Nothing is added if the period overlaps one already on any of the episodes. While the tenant [requires review](#review-before-publishing), nothing is added for an Editor either if any of the episodes is published.

![The Add a free reading period dialog: Selected episodes, First episodes, and All episodes under Episodes, the Starts and Ends fields, and Add.](./episodes-bulk-free-reading-period.png)

The site shows a period from the moment it starts, and drops it the moment it ends: `publira worker` refreshes the cached pages at both ends, as [Scheduled and maintenance jobs](../../3-operations/10-scheduled-jobs.md#free-reading-periods-and-other-cached-pages) describes.

## Campaign prices

A campaign price sells a paid episode for less between two times. Buying the episode during the campaign charges the campaign price, on the site and in an app that sells through **In-app purchase** alike, and so does buying it with [the rest of its series](../4-selling-episodes.md#the-rest-of-a-series), before the series' **Bundle discount** is taken off, and the episode keeps its own **Price**, which applies again when the campaign ends. A rental keeps its **Rental price**, and a purchase made at the campaign price keeps the price it was paid.

**Campaign prices**, on the episode's edit screen, lists its campaigns with their price, as **On sale now**, **Scheduled**, or **Ended**. To add one, enter **Campaign price** in the tenant's currency, lower than the episode's **Price**, then **Starts** and **Ends**, both in the tenant's time zone, and choose **Add campaign price**. **Ends** must be after **Starts** and still in the future; **Starts** may be in the past, which puts the episode on sale from now. Two campaigns of one episode cannot overlap, though one may start exactly when another ends. A free episode has no price to cut, so the section offers no form on one.

![The Campaign prices section of a paid episode with none scheduled: the Campaign price field, the Starts and Ends fields, the time zone they are read in, and Add campaign price.](./episodes-campaign-prices.png)

A campaign cannot be edited. **Delete** it and add another; deleting a campaign that has started sells the episode for its own price again at once. Lowering the episode's **Price** to or below a campaign's price ends that campaign's effect, since the episode then sells for its own price.

To put many episodes on sale for the same price and period, check them on the episode list and choose **Campaign price**. Enter **Campaign price**, **Starts**, and **Ends**, and choose **Add**. Nothing is added if the price is not lower than every checked episode's **Price**, or if the period overlaps a campaign already on any of them. While the tenant [requires review](#review-before-publishing), nothing is added for an Editor either if any of them is published.

![The Add a campaign price dialog: the number of episodes checked on the list, the Campaign price field, the Starts and Ends fields, and Add.](./episodes-bulk-campaign-price.png)

Wherever the site quotes an episode's price, an episode under a campaign shows the campaign price, its own **Price** struck through beside it, and when the campaign ends in the tenant's time zone. The price is fixed when the reader starts buying, so a reader who starts after the campaign has ended pays the episode's own **Price**, which the payment page shows, even if the page they started from still quoted the campaign.

The site quotes a campaign from the moment it starts, and drops it the moment it ends: `publira worker` refreshes the cached pages at both ends, as [Scheduled and maintenance jobs](../../3-operations/10-scheduled-jobs.md#free-reading-periods-and-other-cached-pages) describes.

The app quotes a campaign on the series' episode list, on a locked episode, and in the offer of the next episode at the end of the one before: the campaign price, the episode's own **Price** struck through beside it, and when the campaign ends, written in the time zone of the reader's device as every time in the app is. It does so whether it sells through the web checkout or through [**In-app purchase**](../4-selling-episodes.md#selling-in-the-app), which buys the episode as the store product of the campaign price, so the store's payment sheet charges the price the app quotes.

## Publishing an episode

An episode is in one of three states:

| Status | What it means |
| --- | --- |
| **Draft** | It has no publication time. Readers cannot see it |
| **Scheduled** | It has a publication time still ahead, or a time that has passed and no pages yet. Readers cannot see it until it is published |
| **Published** | Its time has passed. Readers can open it, as long as its series is public and it is shown on their surface |

Until an episode is published, its page answers as if it did not exist, it is in no list, and the previous and next links of its neighbours skip it.

Its time is shown before it is published, though. While a public series has a scheduled episode, the series page on the site says when the next one comes out, beside the days the series is updated on, and so does the end of the series' latest episode. The time is that of the earliest scheduled episode, in the tenant's time zone, and it follows a change made under **Publishing settings**. Nothing else about the episode is shown, its title included. An episode that would not be published on the site at its time is left out: one with no pages yet, one shown on the app alone or nowhere, and, while the tenant [requires review](#review-before-publishing), one that is not approved. Leave an episode as a draft while its time should not be known.

![The top of a series page on the site: the title, the Author, the label, and, beside the number of episodes, "Next episode on" with the weekday, the date, and the time of the series' scheduled episode, above the buttons to start reading, follow, and share.](./episodes-next-episode.png)

### Setting the time

**Publishing settings**, on the episode's edit screen, sets or changes the time of an episode that already exists. Enter a time in the tenant's time zone, or empty the field, and choose **Update publication date and time**:

- **A time that has passed**, such as the current time, publishes a draft or a scheduled episode at once, unless the tenant [requires review](#review-before-publishing). It is announced to its followers and sent to the search index, just as a scheduled episode is when its time comes. A published episode stays as it is, so saving the section with the time it already shows changes nothing. An episode with no pages is not published: it is scheduled for that time, and goes out once its pages are added.
- **A time in the future** schedules the episode for that time.
- **An empty field** makes the episode a draft.

A published episode is taken off the site by the last two, as [Taking an episode off the site](#taking-an-episode-off-the-site) describes.

![The Publishing settings section: its note on what a time that has passed, a time ahead, and a blank field each do, the Publication date and time field, and Update publication date and time.](./episodes-publishing-settings.png)

The usual way to publish a new episode of a public series is therefore:

1. Create the episode with **Publication date and time** empty, as a draft.
2. Add its pages, set its layout, and check both in [Preview](#previewing-the-pages).
3. Under **Publishing settings**, enter the current time to publish it now, or the time it should go out, and save.

### When a scheduled episode appears

The episode is published by `publira worker`, which looks for episodes whose time has passed once a minute. An episode with no pages is passed over, so that no reader is told about an episode with nothing to read, and is published at the first pass after its pages are added. At that pass, the episode:

- Opens on its own page and in its series' episode list on the site, and in the app.
- Is announced to every reader following the episode, its series, or an Author credited on it, with a notification and a push notification on each of the site and the app it is shown on, and by email when it is shown on the site. Each reader's notification settings decide which of these reach them.
- Is sent to the search index.

So an episode scheduled for 12:00 is readable by about 12:01, and the site's lists, such as the series list ordered by **Recently updated**, show it from the same moment.

An episode with pages that is still **Scheduled** well after its time means the worker is not running, or is failing to publish it. Every member of staff then gets a notification titled "An episode could not be published". This is for the operator to fix, as [Scheduled and maintenance jobs](../../3-operations/10-scheduled-jobs.md#scheduled-publication) describes, and the episode goes out on its own once it is. To publish it without waiting, enter the current time under **Publishing settings** and save.

An episode published while its series is not public waits for the series, so that no notification leads to a page that is not found. It is announced when the series is published, whether from **Update series** or by the series' own **Publication date and time** arriving, and from then on it shows the moment the series became public as its publication date, since no reader could open it before. An episode its followers were already told about, while the series was public before, keeps its date and is not announced again.

An episode published while it is **Not shown anywhere** is announced to nobody, and is not announced later when it is shown. An episode shown on only one of the site and the app is announced there alone: readers see its notification in that one's notifications, and its push notification reaches only their browsers or only their phones. Where an episode is announced is decided when `publira worker` sends its notifications, and changing its **Shown on** after that does not move a notification already sent. Set where an episode is shown before its time.

### Review before publishing

A tenant can require a Tenant admin to approve every episode before it is published, so that what an Editor schedules is read by a second person first. Review is off until a Tenant admin turns on **Require review before publishing** under [**Settings**](../3-setup/1-settings.md#review-before-publishing), and while it is off an episode is published on its time alone, as above.

While review is required:

- **Saving a time submits the episode for review.** A publication time saved when the episode is created, or under **Publishing settings**, makes it **Scheduled** and puts it in review instead of scheduling it on its own. A time that has passed does not publish it at once either: it waits for a decision like any other. **Publishing settings** says so above its field while review is required, the **Create episode** form says so under its own, and the message after the save says that the episode was submitted. Every Tenant admin except the one who saved it gets a notification in the console titled "An episode is waiting for review", which names who submitted it.
- **A Tenant admin approves it or returns it.** The episode's edit screen has a **Review** section below **Publishing settings**. While the episode is in review, a Tenant admin sees a **Comment** field there with **Approve** and **Return**. An approved episode is published at its time by `publira worker`, as any scheduled one is, and one whose time has already passed is published the moment it is approved. Approve an episode once its pages are there: one approved with no pages stays **Scheduled**, and adding its pages sends it back to review, as any change after approval does. A comment is optional with an approval, and a return needs one saying what to fix. The member of staff who submitted an episode gets a notification in the console titled "An episode was approved" once someone else approves it, which says when the approval carries a comment.
- **A returned episode keeps its time and stays unpublished.** The member of staff who submitted it gets a notification in the console titled "An episode was returned for changes", and an email quoting the comment. Once it is fixed, they choose **Submit for review** under **Publishing settings**, which submits it again without moving its time. Saving another time submits it as well. Either way, the Tenant admins are notified again.
- **Every round is kept.** The **Review** section lists every round of the episode's review, oldest first: who submitted it and when, who approved or returned it and when, and the comment. The episode's current state is marked beside the section's title, **In review**, **Returned**, or **Approved**. Every member of the staff can read the section; an Auditor sees no control in it, and an Editor sees no **Approve** or **Return**.
- **A change after approval sends it back to review.** An approved episode whose pages, title, price, free reading periods, campaign prices, layout, cover image, credits, or **Shown on** and **Sold on** are changed, or that is given another time, needs approving again, since what was approved is no longer what would be published. The Tenant admins are notified as they are of any submission. Until its time, the edit screen of an approved episode says above those sections, to anyone who can change them, that a change sends it back to review, and the message after a save that sent it back says that the episode is in review again and will not be published until it is approved. **Credits** on the episode list says how many of the episodes it changed went back to review.
- **A published episode is changed by a Tenant admin alone.** A published episode is not reviewed again, so the same changes to it, which reach readers as soon as they are saved, are refused to an Editor and to an API key and left to a Tenant admin. An Editor can still take it off the site by emptying its time under **Publishing settings**, or give it a time still ahead, which puts it back in review. On its edit screen, an Editor finds those changes disabled under a note that says so, and **Credits** on the episode list marks the published episodes and applies nothing to a selection that holds one.
- **A series' free rules are a Tenant admin's alone.** [Free if you wait](./1-series.md#free-if-you-wait) and [Free after publication](./1-series.md#free-after-publication) open the published episodes of a series without payment, so an Editor cannot save either of them.
- **An episode waiting for review is not a failure.** It stays **Scheduled** past its time, and nobody is notified that it could not be published.
- **A draft is never in review.** Emptying the time under **Publishing settings** withdraws the episode from review along with its schedule.

Turning review on submits every scheduled episode for review, including any approved while review was on before, so none of them goes out until a Tenant admin approves it. Nobody is notified of these. Turning it off lets every scheduled episode be published at its time, whether it was in review, returned, or approved. While review is off, the edit screen shows no **Review** section and no **Submit for review**, and the episode list marks no episode **In review** or **Returned**.

Each submission, approval, and return is recorded in **Audit logs**.

### Episodes waiting for review

While the tenant [requires review](#review-before-publishing), **Waiting for review** on the Dashboard opens **Episodes waiting for review**, which lists every episode waiting for a Tenant admin's decision, across the series, soonest publication time first. Each row shows the series, the episode, when it is **Scheduled for**, and who submitted it and when. An episode that a Tenant admin has returned in an earlier round is marked **Returned before**. Choosing an episode's title opens its edit screen, where its pages are and a Tenant admin approves or returns it under **Review**.

**Scheduled for** may have passed: the episode is published as soon as it is approved. **Submitted by** shows a dash for an episode submitted by turning review on, and for one whose submitter's account has been deleted.

![Episodes waiting for review: three episodes of two series, soonest first, each with the time it is scheduled for, who submitted it, and when, and the second marked Returned before.](./episodes-in-review.png)

Every member of the staff can open the list. An approved or returned episode leaves it, and a returned one is back on it once it is submitted again. While review is off, the screen is not there.

### What goes out when

**Calendar**, in the sidebar's **Catalog** group, shows a month of the tenant's releases across every series. Each day lists the episodes that go out on it, or went out on it, with the series' title, the episode's title, and its status, **Scheduled** or **Published**, and choosing one opens its edit screen. While the tenant [requires review](#review-before-publishing), a scheduled episode also shows where it stands in review, **In review**, **Returned**, or **Approved**. A day is a day in the tenant's time zone, which the screen names, so an episode scheduled for 23:30 there is on that day wherever the person looking at it is. Drafts have no time and are not on it.

The calendar opens on the current month, with today marked. **Previous month** and **Next month** move a month at a time, and **This month** comes back. **Open calendar**, beside the Dashboard's **Publishing queue**, opens it as well. Every member of the staff can open it, and nothing is changed from it: an episode is rescheduled under its own **Publishing settings**.

![The Calendar for January 2099: Previous month, This month, and Next month beside the month, the note that days are counted in the tenant's time zone, and the month's grid with one scheduled episode on the 11th, under its series' title.](./episodes-calendar.png)

### Taking an episode off the site

An episode that has been sold, or that another record has to keep, cannot be deleted, as [Deleting an episode](#deleting-an-episode) describes. To take a published episode off the site instead:

- **Empty the field** under **Publishing settings** and save. The episode goes back to **Draft**.
- **Enter a time in the future** and save. The episode is off the site until then, and is published again at that time without announcing it to followers a second time.
- **Set Shown on** so it is shown nowhere. The episode stays published, and comes back as soon as the setting is changed.

Readers who bought the episode lose access to it with any of these, until it is back.

### Deleting an episode

A Tenant admin deletes an episode with **Delete this episode**, at the end of the **Basic information** tab of its edit screen; an Editor or an Auditor is not offered it. The dialog asks for the episode's title, and **Delete episode** stays unavailable until it is typed exactly. Choosing it deletes the episode with its pages, cover image, translations, credits, free reading periods, campaign prices, and review history, and with what readers left on it: comments and their reports, follows, reactions, and reading history. Shortly after, the notifications about the episode, its comments, and its review history are removed too, for readers and staff alike. It leaves the site, the app, and the search index at once, and the console returns to the series' episode list. A deletion cannot be undone, and **Audit logs** records it with the episode's title.

![The dialog that deletes an episode: what is deleted with it, which episodes are kept and that the reason is shown, the episode's title typed into the confirmation field, Cancel, and Delete episode.](./episodes-delete.png)

An episode is kept while any of these refers to it, and the dialog says which instead of deleting it:

- A purchase, a rental, or a tip, whether a reader paid for it or staff granted it, including one made in the App Store or Google Play or paid with coins, or a volume or a bundle discount bought with it. **View its purchases** opens **Purchases** filtered to the episode.
- A payment for it that can still go through.
- An access ticket, revoked and expired ones included. **View its access tickets** opens **Access tickets** filtered to the episode.
- A royalty statement that includes it.
- A promotion code for it that a reader redeemed.
- A volume that holds it and has been on sale, whether or not it still is.

Each of these is a record of money or of what a reader was granted, so neither it nor the episode is deleted: take the episode off the site instead. A volume that has never been on sale and a promotion code for the episode that nobody redeemed simply lose the episode when it is deleted.
