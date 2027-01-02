# proto

This directory contains Protobuf definitions and contract decisions shared by multiple RPCs. As specified in [buf.gen.yaml](../buf.gen.yaml), generated output goes to `server/internal/proto/gen` (Go / Connect), `packages/api-client/src/gen` (TypeScript), `mobile/lib/api/gen` (Dart), and `crates/image-processor/src/gen` (Rust, for the image processing service); regenerate all four with `pnpm generate`, which runs every plugin locally and needs the Flutter SDK for the Dart one.

## Lint, format, and comments

`pnpm proto:lint` runs `buf lint` with the rules in [`buf.yaml`](../buf.yaml) and fails on a file that `buf format` would change; `pnpm preflight` and the `Check` job run it. `pnpm buf format -w` writes the format.

No rule reads what a comment says, so three spellings are the author's to keep:

- An error code is written the way it goes over the wire, in lowercase: `invalid_argument`, not `INVALID_ARGUMENT` or `InvalidArgument`.
- The timestamp format is `RFC 3339`, with the space.
- A size counted in powers of 1024 is in `KiB` or `MiB`, not `KB` or `MB`.

## Who may call an RPC

The comment over an RPC ends with one line that says what it asks of its caller, so the contract answers that without the server's code beside it. The line is the last one, directly above `rpc`.

| Package | Last line | Values |
| --- | --- | --- |
| `publira.admin.v1` | `Minimum role: <role>.` | The weakest tenant role the RPC admits: `tenant_auditor`, `tenant_editor`, or `tenant_admin`. The `AdminAuthService` RPCs that run before a session exists, or act on the caller's own account, carry no line |
| `publira.platform.v1` | `Minimum role: <role>.` | The weakest operator role the RPC admits: `platform_auditor`, `platform_operator`, or `platform_super_admin`. `none` when it can be called without an operator's session |
| `publira.v1` | `Authentication: <value>.` | `required`: a request without a valid reader session is `unauthenticated`. `optional`: a guest is answered, a session changes the answer or what is recorded, and one that does not verify does not fail the call. `none`: the RPC verifies no session |

An RPC that says `none` may still ask for another credential, such as a webhook's signature, a token from a mail, or the platform service token; its comment, or the comment on the field that carries the credential, says which. An `optional` RPC may take one beside the session in the same way, as the catalog reads take a `preview_grant`.

`TestEveryAdminRPCRequiresItsLevel`, `TestEveryPlatformRPCNamesItsMinimumRole`, and `TestEveryPublicRPCNamesItsAuthentication` in `server/api/` hold the line to what the server does, so a new RPC without one fails them.

## Compatibility with the previous release

The web apps and `publira server` of a release work with those of the release before it, in either direction. An install replaces its processes one copy at a time, may bring up either side first, and may roll one of them back, so for a while the newer web apps call the older server, or the older web apps the newer one. A change to `proto/` is therefore made so that both pairs keep working: what the newest release sends still means what it meant, and what it reads still arrives. A contract that no release tag carries yet is not held to this, and changes freely until one does.

The Next.js apps call the server over gRPC, and the mobile app and the server's calls to `email-renderer` and to the image processing service use the Connect protocol, all of them in binary Protobuf; the server answers the Connect protocol's JSON as well. In binary a field is known by its number and an enum value by its integer, and a side keeps what it does not know without acting on it. That is what makes an addition safe, and what decides how every other change is made:

- **Add rather than change.** A new field, message, or RPC is safe in both directions. The older side ignores a field it does not know, and answers an RPC it does not have with `unimplemented`, which costs the newer side only what that RPC adds.
- **A field keeps the meaning, type, name, number, and presence it shipped with.** Turning an implicit-presence field into `optional` reads an older client's empty value as "not sent"; renumbering or retyping a field makes the older side read other bytes, and renaming one changes the name a JSON caller sends and looks for. When a field has to mean something else, add another field and replace the old one as below.
- **A new enum value reaches the older side as an integer it has no name for.** Go and protobuf-es both keep the number rather than turning it into `*_UNSPECIFIED`, so what happens next is whatever the older code does with a value outside its `switch`: a handler that answers `invalid_argument` for it, as `rankingKeyForPeriod` does, fails the request, and a web app that falls through to a default shows that default. Read how the newest release treats a value it does not know before adding one, and add a field instead when that treatment does harm. Over JSON the older side drops a name it does not know, and the field reads as unspecified.
- **Replacing a field or an RPC takes two releases.** The first adds the replacement and keeps the old one working on both sides, and marks the old one `deprecated = true`. Its server accepts and answers both, because the older web apps know only the old one. Its web apps keep working against the older server too: they send the old field beside the new one and read the old one when the new one is missing, and they fall back to the old RPC when the new one answers `unimplemented`. The release after it removes the old one, and puts a removed field's number and name in `reserved`, so neither is reused with another meaning. Retiring one with no replacement takes the same two releases with nothing added: the first stops reading the field but keeps sending it, or stops calling the RPC from its web apps while its server keeps answering it, and the release after removes it.

