---
title: Monitoring
description: Probing every process with /livez and /readyz, the log lines and metrics worth alerting on, and turning on OpenTelemetry metrics and traces.
published: 2026-10-07
updated: 2026-12-31
---

An install tells you how it is doing in four ways: every process answers a liveness and a readiness check, `publira server` and `publira worker` write a structured log, the same two export OpenTelemetry metrics once you turn them on, and every process but `email-renderer` can export OpenTelemetry traces. This page says what each of them reports, how to wire them into an orchestrator and an alerting system, and what is worth an alert. Which monitoring system receives them is your choice; the page names only what an install sends.

The variables are described in full in the [`publira server` and `publira worker` reference](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md), the [server's tracing and metrics reference](https://github.com/publira/publira/blob/main/server/README.md#distributed-tracing-opentelemetry), and the [web apps' tracing reference](https://github.com/publira/publira/blob/main/packages/tracing/README.md); this page links to them rather than repeating them.

## Health checks

Every process answers two requests over plain HTTP:

- **`GET /livez`** answers `200` with the text `ok` whenever the process can answer at all. It checks nothing else, so it fails only when the process has hung or stopped.
- **`GET /readyz`** checks what the process depends on and answers `200` when every check passes, and `503` when any one fails. The body of `publira server` and `publira worker` names each check, and that of a web app gives only the result, as [below](#a-web-apps-answer) says.

| Process | Port | What `/readyz` checks |
| --- | --- | --- |
| `publira server` | `8000` (`PUBLIRA_PUBLIC_API_ADDR`) | Each of its three database logins: `db.public`, `db.admin`, and `db.platform`, or those of the roles `--role` gives it, and `db.public.replica`, the [read replica](../2-deployments/7-scaling-out.md#reading-from-a-replica), when it is given one |
| `publira worker` | `8003` (`PUBLIRA_WORKER_ADDR`) | Each of its three database logins: `db.outbox`, `db.ticker`, and `db.content_stats`, or those of the queues `--queue` gives it, and `db.content_stats.replica`, the [read replica](../2-deployments/7-scaling-out.md#the-daily-rebuilds), when it hosts the `maintenance` queue and is given one. It also answers not ready until its job queue has started |
| `web-storefront`, `web-admin`, `web-platform` | `PORT`: `3000`, `4000`, and `4100` in the images as the repository builds them | `api`, the `/readyz` of `publira server`, on the host `PUBLIRA_GRPC_URL` names; on `web-admin` with `PUBLIRA_PUBLIC_GRPC_URL` set, `public-api`, the same on the host that one names; and `redis`, a ping to the shared cache at `PNCH_REDIS_URL`, which always passes while that cache is turned off |
| `email-renderer` | `8080` (`PORT`) | Nothing: it depends on no other service, so it is ready whenever it is up |
| `image-processor` | `8090` (`PUBLIRA_IMAGE_PROCESSOR_ADDR`) | Nothing, as `email-renderer` |

A `publira server --with-worker` process answers on both ports of the first two rows, each with the checks its row names, so probe it as you would probe the two processes.

None of them checks the object store, the SMTP server, or the search engine. A failure there shows in the log and in what readers see, not in `/readyz`.

A healthy answer looks like this:

```json
{
  "status": "ok",
  "checks": {
    "db.outbox": { "status": "ok" },
    "db.ticker": { "status": "ok" },
    "db.content_stats": { "status": "ok" }
  }
}
```

`status` is `ok` when every check passed, `unavailable` when one failed, and `starting` while the worker's job queue has not started yet. A failed check carries an `error` that says only which kind of failure it was — `timeout`, `dependency_failed`, or `not configured` — and never a host name or a connection string, so the answer is safe to show anyone. The reason itself goes to the process's log, as a `readiness check failed` line naming the check.

Each check is given two seconds. `publira server` and `publira worker` run their checks one after another, so when every login hangs their answer takes about six seconds; the web apps run theirs side by side and answer within about two.

### A web app's answer

A web app's `/readyz` is reachable through the edge on every domain the app serves, so its answer is `status` alone, such as `{"status":"ok"}`, and which check failed goes only to the app's log, in a line such as `health check api failed`. For the same reason a web app runs one round of checks for every request that arrives while the round runs and during the second after it ends: however often its `/readyz` is asked, it asks `publira server` and the shared cache about once a second at most, and a check that has just failed is reported as failed for that second without being tried again.

### Probing from an orchestrator

Point the liveness probe of every process at `/livez`, and its readiness probe at `/readyz`. Never use `/readyz` as a liveness probe: a database that stops answering would make the orchestrator restart every process at once, which does not bring the database back and takes away whatever the processes could still serve from cache.

A web app's `/readyz` fails whenever the `/readyz` of `publira server` does, so one database login that stops answering makes every web app not ready together with `publira server`. That is deliberate — a web app that cannot reach a working API cannot serve a page that is not cached — but it means a load balancer that follows readiness stops sending traffic to all of them at once. Decide whether that is what you want from your load balancer before you point it at `/readyz`.

Give a `/readyz` probe of `publira server` or `publira worker` a timeout longer than six seconds, so that a slow check is reported as the failure it names rather than as a probe timeout. On Kubernetes, the worker's probes look like this, and [Kubernetes](../2-deployments/5-kubernetes/index.md#4-start-the-processes) shows those of every process:

```yaml
livenessProbe:
  httpGet:
    path: /livez
    port: 8003
readinessProbe:
  httpGet:
    path: /readyz
    port: 8003
  timeoutSeconds: 8
```

On ECS, every health check of a service's tasks acts as a liveness probe, since the service replaces a task that fails one; [Health checks](../2-deployments/6-ecs-fargate/index.md#health-checks) points them all at `/livez`.

The [Docker Compose](../2-deployments/3-docker-compose.md) install gives every Publira process a healthcheck on its `/readyz`, asked from inside the container every two seconds for the first minute after it starts, when a failure does not count, and every ten seconds after that, when three failures in a row mark the process `unhealthy`; `server` is asked on both of its ports. `docker compose ps` shows the result beside each service, and the web apps start only once `server` and Valkey are healthy, and the proxy once `server`, `web-storefront`, and `web-admin` are. The images declare no Docker `HEALTHCHECK` of their own, and none of them carries `curl`: the Compose file runs `/app/publira healthcheck` in the server's image, `/app/publira-image-processor healthcheck` in the `image-processor` one, and `node` in the others.

Nothing restarts a process on these results: Compose restarts a process that exits, not one that hangs or turns unhealthy, and uses the results only to hold back the services that wait on it. To be told when that happens, probe the install from outside, from a monitor that can reach the containers' network, or watch `docker compose ps`. The tenant site's `/livez` and `/readyz` are also reachable through the reverse proxy on every tenant's domain, such as `https://comics.example.com/readyz`, which an uptime monitor on the internet can use; the API's and the worker's are not, since the proxy forwards only `/rpc` and `/images` to `publira server`.

## Logs

`publira server`, `publira worker`, and `publiractl` write their log to standard output, one record per line, by default as `key=value` pairs:

```text
time=2026-10-07T09:41:03.402Z level=ERROR msg="outbox event dead" event_id=0199b5f0-1c2e-7c41-9a8e-3f5d2a6b7c80 event_type=contact_message_reply_email idempotency_key=… attempts=16 trace_id=4bf92f3577b34da6a3ce929d0e0e4736 span_id=00f067aa0ba902b7 error="dial tcp: connection refused"
```

With `PUBLIRA_LOG_FORMAT=json`, each record is one JSON object with the same keys instead, which a log collector reads without a parsing rule of its own:

```jsonl
{"time":"2026-10-07T09:41:03.402Z","level":"ERROR","msg":"outbox event dead","event_id":"0199b5f0-1c2e-7c41-9a8e-3f5d2a6b7c80","event_type":"contact_message_reply_email","idempotency_key":"…","attempts":16,"trace_id":"4bf92f3577b34da6a3ce929d0e0e4736","span_id":"00f067aa0ba902b7","error":"dial tcp: connection refused"}
```

Every record has `time`, `level` (`DEBUG`, `INFO`, `WARN`, or `ERROR`), and `msg`. A record logged while handling a request or a job that is being traced also has `trace_id` and `span_id`, which lead to that trace in your tracing backend. The rest depends on what logged it: the outbox's records name the entry (`event_id`, `event_type`, `attempts`), a maintenance job's name the run (`job_kind`, `job_id`, `attempt`), and a failure carries `error`.

`PUBLIRA_LOG_LEVEL` sets the lowest level written: `debug`, `info` (the default), `warn`, or `error`. `warn` leaves out the routine `INFO` records of a busy install and keeps every problem. The audit log's `audit` records and the `audit auth` record of every sign-in attempt are written at `INFO` whatever the level, because they record who did what rather than how the process is doing. A value either variable does not know stops the process at startup, with a message naming the variable.

`image-processor` writes its log to standard output too, as text or JSON by the same two variables, with the keys of its own records. The web apps and `email-renderer` write Next.js's and Node.js's own plain-text output instead. Their failures are lines prefixed with the app's name, such as `[web-storefront] getTenantSiteInfo failed`, and a readiness check that failed is logged as `health check api failed`.

### What to alert on

An alert on every `ERROR` record of `publira server` and `publira worker` is a reasonable start: a request the API could not answer is logged at that level, with the error behind it. These records are worth an alert of their own, because each one means something was lost or is stuck:

| Record | Process | What it means |
| --- | --- | --- |
| `outbox event dead` | `publira worker` | A mail, a push notification, or a cache revalidation was given up. `event_type` says which; [The outbox](./10-scheduled-jobs.md#seeing-what-was-given-up) says what it costs and how to send it again |
| `outbox event retry scheduled`, repeated | `publira worker` | Whatever the entries are sent to — the SMTP server, `email-renderer`, a web app — is failing. They are retried for about four hours before they become dead |
| `episode publish failed after all retries` | `publira worker` | A scheduled episode stayed **Scheduled**. Every member of the tenant's staff and every operator are also notified, as [Scheduled publication](./10-scheduled-jobs.md#scheduled-publication) describes |
| `auditlog: queue is full; dropping entry`, `auditlog: failed to persist; dropping entry` | `publira server` | An entry of the tenant's or the platform's audit log was lost |
| `readiness check failed` | `publira server`, `publira worker` | The check it names failed; the `error` field says why |
| `opentelemetry error` | `publira server`, `publira worker` | Metrics or traces could not be exported, usually because the collector is unreachable |
| `failed to convert through the image processing service`, repeated | `publira server` | `image-processor` cannot be reached, is overloaded, or is failing. Images are delivered as they are stored, neither converted nor resized, until it answers again |
| `the image processing service made no renditions of the upload`, in the error of a failed upload | `publira server` | The same. No image can be uploaded or replaced until it answers again. An error that comes back for one image alone, while others upload, points to that image |
| `failed to initialize …` | `publira server`, `publira worker` | The process could not start and exited. The orchestrator restarts it, and the same line comes back until the cause is fixed |

How the worker's scheduled jobs record their failures, in the log and in the `river_job` table, is in [Where a job's failures are recorded](./10-scheduled-jobs.md#where-a-jobs-failures-are-recorded).

## Metrics

`publira server` and `publira worker` export OpenTelemetry metrics once `PUBLIRA_METRICS_ENABLED=true` is set on them. Without it they export none. The web apps, `email-renderer`, and `image-processor` export no metrics.

Choose how they are exported with `OTEL_METRICS_EXPORTER`:

- **`otlp`**, the default, pushes them every 60 seconds to `OTEL_EXPORTER_OTLP_ENDPOINT`, the same collector address the traces use.
- **`prometheus`** serves them for a Prometheus scraper at `/metrics` on port `9464`. Set `OTEL_EXPORTER_PROMETHEUS_HOST=0.0.0.0` as well: the default, `localhost`, cannot be reached from outside the container. When `publira server` and `publira worker` share a network namespace, such as one Kubernetes pod, give each its own `OTEL_EXPORTER_PROMETHEUS_PORT`.

On the [Docker Compose](../2-deployments/3-docker-compose.md) install, set `PUBLIRA_METRICS_ENABLED`, `OTEL_METRICS_EXPORTER`, and `OTEL_EXPORTER_PROMETHEUS_HOST` in `.env`, which passes them to `server`, and run `docker compose up -d` again. The other variables, and the full list of what is recorded, are in the [metrics reference](https://github.com/publira/publira/blob/main/server/README.md#metrics-opentelemetry). Each process reports under one `service.name`: `publira-api-server` for `publira server` and `publira-worker` for `publira worker`. A `publira server --with-worker` process, which the Compose file's `server` is, reports everything under `publira-api-server`.

### The outbox

The worker's metrics follow the outbox, through which every mail, push notification, cache revalidation, and webhook delivery is sent, as [The outbox](./10-scheduled-jobs.md#the-outbox-mail-push-and-cache-revalidation) describes. Each carries the entry's kind as `outbox.event_type`.

A `webhook_delivery` entry sends an event to a server a tenant runs, and is tried 20 times before it is given up, whatever `PUBLIRA_OUTBOX_MAX_ATTEMPTS` says. Its retries and dead entries say that a tenant's endpoint is down or refusing, which its Tenant admin sees and resends from the console, not that the install is failing. Alert on `outbox.event_type` `webhook_delivery` apart from the rest, or leave it out of the alert on dead entries.

| Metric | What it counts | What to watch |
| --- | --- | --- |
| `publira.outbox.events.dead` | Entries given up | Any increase. Alert on it |
| `publira.outbox.events.retry` | Failed attempts that will be tried again | A rate that stays up: the destination of that `outbox.event_type` is failing |
| `publira.outbox.events.claimed` | Times the worker picked an entry up to send. An entry retried or resumed is picked up again and counted again, so this grows faster than `done` even when every entry is sent | — |
| `publira.outbox.events.done` | Entries sent | — |
| `publira.outbox.events.resumed` | Entries put back to continue later after sending part of their work, such as a push notification to many readers | — |
| `publira.outbox.handler.duration` | How long one attempt took, in seconds | A rise: the SMTP server, `email-renderer`, or a web app is slowing down |

The counters say what the worker did, not what is still waiting. A worker that has stopped sending reports nothing at all, and its `/readyz` does not notice either: it checks the database logins, not whether entries are moving. To see what is waiting, count the entries that are due and unsent, and the ones picked up and never finished, with `psql`, connected as the database's [administrative login](../2-deployments/2-installing.md#provision-the-services):

```sql
SELECT status, count(*), min(updated_at)
FROM outbox_events
WHERE (status = 'pending' AND available_at < now() - interval '5 minutes')
   OR (status = 'processing' AND updated_at < now() - interval '15 minutes')
GROUP BY status;
```

A healthy worker sends an entry within a few seconds of it becoming due, and puts an entry it was in the middle of back to wait after 15 minutes, so any row this returns means the worker is not draining.

### The audit log

`publira server` writes some audit log entries through a queue, so a request does not wait for its entry: refusals and failures in either console, sign-ins, and connection tests. A change made in either console writes its entry in the same transaction as the change instead, and fails when the entry cannot be written, and an export writes its entry before it hands out the file, so neither entry ever waits in the queue. `publira.auditlog.queue.depth` is the number of entries waiting, and `publira.auditlog.entries.dropped` counts the entries lost, by `auditlog.drop_reason`. Alert on any drop, and on a queue depth that keeps growing: the database is not keeping up. The rest of the audit log's metrics are in its [reference](https://github.com/publira/publira/blob/main/server/README.md#operational-monitoring-for-the-asynchronous-audit-log).

## Tracing

Every process but `email-renderer` exports OpenTelemetry traces once `PUBLIRA_TRACING_ENABLED=true` is set on it. Turn it on for `publira server`, `publira worker`, the web apps, and `image-processor` if you run it, together: a page request is then one trace, from the web app through the API to the database queries it made.

Point them at your collector with the variables the OpenTelemetry SDK reads itself:

| Variable | What to set |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | The collector, such as `http://otel-collector:4318` |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`. `publira server` and `publira worker` also accept `grpc`, but the web apps and `image-processor` do not, so `http/protobuf` is the value that works for every process |
| `PUBLIRA_DEPLOYMENT_ENVIRONMENT` | `production`, or the name of the environment. It is recorded on every span, and decides the sampling below |

On the [Docker Compose](../2-deployments/3-docker-compose.md) install, set these and `PUBLIRA_TRACING_ENABLED` in `.env`, which passes them to `server`, which runs the worker too, to the web apps, and to `image-processor`, and run `docker compose up -d` again. A collector you add to the install as a container has to be on the `image-processor` network as well as on `default` to receive the traces of `image-processor`, which is on no other network.

Each process reports under a `service.name` of its own: `publira-api-server`, `publira-admin-api-server`, and `publira-platform-api-server` for the three APIs `publira server` serves, `publira-image-server` for its image delivery, `publira-worker` and a name per scheduled job for `publira worker`, all of them kept when `publira server --with-worker` runs both in one process, and `publira-web-storefront`, `publira-web-admin`, and `publira-web-platform` for the web apps, and `publira-image-processor` for `image-processor`. The full list, and what is recorded on each span, is in the [server's tracing reference](https://github.com/publira/publira/blob/main/server/README.md#distributed-tracing-opentelemetry). The health checks of `publira server` are not traced, so a probe does not fill the backend with a trace every few seconds.

### Sampling

With `PUBLIRA_DEPLOYMENT_ENVIRONMENT` unset, every process counts itself as `development` and records every trace. Any other value records one trace in ten. The decision is made once, where the trace starts, and every process the request goes on to reaches keeps it, so a trace is recorded either whole or not at all. Set the same value on every process.

To sample at another rate, set the SDK's own `OTEL_TRACES_SAMPLER` and `OTEL_TRACES_SAMPLER_ARG`, such as `parentbased_traceidratio` and `0.25`, which replace the default on every process they are set on.

### Why the edge removes trace headers

Every process trusts the trace context a request arrives with: a `traceparent` header makes its span part of the caller's trace, and carries the caller's sampling decision. That is what joins the web app's span to the API's. A browser or the mobile app could send the same header, though, and with it attach its spans to a trace of someone else's, or mark every request as sampled and export a trace for each one past the one-in-ten rate.

So the edge in front of the install removes `traceparent`, `tracestate`, and `baggage` from every request it forwards, as [Trace context](../2-deployments/4-edge/index.md#trace-context) requires of every edge, and every request from outside starts a new trace. The web apps call the API, and the API and the worker call the web apps, directly on the private network rather than through the edge, so their trace context is kept.
