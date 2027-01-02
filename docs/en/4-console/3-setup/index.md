---
title: Setting up the tenant
description: Take a new tenant to a site that carries the publisher's name, look, legal pages, and staff, in the order the console needs them.
published: 2026-10-07
updated: 2027-01-02
---

A new tenant starts as a bare site. It has the operator's choice of language and time zone, Publira's default colors, no logo, no pages, no comments, and only the administrators the operator invited. These pages take a Tenant admin through making it the publisher's own. Most of the screens involved are in the sidebar's **Administration** group. The site's pages, announcements, and campaign banners are under **Site**, and the tenant's own mail server is under **Integrations** › **Email**.

![The sidebar from the Site group down: Pages, Announcements, and Campaign banners, the Readers, Analytics, Reports, Payments, and Integrations groups, and the Administration group with Members, Branding, Audit logs, and Settings.](./index-sidebar.png)

The site is served on its domain from the moment the operator creates the tenant, and the console has no switch that hides it while you work. Readers who find the domain early see whatever is saved so far, so finish the steps below before you announce the site.

## A first session, in order

1. **Turn on multi-factor authentication for yourself**, from **Account settings** in the account menu, if the console has not already asked you to. See [Your account](./9-your-account.md).
2. **Check the language and time zone** under **Settings**. Every date in the console and on the site is shown in that time zone. See [Settings](./1-settings.md#time-zone).
3. **Give the site its look** under **Branding**: the logo, the browser icon, the colors, and the typefaces. See [Branding](./2-branding.md).
4. **Write and publish the terms of service and the privacy policy** under **Pages**, then choose them under **Settings** › **Terms and privacy policy**, so readers agree to them when they sign up. See [Pages](./3-pages.md#the-terms-of-service-and-the-privacy-policy).
5. **Fill in the rest of the general settings**: the copy in the site's footer and on its sign-in screens, whether readers may comment, which age ratings need a proven age, and which email addresses readers may not sign up with. See [Settings](./1-settings.md).
6. **Decide whose mail server sends the tenant's mail.** The platform's is used until you set your own under **Integrations** › **Email**. See [Email](./7-email.md).
7. **Invite the rest of the staff** under **Members**. See [Members](./6-members.md).

The catalog, payments, sign-in with Apple, Google, and Microsoft, the Google tag, and the app are set up on their own pages: [Publishing works](../1-catalog/index.md), [Selling episodes](../4-selling-episodes.md), [Sign-in with Apple, Google, and Microsoft](../7-sign-in.md), and [Google tag](../8-google-tag.md) in this section, and [Mobile app](../../5-mobile-app/index.md).

## Who can change what

A Tenant admin changes every setting these pages describe, and an Editor changes the site's pages, announcements, and campaign banners. Otherwise Editors and Auditors see some of the screens without being able to save them, and do not see the others at all:

| Screen | Tenant admin | Editor | Auditor |
| --- | --- | --- | --- |
| **Pages**, **Announcements**, **Campaign banners** | Change | Change | View |
| **Branding**, **Settings** | Change | View | View |
| **Members**, **Audit logs**, **Integrations** › **Email** | Change | Not shown | Not shown |
| **Account settings** | Their own account | Their own account | Their own account |

## In this section

- [Settings](./1-settings.md): the site's copy, time zone, default language, reader comments, age verification, the terms and privacy policy, refused email addresses, the community limits and retention periods the tenant can tighten, and what readers can show as their icon.
- [Branding](./2-branding.md): the logo, the icon, the theme colors, the typefaces, and the preview.
- [Pages](./3-pages.md): the site's own pages, their versions and translations, and the terms of service and privacy policy readers agree to.
- [Announcements](./4-announcements.md): announcing something to every reader, and the banner shown above every page of the site.
- [Campaign banners](./5-campaign-banners.md): scheduling the image banners at the top of the site's top page and the app's catalog, and their order.
- [Members](./6-members.md): inviting staff, changing their roles, and removing them.
- [Email](./7-email.md): sending the tenant's mail through its own SMTP server, and receiving readers' replies to contact messages in the console.
- [Audit log](./8-audit-log.md): what the console records about what its staff did.
- [Your account](./9-your-account.md): changing your email address, multi-factor authentication, and your notifications.