`scripts/check-proto-compat.sh` runs `buf breaking` against the newest release tag with the rules in [`buf.yaml`](../buf.yaml), and the `Check` job runs it on every pull request: a field renamed, retyped, or deleted without reserving its number and name, or one whose presence changed, fails it. Run it before pushing a change to `proto/`. What no rule can see is the author's judgement and the reviewer's: whether a field still means what it meant, whether the release before handles a new enum value it does not know, and whether the release before still calls an RPC that a change deletes.

### The public API outlives the release

The public API, `publira.v1`, has callers that do not upgrade with the install: a tenant's mobile app stays on each reader's device at the release it was built from, and anything else built on the install's `/rpc/publira.v1.` was built against whichever release it was. From `1.0.0` on, an app built from any `1.x` release keeps working with every later `1.x` server, as [Installed apps and the public API](../docs/en/2-deployments/10-releases.md#installed-apps-and-the-public-api) promises operators. For `publira.v1`, and for the `publira.types.v1` messages it sends and reads, that changes the rules above:

- **Nothing is removed.** A field or an RPC that a replacement takes over is marked `deprecated = true`, and the server keeps answering and filling it in for as long as the package is `publira.v1`: the release that would remove it never comes. The web apps and the mobile app of the newer release move to the replacement; the server does not stop serving the old one. A field or an RPC that nothing replaces stays the same way.
- **What a `1.x` client sent is still accepted.** A request field the server did not require stays optional, a value the server accepted is not refused, and an RPC keeps the effect it had for a request that does not set the fields added after it.
- **A new enum value reaches an installed app as unspecified.** Dart's `protobuf` package, which the mobile app decodes with, keeps no number it has no name for: the field reads as its zero value, `*_UNSPECIFIED`, and a repeated field leaves the value out. Add a value only where every `1.x` app treats the field's unspecified value harmlessly, and add a field instead where it does not.
- **Removing anything takes a new package.** `publira.v2` is added in a major release that keeps serving `publira.v1` beside it, so the apps built against `publira.v1` keep working through it. Retiring `publira.v1` itself is a change that breaks an install, made in a later major release.

`scripts/check-proto-compat.sh` holds `proto/publira/v1` and `proto/publira/types/v1` to this once the newest release tag is `1.0.0` or later: a field, an enum value, an RPC, or a service deleted from them fails it even with its number and name reserved. A release checked against the one before is held to every `1.x` release before it, since none of them could delete anything either. Whether the server still answers what an RPC answered and still fills in a deprecated field, whether a request a `1.x` app sends is still accepted, and whether every `1.x` app reads a new enum value harmlessly, is the author's judgement and the reviewer's. Until a `1.x` tag exists, `publira.v1` follows the two-release rules above, and `publira.admin.v1`, `publira.platform.v1`, `publira.email.v1`, and `publira.image.v1`, called only by the processes released with them, follow them after `1.0.0` too.

## A closed set of values is an enum

