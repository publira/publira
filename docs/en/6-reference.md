---
title: Reference
description: Where to look up a command's flags, an environment variable, an API's calls and how to authenticate to it, or how to check a webhook delivery.
published: 2026-12-25
---

This page is for looking something up: an operator after a flag or a variable, or an integrator after an API call or a webhook's signature. Find the question you have, and follow the link to the page that answers it. For a task from start to finish, read [Deployments](./2-deployments/index.md), [Operations](./3-operations/index.md), or [Tenant console](./4-console/index.md) instead.

Many of the links lead to the repository on GitHub, whose files are in English. From the documentation of a release, they open the files as that release has them, so read the documentation of the release your install runs: a flag, a variable, or an API call may differ in another.

## Commands and flags

| Question | Where to look | What it covers |
| --- | --- | --- |
| What does a `publiractl` command do, and which flags does it take? | [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md) | Every command with its flags, how to hand it a secret, and what its exit codes mean |
| How do I run `publiractl`, and when is the Platform Console the better choice? | [The Platform Console and publiractl](./3-operations/1-platform-console.md#choosing-between-them) | What each of the two can do, and the connection `publiractl` needs |
| How do I run one of the scheduled jobs by hand? | [`publiractl job`](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#job) | The jobs, what each does, and the flags and variables of each |
| Which flags does `publira server` take? | [`--role`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#serving-some-roles---role) and [`--with-worker`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-the-worker---with-worker) | Serving some of the APIs alone, and running the worker in the same process |
| Which flags does `publira worker` take? | [`--queue`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-some-queues---queue) | Hosting some of the job queues alone |

## Environment variables

Start from the deployment reference, which lists what an install has to set. A variable it does not list is optional, and is described in the README of the process that reads it.

| Question | Where to look | What it covers |
| --- | --- | --- |
| Which variables does an install have to set? | [Deployment reference](https://github.com/publira/publira/blob/main/infra/deploy/README.md#environment-variables) | The variables of each process, and the values several processes share |
| Which variables does the Docker Compose install read? | [Running it with Docker Compose](https://github.com/publira/publira/blob/main/infra/deploy/README.md#running-it-with-docker-compose) | The files of the Compose install, and the settings its `.env` holds |
| What else can I set on `publira server`? | [`publira server` variables](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables) | Its address, its connections, the proxies it trusts, and its log |
| What else can I set on `publira worker`? | [`publira worker` variables](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables-1) | Its database connections, its queues, and the settings of the scheduled jobs |
| What else can I set on a web app or on `email-renderer`? | The READMEs of [`web-storefront`](https://github.com/publira/publira/blob/main/apps/web-storefront/README.md), [`web-admin`](https://github.com/publira/publira/blob/main/apps/web-admin/README.md), [`web-platform`](https://github.com/publira/publira/blob/main/apps/web-platform/README.md), and [`email-renderer`](https://github.com/publira/publira/blob/main/apps/email-renderer/README.md) | The variables each one reads, beside the feature they belong to |
| What else can I set on `image-processor`? | [`image-processor` variables](https://github.com/publira/publira/blob/main/crates/image-processor/README.md#environment-variables) | Its address, its log, and what bounds the work it takes on |
| Which variables turn on traces and metrics? | [Monitoring](./3-operations/11-monitoring.md) | What to set, and what each process then reports |
| How do I give a process a secret as a file? | [Handing a secret over as a file](./3-operations/12-security/index.md#handing-a-secret-over-as-a-file) | The `_FILE` form of a variable, and why to prefer it |

## APIs

`publira server` serves its APIs under `/rpc`, and a call is a `POST` to `/rpc/<package>.<Service>/<Method>`. The definitions list the calls of each API, their fields, and the errors they answer. Two of the APIs are for software you write yourself:

| API | What it is for | Where it answers | Definitions |
| --- | --- | --- | --- |
| Public API, `publira.v1` | What a reader does: browsing the catalog, reading, buying, and managing their own account. The tenant's site and the mobile app call it | On each tenant's domain, through the edge | [`proto/publira/v1/`](https://github.com/publira/publira/tree/main/proto/publira/v1) |
| Admin API, `publira.admin.v1` | What a tenant's staff do in the tenant console. A system of the publisher's own calls the part an API key admits | On the private network only, since the edge does not forward it | [`proto/publira/admin/v1/`](https://github.com/publira/publira/tree/main/proto/publira/admin/v1) |

The other packages beside them are not for integrations:

- [`publira.platform.v1`](https://github.com/publira/publira/tree/main/proto/publira/platform/v1) is the operators' API, which the Platform Console calls. To automate an operator's work, run `publiractl` instead.
- [`publira.email.v1`](https://github.com/publira/publira/tree/main/proto/publira/email/v1) and [`publira.image.v1`](https://github.com/publira/publira/tree/main/proto/publira/image/v1) are internal: Publira's own processes call each other through them.
- [`publira.types.v1`](https://github.com/publira/publira/tree/main/proto/publira/types/v1) serves no calls. It holds the messages the other packages share.

### Authenticating

What a call has to carry depends on the API, and a credential for one is not accepted by the other:

| Integration | Authentication | Where to look |
| --- | --- | --- |
| A system of the publisher's that reads the catalog or purchases, or changes the catalog | An API key of the tenant, on the admin API | [Making a request](./4-console/10-api-keys-and-webhooks.md#making-a-request) |
| A client that shows a tenant's published catalog | None, on the public API. The call names the tenant by the ID `GetTenantByDomain` answers for its domain | [`domain.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/domain.proto) |
| A client a reader signs in to | The access token a sign-in answers, sent as `Authorization: Bearer <token>` on the public API | [`auth.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/auth.proto), and the server's [authentication reference](https://github.com/publira/publira/blob/main/server/README.md#authentication-jwt-access-tokens) |

The service tokens of the consoles, `PUBLIRA_WEB_SERVICE_TOKEN` and `PUBLIRA_PLATFORM_SERVICE_TOKEN`, are not for integrations. Each opens data of every tenant, so only the processes that [Where each secret may go](./3-operations/12-security/index.md#where-each-secret-may-go) names hold them.

### Limits and compatibility

| Question | Where to look | What it covers |
| --- | --- | --- |
| How many calls may a client or a key make? | [Rate limits](./3-operations/9-platform-policies.md#rate-limits) | The limits of the public API and of API keys, and how an operator changes them |
| Will a client of the public API keep working after an upgrade? | [Installed apps and the public API](./2-deployments/10-releases.md#installed-apps-and-the-public-api) | From which release the public API only grows, and what is promised before it |
| Will a system that calls the admin API keep working after an upgrade? | [Compatibility with the previous release](https://github.com/publira/publira/blob/main/proto/README.md#compatibility-with-the-previous-release) | How a call or a field is replaced over two releases, the first of which marks the old one deprecated |
| Which paths does the edge forward? | [Routing](./2-deployments/4-edge/index.md#routing) | The paths that reach `publira server`, and the ones the edge answers itself |

## API keys and webhooks

[API keys and webhooks](./4-console/10-api-keys-and-webhooks.md) covers both from the tenant console, where a Tenant admin creates them.

| Question | Where to look |
| --- | --- |
| What may a key with a given scope do? | [Creating a key](./4-console/10-api-keys-and-webhooks.md#creating-a-key) |
| How is a key sent, and what do its errors mean? | [Making a request](./4-console/10-api-keys-and-webhooks.md#making-a-request) |
| Which calls change the catalog, and what do they overwrite? | [Changing the catalog with a key](./4-console/10-api-keys-and-webhooks.md#changing-the-catalog-with-a-key) |
| Which events are there, and when is each sent? | [Events](./4-console/10-api-keys-and-webhooks.md#events) |
| What do the body and the headers of a delivery hold? | [The body](./4-console/10-api-keys-and-webhooks.md#the-body) |
| How do I check that a delivery came from Publira? | [Verifying a delivery](./4-console/10-api-keys-and-webhooks.md#verifying-a-delivery) |
| When is a delivery tried again, and how do I send one again? | [Retries and resending](./4-console/10-api-keys-and-webhooks.md#retries-and-resending) |
| Why is nothing sent to an address on my own network? | [Webhooks to your own network](./3-operations/12-security/index.md#webhooks-to-your-own-network) |
