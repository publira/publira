---
title: Authors and Author roles
description: Register the people credited on a work, choose what they are credited as, see the series and episodes that credit an Author, link an Author to their own reader account, and delete an Author that nothing refers to.
published: 2026-10-07
updated: 2027-01-02
---

An Author is a person credited on a work: the writer, the artist, the original author of an adaptation. A series and each of its episodes credit their Authors, each in an Author role, and those credits are what readers see beside a title and what royalties are paid on.

## Authors

**Authors**, in the sidebar's **Catalog** group, lists the tenant's Authors, newest first, twenty to a page. Choose **Create author** and fill in:

- **Name**: the name readers see, a pen name if the person publishes under one.
- **Profile**: an optional biography, shown on the Author's page as written, line breaks included.
- **Author icon image**: an optional JPEG, PNG, or WebP image of at most 10 MB and at least 256 × 256 pixels. **Adjust the frame** chooses the square cut from it, and a square larger than 512 × 512 pixels is scaled down to that size.

![The Authors list: Create author at the top, and a row for each Author.](./authors-list.png)

![The Create author form: Name, Profile, the optional Author icon image, and Create author.](./authors-create-form.png)

Choose **Create author** to save. The same form, with **Update author**, changes the Author later. Two Authors can share a name, so check the list first. An Author created by mistake can be deleted once nothing refers to them, as [Deleting an Author](#deleting-an-author) describes.

A person who publishes under two pen names is two Authors.

### On the site

- Each Author with at least one published series has a page with their icon, name, profile, and the series credited to them, in title order. Readers can follow an Author there, and are told about each new episode credited to them.
- The site's Authors list, and **Featured authors** on the top page, show those Authors in name order.
- An Author without a published series has no page.

Each name in the credits on a series page opens that Author's page. So does each name on an episode page, except that of an Author without a published series, who has no page to open.

### An Author's credits

**Credits**, under the form on the Author's page, lists every series and episode that credits the Author, whatever the state of the series or the episode. Everyone who can open the page sees it, Editors and Auditors included.

Each row names the **Series**, the **Episode**, or **The series itself** for a credit on the series, and the **Role** the Author is credited in. An Author credited in two roles on one series or episode has a row for each. The rows are grouped by series, the series' own credit first and then its episodes in reading order, twenty to a page. **Open series** and **Open episode** open the screen where that credit is changed, as [Crediting Authors](#crediting-authors) describes.

![The Credits section of an Author's page: a row for the credit on the series itself and one for each episode, each with its role and Open series or Open episode.](./authors-credits-list.png)

### Linking an Author to a reader account

A Tenant admin can record that an Author is a particular reader of the site, under **Reader accounts** on the Author's page. Editors and Auditors do not see this section.

Search **Reader account** for the reader by name or email address, and choose **Link account**. The reader must already have an account on the site, with a confirmed email address, and a staff account cannot be linked. An account can be linked to up to 100 Authors, and an Author to several accounts.

![The Reader accounts section of an Author's page: the Reader account search, Link account, and the note that no reader account is linked yet.](./authors-reader-accounts.png)

Once linked, the reader:

- Can read every episode credited to the Author, on the episode's own credits, without buying it. The episode tells them it is open to them as its author. A credit on the series alone does not open its episodes, and the series' age rating still applies.
- Is not offered a purchase of those episodes, and cannot rate them.
- Is shown with an **Author** badge on their comments on those episodes, with their name linked to the Author's page.

A linked reader sees nothing more of the Author until a Tenant admin turns on **Show Authors their own pages** under **Author pages** on [Settings](../3-setup/1-settings.md#author-pages). With it on, the reader can read, for each Author they are linked to:

- How many readers follow the Author now.
- Each episode credited to the Author that is published on the site, with its member views and completions over the last 28 days, counted as **Episodes** under **Analytics** counts them. The rate is worked out from the two, as there.
- When **Show statements and sales figures** is on as well, each of those episodes' sales over the same 28 days and what they made after refunds, and the Author's part of every closed royalty statement, as [Reports and royalties](../6-reports-and-royalties.md#what-a-linked-author-reads-of-a-statement) describes.
- The published comments on every episode credited to the Author that is published on the site, newest first, each with its episode, exactly as every reader reads them under the episode. A comment awaiting approval, removed, or deleted by its commenter is not among them, and neither is a comment on an episode credited to the Author through its series alone. The list is only for reading: to answer, the reader comments on the episode, where their comment carries the **Author** badge.

The reader opens these pages with **Your author pages** on **My Page** on the site, and with **Your author pages** under **Purchases** on the **Account** tab of the app. Either shows only while there is an Author to open. Each Author has a page of their own, and a reader linked to more than one switches between them with the tabs at the top. **Comments** on an Author's page opens the comments on that Author's episodes.

The reader sees only the Authors they are linked to, and never another Author's figures or lines, even an Author credited beside theirs. A staff account sees none, even one linked before it became staff.

**Unlink** removes the link, and leaves the reader's account as it was. Both are recorded in the audit log.

### Deleting an Author

A Tenant admin deletes an Author with **Delete this author**, at the end of the Author's page; an Editor or an Auditor is not offered it. The dialog asks for the Author's name, and **Delete author** stays unavailable until it is typed exactly. Choosing it deletes the Author with their Author icon image and the readers' follows of them. Their page leaves the site, the app, and the search index at once, and the console returns to the **Authors** list. A deletion cannot be undone, and **Audit logs** records it with the Author's name.

![The dialog that deletes an Author: what is deleted with them, which Authors are kept and that the reason is shown, the Author's name typed into the confirmation field, Cancel, and Delete author.](./authors-delete.png)

An Author is deleted only once nothing refers to them. While any of these does, the dialog says which instead of deleting them:

- A credit on a series or an episode, whatever its state. Remove the Author from **Authors** on the form of each series and on the edit screen of each episode that credits them, as [Crediting Authors](#crediting-authors) describes. **View credits** closes the dialog and takes you to [Credits](#an-authors-credits) on the same page, which lists each of them.
- A line of a closed royalty statement. A statement is kept as it was closed, so an Author who has been on one is never deleted.
- A reader account linked to the Author. **Unlink** each one under **Reader accounts** on the same page.

The dialog names the first of these, in this order, so an Author held by more than one is refused again for the next once the first is gone.

## Author roles

An Author role is what an Author is credited as. Every credit names one, and the same Author can be credited twice on a series in two roles.

A new tenant has four roles: **Original Author**, **Artist**, **Writer**, and **Supervisor**. Their names are stored as they are, in English, and readers see them as written, so a site in another language renames them.

**Author roles** lists them in their priority order. On it:

- **New role** adds a role, with **Role name** and **Create role**. Names are up to 50 characters and must be unique, ignoring case. A new role goes to the end of the order.
- Each role's name can be changed in place, with **Save**. Every credit in the role shows the new name.
- Drag a role by its handle to change the order.
- **Delete** removes a role that no credit names. A role still in use cannot be deleted: the console says how many credits use it, and those credits must first be moved to another role.

![The Author roles screen: New role with Role name and Create role, and the four roles in priority order, each with a drag handle, its name, Save, and Delete.](./authors-roles.png)

Without any role, nobody can be credited.

## Crediting Authors

Credits are entered under **Authors** on the series form and on each episode's edit screen. Each row names an **Author**, a **Role**, and a share, the percentage of the sales the Author is paid royalties on. Whatever the shares leave is the publisher's. The shares together cannot go over 100%. A series or an episode may have up to 100 credits.

![The Authors field of a series form: a credit naming an Author, a role, and a share, Add author, and the notes on how credits are ordered and what the shares are.](./authors-credits.png)

On saving, the rows are grouped by role in the roles' priority order; drag a row to order the Authors inside one role.

The site shows the credits the same way: each role followed by its Authors, such as "Original Author Name1, Name2 / Artist Name3". A series page shows the series' credits, and an episode page the episode's own.

The series' credits are the template for its new episodes: an episode is created with a copy of them, and keeps that copy when the series' credits change. [Credits](./2-episodes.md#credits) describes changing them on an episode, or on many episodes at once, and [Reports and royalties](../6-reports-and-royalties.md#what-an-author-is-owed) how the shares become royalties.