A field whose value is one of a fixed set — a state, a kind, a role, a reason — is an enum, never a string whose values a comment lists. Adding a value to an enum is the change [Compatibility with the previous release](#compatibility-with-the-previous-release) asks a reader to weigh against what the newest release does with a value it does not know; adding one to a string is a change to the server alone that leaves `proto/` as it was, so nothing in the diff prompts that look. A set the API already has an enum for is that enum wherever it appears, in any namespace, so that one set is not spelled two ways: import the file that declares it rather than declaring another, and [move it to `publira.types.v1`](#a-type-two-apis-share-is-in-publiratypesv1) when that file belongs to one API and another needs it.

A string that already holds such a set cannot become an enum in place, which would retype it. It is replaced as that section describes: the enum field is added beside it, named after its enum, the server sends both, and the string is marked `deprecated = true` with a comment naming the release that may remove it. Where a replacement is not worth it, the set's values are listed on one field, and every other field that holds the same set names that field instead of listing them again, so that a value is added in one place.

## A type two APIs share is in `publira.types.v1`

A message or an enum that two of `publira.v1`, `publira.admin.v1`, and `publira.platform.v1` send or read with the same fields or values is declared once, in `proto/publira/types/v1`, so that a field or a value added to it cannot be missed in a second copy. Two messages that only share a name, because each API shows its own view of the entity, are not such a type and stay in their packages: the `CoinPack` a tenant sells and the `CoinPack` a reader buys.

What to do with a type that one API has already shipped, once a second one needs it, depends on its kind, because `scripts/check-proto-compat.sh` compares the two differently:

- **An enum moves to `publira.types.v1`**, with its name, its value names, and its numbers unchanged. A field that takes it still reads and writes the same in binary and in JSON, and passes the check.
- **A message stays in the package that declared it**, and the second API imports it from there, as `publira.admin.v1` does with the limits of `publira/platform/v1/policy.proto`. The check knows a field's message by its full name, package included, so a field whose message moves fails it. For the same reason, two copies of a message that a release already carries both stay, and a field added to one is added to the other. `publira.platform.v1` cannot import from `publira.admin.v1`, which imports it already, and `buf lint` refuses the cycle: there the platform API declares its own copy, as it does of `Passkey` and `MfaConfirmation`, and the copies are held to the same.

## Naming a service, an RPC, a message, or a field

What is added to `proto/` is named by the rules below, so that a concept the API already names does not get a second spelling. Some names in the tree predate the rules and are no precedent: a new name follows the rule even beside an older one that does not. An existing name is part of the generated code, the URL path, or the JSON, so it is never changed in place. It is replaced as [Compatibility with the previous release](#compatibility-with-the-previous-release) describes, or stays as it is.

**Services and messages**

- A service is named for its subject in the singular, after its package's prefix: `Admin` in `publira.admin.v1`, `Platform` in `publira.platform.v1`, and none in any other package. `AdminGenreService`, `PlatformTenantService`, `CatalogService`.
- A request and a response are named for their RPC alone, without the service's name, which `buf lint` would also accept: `CreateGenreRequest`. Two RPCs in one package therefore cannot share a name.
- An entity's message carries no package prefix, because the package already says whose view of the entity it is: `PromotionCode`, not `AdminPromotionCode`. `Platform` and `Tenant` stay where they say whose the thing is rather than which API answers it: `PlatformStorageSettings`, `TenantEmailSettings`.

**RPCs**

- Lifting a suspension is `Unsuspend`, the opposite of `Suspend`: `UnsuspendReader`. `Resume` is the opposite of `Pause`.
- Replacing the whole of a list is `Set`, with the list in the plural: `SetVolumeEpisodes`. `Replace` puts one thing in the place of another, as `ReplaceEpisodeImage` does.
- Saving settings is `Update`, the first save included, never `Upsert` or `Save`: `UpdateTenantEmailSettings`.
- A read in `publira.v1` that answers only with what belongs to the signed-in reader has `My` after its verb: `ListMyPurchases`.

**Fields**

- An IANA time zone is `time_zone`, two words, with any qualifier in front: `default_time_zone`.
- A filter on a range of time is `<event>_from`, inclusive, and `<event>_to`, exclusive: `created_from` and `created_to`.
- A flag that says a secret is stored is `has_<secret>`: `has_client_secret`. It is `configured` only where the message has no one secret to name, because it speaks for a whole set of credentials or for a field that its `name` identifies.
- A boolean never starts with `is_`: `published`, not `is_published`.
- A count, a limit, or a threshold is a signed integer, `int32` or `int64`, even though it is never negative: `int32 published_series_count`.

## Naming an entity: `id` or `public_id`

An entity has two identifiers. `id` is its primary key, a UUIDv7. `public_id` is the short string its page addresses show: the storefront's and the consoles' URLs name a series, an episode, a reader, or a tenant by it. Which one a field carries follows one rule, so a client never has to hold both for the same entity to make its next request:

- **A request names an entity by its primary key**: `id` for the record the RPC acts on, `<entity>_id` for any other, whether the request writes it, narrows a list to it, or stores it with another record, as an announcement's audience does. The client takes it from the response it chose the entity from, so a screen that lets a person pick an entity offers it from a list it has read rather than a field to type a `public_id` into.
- **The exception is a read that resolves an address.** A page has only its address to go on, and a primary key stays out of an address a reader can see, so the `Get` that loads the page an address names takes the `public_id` from the path, together with the `public_id` of any parent the path carries (`GetEpisodeRequest.series_public_id`), and so does a storefront list that a reader's address narrows (`ListPublishedSeriesRequest.genre_public_id`). The response carries the `id` that every other request from the page names the entity by. A console's list filter is not such a read: the console picks the entity from a list it has read, and its own addresses, which only staff see, carry the primary key.
- **A response names an entity the way its clients use it next**: by `<entity>_id` where a client sends it back in a request, by `<entity>_public_id` where a client builds the entity's address from it, and by both only where clients do both. An entity's own message carries both, as `id` and `public_id`, since a client links to it and acts on it. A reference that no client links from, such as the list of episodes an operation changed, is the primary key alone.

Moving a field from one identifier to the other replaces it as [Compatibility with the previous release](#compatibility-with-the-previous-release) describes: the release that adds `<entity>_id` reads its `<entity>_public_id` twin while the key is empty, and answers the twin beside the key, and the release after reserves the twin. A list keys its tokens by the field the request named a filter with, so a token the previous release issued keeps paging the list it was issued for.

## The width of an amount of money

An amount of money is an integer in the minor unit of its currency. In `publira.admin.v1` its width follows from what the amount is, so that a console never converts one amount to compare it with another of the same purchase:

- **A price a tenant sets on something it sells is `int32`**: the price of an episode, a volume, a pack of coins, or a subscription plan, and the amounts offered for a tip.
- **An amount recorded of a payment is `int64`**, and so is every total of them: what a purchase was sold at and its list price, what was refunded or is asked to be, the tax in it, and the sales and payouts of a report or a royalty statement. The column behind a single purchase's amount is an `integer`, and the field is `int64` all the same, because the amounts it is added to and compared with are.

`publira.v1` carries the amounts of one purchase as `int32` and totals as `int64`. A field that shipped at the other width is replaced as [Compatibility with the previous release](#compatibility-with-the-previous-release) describes, not retyped.

## Request size

A procedure reads at most 1 MiB of one request message. A request past its procedure's bound is refused as `resource_exhausted` while it is read, before it is decoded, so a caller with no session cannot make the server hold more than that. The procedures whose request carries an upload or a webhook body read more: one that carries an image reads that image's own limit in the base64 the JSON encoding carries it in, and 1 MiB beside it; `UploadEpisodeImages` reads its 128 MiB upload the same way; and `ProcessInboundEmailWebhook` reads 33 MiB. The payment and App Store webhooks cap their payloads at 64 KiB and stay within the 1 MiB.

The bounds live in `server/api/*/server.go`, in the `readLimits` table beside each namespace's handler registrations; a new procedure that takes more than 1 MiB is added there.

## The reader's locale

A `locale` field on a public request is the language the reader reads in. When a request that carries one is made with a reader's session, the server records it as that reader's last locale, whichever RPC it is, and the notifications written for the reader afterwards are in that language; the tenant's default locale stands in until one is recorded. An empty `locale` names no language and records nothing, so a client sends the locale it renders in, the tenant's default included, on its signed-in requests.

What a read answers is the translation in that locale, else the one in the tenant's default locale, else the oldest: of a series, an episode, a genre, an announcement, a page, the site's copy, and the name of the tenant's coin alike. A translation in a locale the tenant offers (`Tenant.supported_locales`) always comes before one in a locale it has switched off, so asking for a switched-off locale answers as if nothing were written in it. What is translated into switched-off locales alone is still answered, in one of those, except a page, which is not served then. The comments on the fields shorten this to "in this locale, else the tenant's default locale's, else the oldest one".

## Cursor pagination for list RPCs

Use cursor pagination consistently for list RPCs. `offset` skips the requested number of rows, so later pages become slower. Inserts and deletes while paginating can also duplicate or omit records at the page boundary.

`ListPublishedSeries` (`publira/v1/catalog.proto`) was the first implementation of this pattern. Copy it for new list RPCs.

### Fields

| Direction | Field | Type | Meaning |
| --- | --- | --- | --- |
| Request | `token` | `string` | Pass the `previous_token` or `next_token` returned by the preceding response unchanged. An empty string means the first page |
| Request | `limit` | `int32` | Maximum items per page. Fall back to the default for `<= 0` or a value above the maximum |
| Request | `order` | `enum` | Sort order. Present only on lists whose order can be selected. Assign the default order to `*_UNSPECIFIED = 0` |
| Response | `previous_token` | `string` | Token for retrieving the **previous** page. Empty on the first page |
| Response | `next_token` | `string` | Token for retrieving the **next** page. Empty on the last page |

- Keep the default and maximum as constants for each RPC. Unless there is a specific reason, use a default of 20 and a maximum of 100 (matching `ListAuditLogs`).
- The presence of `previous_token` and `next_token` directly controls whether to show “previous” and “next.” The client does not need to know the total count.
- If a boundary row disappears and a page has no items, return the supplied token as a **recovery token** in the direction opposite to travel. Returning both tokens empty leaves the client no way to get back other than restarting at the first page.
- **Recover only once.** A recovery token re-queries inclusively against the boundary row, so it can return to the original page when that row remains. If the boundary row itself is gone, the recovery query also has no items, and a token assembled from it points to the same empty page. When an empty page's token is a recovery token, return both `previous_token` and `next_token` empty so the client falls back to the first page. Do not make it move back and forth between empty pages.
- Do not return a total count. `COUNT(*)` negates the benefit of cursors; design a separate RPC when a count is needed.

### Token contents

A token is an **opaque** string to the client. It is unpadded base64url encoding of this form:

```
v1|<direction>|<sort key 1>|<sort key 2>|...
```

- `direction` is `f` (the token points to the next page) or `b` (the previous page). The server reverses comparison operators and `ORDER BY` for the direction, then restores the row order before returning rows for `b`.
- A sort key is the sort-order key value of a boundary row. Use the final row of the page for `f` and the first row for `b`.
- The client does not depend on this structure. It neither assembles nor disassembles it, and only returns the received string unchanged.
- A recovery token appends `inclusive` after the sort keys. SQL uses this flag to change `<` to `<=` (or `>` to `>=` in ascending order), re-querying with the boundary row included. This key also lets the server identify a recovery token and enforce the one-recovery rule above. Any other trailing string produces `invalid_argument`.
- A token that is refused, whether malformed or issued for another list, produces `invalid_argument` with the one message of `rpcerrors.NewPageTokenError`. Do not name the reason in the message: it would expose the token's internal structure.

Go encoding and validation live in [server/internal/pagination](../server/internal/pagination). Use its helpers to normalize a limit, encode and decode a token, trim a page, and assemble the tokens of a response, and `rpcerrors.DecodePageToken` to answer a token that is refused; do not reimplement base64 or the recovery token for each RPC.

### Sort keys

- Make the sort-key combination **unique**. When ties exist, the keyset-scan `WHERE` can either skip tied rows together or keep returning the same row.
- Use the primary-key `id` as the tiebreaker. `id` is UUIDv7 and therefore ordered by creation time, so equal `published_at` or `created_at` values still have a meaningful order. The selected sort direction determines whether later-created rows come first or last. `public_id` is a Base58 value from `crypto/rand` and has no ordering, so do not use it as a sort key.
- Use row-value comparison for keyset scans. `(a.created_at, a.id) < ($1, $2)` can use a composite index, while `a.created_at < $1 OR (a.created_at = $1 AND a.id < $2)` may not.
- Index the same combination as the sort keys. A btree can scan in reverse, so separate ascending and descending indexes are unnecessary.
- **Do not branch `ORDER BY` on a runtime parameter.** `CASE WHEN $1 THEN ... END` does not align with index ordering, which can force a full sort before `LIMIT` and defeat keyset pagination. Use separate queries with a fixed `ORDER BY` for each order.
- If a list row is expensive (`json_agg` or multiple `LEFT JOIN`s), make the keyset scan a lightweight query that returns only IDs, then fetch display data by ID. This keeps one heavy query while each sort-order query stays short. `ListPublishedSeries` uses this pattern (`ListActiveSeriesIDsBy*` in `db/query/published_series.sql` and `ListActiveSeriesByIDs` in `db/query/published_series_display.sql`).

### SQL queries

Every paginated query under `db/query/` spells its arguments one way, so that a handler fills them without reading the SQL first:

- **First page.** The cursor's arguments are nullable, `sqlc.narg('cursor_<key>')`, one per sort key, and the first page leaves all of them NULL. The query tests the **last sort key**, the tiebreaker, and no other: `sqlc.narg('cursor_id')::uuid IS NULL OR ...`. A list whose only sort key is unique, such as the period of a royalty statement, tests that key. Do not add a `has_cursor` flag, and do not stand in a sentinel such as a nil UUID or `0` for “no cursor.”
- **Direction.** The two queries of a list end in `Asc` and `Desc` (before `AcrossTenants`, where a query has that suffix), after the direction of the **first** sort key: `ListRelatedSeriesIDsDesc` sorts by `score DESC` and `ListRelatedSeriesIDsAsc` reads the same list backwards. Neither is named after its role, as `Reversed` would be, because which of the two reads forwards depends on the list.
- **Page size.** The argument is `sqlc.arg('limit')`.
- **Arguments.** Name them with `sqlc.arg` and `sqlc.narg`, never with `@name`. A positional `$1` is left only in queries that are not lists; do not copy it into a new one.

A worker's batch scan is not a list a client pages through: it only moves forward, holds its own position, and issues no token. It may keep `after_<key>` arguments that start from a value sorting below every row, as `ListPushDevicesForNotification` in `db/query/user_push_device.sql` does. Its page size is still `limit`.

### Lists with selectable ordering

- Put the **order name** (such as `published_at_desc`) in the first token key. The same token points to a different position if its order changes, so reject a token whose name does not match with `invalid_argument`. Silently reinterpreting it can jump to a non-existent page.
- When the client changes order, discard its token and request the first page again. The UI must follow the rule “reset to page 1 when changing sort order.”
- Scan direction is the exclusive OR of whether the sort order is descending and whether the token goes toward the previous page. Pass only this single resolved direction to SQL; do not combine two flags in SQL.

### Lists with filters

- A filter decides which rows the list holds, so a boundary row sits somewhere else once it changes — the same problem the order name solves. Bind the token to the filters as well, by appending the ones that are on to the order name in that first key (`published_at_desc+has_free_episodes`), and reject a mismatch with `invalid_argument`. A request with no filter therefore keeps the plain order name, and an unfiltered list needs no change.
- A filter that narrows to one value carries that value in the key, after the filter's own name (`published_at_desc+genre:GENRE0000001`), because two values of the same filter are two different lists. Append the filters in a fixed order rather than in the order the request happened to carry them, so one narrowed list always names itself the same way.
- Changing a filter resets the client to page 1, exactly as changing the order does.
- The calling surface (`ClientSurface`) decides which rows a list holds as well, so every token of a list it narrows — the catalog's, and the reader's own follows, history, library, and notifications — carries it too, as a leading `surface:<name>` key ahead of the list's own keys, and a token presented from another surface is `invalid_argument`. A web URL opened in the app is where one would otherwise cross over.
- Keep the filter out of the sort keys. It narrows the list rather than ordering it, so the keyset comparison and the index it walks stay as they are.

### Existing `limit` / `offset`

No list RPC takes `offset` any longer: every one that did has its number and name in `reserved`. Moving a list from `offset` to cursors changes what its request means, so it is a replacement as [Compatibility with the previous release](#compatibility-with-the-previous-release) describes: the release that adds `token` keeps honouring `offset` while `token` is empty, and the release after it removes `offset` and reserves its number and name. Keep `limit` as the number of items per page.

### Implementation checklist

1. Add `token` and `limit` to the request, and `previous_token` and `next_token` to the response.
2. Rewrite SQL as a keyset scan. Provide queries with a fixed `ORDER BY` for each sort order (and a reverse for previous-page direction), and index the sort-key combination.
3. In the handler, process `pagination.NormalizeLimit` and `rpcerrors.DecodePageToken`, fetch `limit + 1` items, then `pagination.Page`, and assemble both tokens from the boundary rows with `pagination.TimeUUIDTokens`, `pagination.CountUUIDTokens`, or, for other sort keys, `pagination.Tokens`. A list with other sort keys reads them from the token with `Cursor.Reader`, and passes its recovery token through `pagination.RecoverOnce`.
4. Run `pnpm generate` and confirm `sqlc diff` is clean.
