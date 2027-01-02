---
title: Operations
description: Running a Publira install day to day, from adding tenants and managing who signs in to configuring the services it depends on.
published: 2026-10-06
updated: 2027-01-02
---

These pages are for the operator of an install that is already serving, as [Deployments](../2-deployments/index.md) left it. They cover the work that comes after the first tenant: adding more, managing who signs in to each console, keeping the platform's own accounts in order, and changing the services `publiractl setup` configured.

Most of this work can be done from either the `publiractl` command line or the Platform Console. The first page says how to choose, and each later page gives both ways where both exist.

## In this section

- [The Platform Console and publiractl](./1-platform-console.md): choosing between the two, creating the first operator, and the operators who sign in to the Platform Console.
- [Tenants](./2-tenants.md): creating a tenant, its domain and console host, changing them, and suspending a tenant.
- [A tenant's staff](./3-tenant-staff.md): the people who sign in to a tenant's console, their roles, invitations, and recovering a tenant that lost its last administrator.
- [Users](./4-users.md): the readers of every tenant, and what an operator can do about their accounts.
- [Object storage](./5-object-storage.md): the bucket every image is kept in, its credential, and how images are converted, cached, and delivered under `/images`.
- [Email](./6-email.md): the platform's SMTP account and a tenant's own, the mail the install sends, HTML mail, and where the links in a mail lead.
- [Search](./7-search.md): the storefront search engine, moving from the database to OpenSearch or Elasticsearch, text analysis, and rebuilding the index.
- [Web Push](./8-web-push.md): turning on browser notifications, and the key pair they are signed with.
- [Platform defaults and policies](./9-platform-policies.md): the defaults, security and community limits, and retention periods every tenant inherits, and which of them a tenant can change.
- [Scheduled and maintenance jobs](./10-scheduled-jobs.md): what `publira worker` runs on its own, how it catches up after downtime and retries outgoing mail, push, and cache revalidation, and running a job by hand with `publiractl job`.
- [Monitoring](./11-monitoring.md): the health checks every process answers and how to probe them, the log lines and metrics worth an alert, and turning on OpenTelemetry metrics and traces.
- [Securing an install](./12-security/index.md): what keeps tenants and credentials apart, and where each secret may go.
  - [Rotating secrets](./12-security/1-rotating-secrets.md): replacing the encryption keys, database passwords, signing keys, and tokens.
  - [Multi-factor authentication](./12-security/2-multi-factor-authentication.md): requiring it of tenant staff and of platform operators.
  - [Audit logs](./12-security/3-audit-logs.md): what the Platform Console's log and a tenant's log record, and what neither records.
  - [A web application firewall](./12-security/4-waf.md): the managed rules to turn on, and the exceptions Publira's uploads and webhooks need.
  - [Rate limits](./12-security/5-rate-limits.md): which requests to limit per client in front of an install, and how to write the limits as WAF rules or in the proxy you run.

Start from [Getting started](../1-getting-started.md) if you have not read what Publira is.
