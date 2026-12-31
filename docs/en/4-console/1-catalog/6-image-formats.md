---
title: Image formats
description: The formats an image may be uploaded in, what is kept of one in HDR or in a wide range of colors, and what readers see where it cannot be kept.
published: 2026-12-29
updated: 2026-12-31
---

What an image may be uploaded as depends on whether the install runs the [image processing service](../../2-deployments/2-installing.md#the-image-processing-service-with-image-processor), which its operator decides:

- **With the service**, an upload may be a JPEG, PNG, GIF, WebP, HEIC, AVIF, or JPEG XL image. An episode page, a cover image, or a campaign banner in HDR, or in a wide range of colors such as Display P3, keeps its range and its colors for the screens that can show them.
- **Without it**, an upload may be a JPEG, PNG, GIF, or WebP image, and every image is taken for one in sRGB, the range of colors every screen has.

Not every field takes every format. The text under a file picker names the ones it takes.

## What is kept of each format

This is what the service keeps of an episode page, a cover image, or a campaign banner:

| Format | Bits a channel | Kept | Not kept |
| --- | --- | --- | --- |
| JPEG | 8 | Wide colors, from its color profile, and HDR, from a gain map as ISO 21496-1 or Ultra HDR writes it | A gain map in Apple's own format, or one that cannot be read: the image is taken without it, in SDR |
| PNG | 8 or 16 | Wide colors, HDR in PQ or HLG, and transparency | More than 12 bits a channel, which no reader is sent |
| GIF | 8 | Nothing beyond sRGB |  |
| WebP | 8 | Nothing beyond sRGB: it is taken for sRGB whatever its color profile says |  |
| HEIC | 8 to 12 | Wide colors, HDR in PQ or HLG, and transparency | An image with a gain map is refused, as a photo taken with an iPhone can have |
| AVIF | 8, 10, or 12 | Wide colors, HDR in PQ or HLG, and transparency | An image with a gain map or with premultiplied transparency is refused |
| JPEG XL | 8 to 16 | Wide colors, HDR in PQ or HLG or from a gain map, and transparency | More than 12 bits a channel, which no reader is sent |

## What readers see

On a screen that shows HDR, the cover images and campaign banners on the site and in the app, and the episode pages in the app, have the range, the colors, and the transparency of the upload, with up to 12 bits a channel. A gain map is applied to its image.

Everywhere else, and for every other image, such as a logo or an icon, readers see a version of the upload in sRGB with 8 bits a channel. HDR is tone-mapped, so that bright parts keep their detail instead of turning white, and a color outside sRGB becomes the closest one in it. In this version, an episode page uploaded as a PNG or a GIF keeps its transparency, and what is transparent in a page of another format is black.

## When an image is shown without HDR

An image that could be taken but not kept in HDR is shown to every reader in SDR. No message says so, so check one page on a screen that shows HDR before uploading a whole episode.

| What happened | What readers see |
| --- | --- |
| The install does not run the service | A JPEG or a PNG in HDR or in wide colors has its colors read as sRGB, which makes them look dull. Convert it to sRGB before uploading it |
| The image was uploaded before the service was turned on | The image as it was stored then. Upload it again to have it in HDR |
| The service was turned off, or does not answer | The SDR version of an image that is kept in HDR, until the service answers again |
| A JPEG or a PNG is in a color space other than sRGB, Display P3, and BT.2020 that the service cannot convert | The image taken for one in sRGB. A HEIC, an AVIF, or a JPEG XL is refused instead |
| The image does not fit in 20 MiB in any format that keeps its HDR | The SDR version |

## What is refused

An image is refused, with a message, when it is:

- damaged or cut off, or in another format than its file says.
- larger than 20 MiB, or than the smaller limit stated under the file picker.
- over 40 million pixels, or 65,535 pixels on a side.
- an animation or any other image with more than one frame, in every format and even when every frame shows the same picture. Export it as a still image, with one frame, and upload that.
- in a format or with a feature the table above calls refused.

A refused image stores nothing. When it is one of several episode pages in an upload, the message names it, and the pages before it stay stored.
