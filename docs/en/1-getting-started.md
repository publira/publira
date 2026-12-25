---
title: Getting started
description: What Publira is, who runs it, and where to start reading.
published: 2026-10-04
updated: 2026-12-25
---

Publira is a platform for selling and distributing comics that a publisher runs under its own brand. Publishers and editors register the works they receive from authors as series and episodes made of page images, and readers buy and read them on the web or in the mobile app. It is open source and built to run on ordinary infrastructure, so an install is not tied to one cloud provider.

## Who these pages are for

These pages are written for the people who run a Publira install: the operator who deploys it and keeps it running, and the publisher's staff who configure a site from its console. Each page answers one task or one question, in the order you are likely to meet it.

If you publish comics and are still deciding whether to run a site on Publira, read [For publishers](./7-publishers.md) before any installation instructions. It says what a site and an app of your own take, what an outside operator can do for you, and what to agree on with them.

If you are still deciding whether to adopt Publira, [Questions before you adopt Publira](./8-faq.md) answers what people ask first: what the license allows, who can run an install, which costs recur, and what you can take with you when you change operators.

If you want to change Publira itself, start from the repository instead. [CONTRIBUTING.md](https://github.com/publira/publira/blob/main/CONTRIBUTING.md) describes the repository layout, the toolchain, and how a pull request is reviewed.

If you suspect a vulnerability, report it privately as the [security policy](https://github.com/publira/.github/blob/main/SECURITY.md) describes, never in a public Issue. Any other problem goes in an Issue, written in English, in the GitHub repository that maintains what is wrong:

- What Publira does, or what these pages say in any language: [publira/publira](https://github.com/publira/publira/issues).
- How the documentation site shows these pages, such as its navigation or its language menu: [publira/website](https://github.com/publira/website/issues).
- A library used on its own, outside Publira: that library's repository, such as [publira/comic-viewer](https://github.com/publira/comic-viewer/issues).

[Where to open an Issue](https://github.com/publira/publira/blob/main/CONTRIBUTING.md#where-to-open-an-issue) helps you tell them apart, and says what to put in a report.

## What a Publira install serves

A single install serves one or more publishers, each called a tenant. Every tenant gets:

- A public site on its own domain, where readers browse the catalog, sign in, and read.
- A console on a second host name, where the publisher's staff manage works, episodes, readers, and the site's settings.

An optional Platform Console lets the operator manage every tenant from a browser. Without it, the operator manages the install from the `publiractl` command line.

## Where to go next

- [Deployments](./2-deployments/index.md) covers what an install is made of and how to bring one into service.
- [Operations](./3-operations/index.md) covers running an install once it is serving: adding tenants, giving their staff access, and the operators of the Platform Console.
- [Tenant console](./4-console/index.md) covers the console a publisher's staff run their site from, starting with [publishing works](./4-console/1-catalog/index.md): series, their episodes, and the labels and Authors they are credited to.
- [Mobile app](./5-mobile-app/index.md) covers building a tenant's own iOS and Android app and publishing it on the App Store and Google Play.
- [Reference](./6-reference.md) answers a single question by leading to where it is written down: a command's flags, an environment variable, an API's calls, or a webhook's signature.
