-- ListTenants is (created_at, id) DESC. Forward uses the DESC query;
-- backward uses ASC so the index can be scanned in reverse. The handler
-- flips ASC rows back into display order. The status filter names the status
-- the platform API answers, where a tenant marked for deletion is 'deleting'
-- rather than the 'suspended' its row keeps. The name filter matches the
-- characters given, as the member searches in user.sql do, so a % or _ in it
-- is not a wildcard. NULL leaves either filter out.
-- cursor rules: proto/README.md.
-- name: ListTenantsDesc :many
SELECT *
FROM tenants
WHERE (
    sqlc.narg('filter_name')::text IS NULL
    OR strpos(lower(name), lower(sqlc.narg('filter_name')::text)) > 0
  )
  AND (
    sqlc.narg('filter_status')::text IS NULL
    OR (sqlc.narg('filter_status')::text = 'deleting' AND deletion_requested_at IS NOT NULL)
    OR (status = sqlc.narg('filter_status')::text AND deletion_requested_at IS NULL)
  )
  AND (
    sqlc.narg('cursor_id')::uuid IS NULL
    OR (
      sqlc.arg('cursor_inclusive')::boolean
      AND (created_at, id) <= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
    )
    OR (
      NOT sqlc.arg('cursor_inclusive')::boolean
      AND (created_at, id) < (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
    )
  )
ORDER BY created_at DESC, id DESC
LIMIT sqlc.arg('limit');

-- name: ListTenantsAsc :many
SELECT *
FROM tenants
WHERE (
    sqlc.narg('filter_name')::text IS NULL
    OR strpos(lower(name), lower(sqlc.narg('filter_name')::text)) > 0
  )
  AND (
    sqlc.narg('filter_status')::text IS NULL
    OR (sqlc.narg('filter_status')::text = 'deleting' AND deletion_requested_at IS NOT NULL)
    OR (status = sqlc.narg('filter_status')::text AND deletion_requested_at IS NULL)
  )
  AND (
    sqlc.narg('cursor_id')::uuid IS NULL
    OR (
      sqlc.arg('cursor_inclusive')::boolean
      AND (created_at, id) >= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
    )
    OR (
      NOT sqlc.arg('cursor_inclusive')::boolean
      AND (created_at, id) > (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
    )
  )
ORDER BY created_at ASC, id ASC
LIMIT sqlc.arg('limit');

-- name: ListTenantsMatching :many
-- Every tenant publiractl's tenant list prints, in the order of ListTenants.
-- Both filters match the characters given, as the name filter of ListTenants
-- does; filter_domains holds the forms one domain is written in, any of which
-- matches, and is empty for no filter. It has no LIMIT: a script takes a single match for the tenant it meant,
-- so a list cut short would hide that there were others.
SELECT *
FROM tenants
WHERE (
    sqlc.narg('filter_name')::text IS NULL
    OR strpos(lower(name), lower(sqlc.narg('filter_name')::text)) > 0
  )
  AND (
    cardinality(sqlc.arg('filter_domains')::text[]) = 0
    OR EXISTS (
      SELECT 1
      FROM unnest(sqlc.arg('filter_domains')::text[]) AS part
      WHERE strpos(lower(tenants.domain), lower(part)) > 0
    )
  )
ORDER BY created_at DESC, id DESC;

-- name: CreateTenant :one
-- Tenant creation for platform administrators.
-- default_locale and supported_locales have no column DEFAULT, so the caller
-- always passes them explicitly. timezone is not left to its column DEFAULT
-- either: the platform default is applied explicitly.
INSERT INTO tenants (id, public_id, domain, admin_domain, image_domain, name, status, timezone, default_locale, supported_locales)
VALUES (sqlc.arg('id'), sqlc.arg('public_id'), sqlc.arg('domain'), sqlc.narg('admin_domain'), sqlc.narg('image_domain'), sqlc.arg('name'), 'active', sqlc.arg('timezone'), sqlc.arg('default_locale'), sqlc.arg('supported_locales')::text[])
RETURNING *;

-- name: UpdateTenantStatus :one
-- Update the tenant status (active / suspended).
UPDATE tenants
SET status = $2
WHERE id = $1
RETURNING *;

-- name: MarkTenantForDeletion :one
-- Marks a suspended tenant for the worker to erase, keeping the time of the
-- first request when it is asked again. No row for a tenant that is not
-- suspended, or that no longer exists.
UPDATE tenants
SET deletion_requested_at = COALESCE(deletion_requested_at, now())
WHERE id = sqlc.arg('id')
    AND status = 'suspended'
RETURNING *;

-- name: ListTenantsMarkedForDeletion :many
-- The tenants waiting to be erased, the longest waiting first.
SELECT *
FROM tenants
WHERE deletion_requested_at IS NOT NULL
ORDER BY deletion_requested_at, id;

-- name: DeleteTenantMarkedForDeletion :execrows
-- Deletes the tenant row once the worker has erased everything else it held.
-- A tenant that is not marked is left alone.
DELETE FROM tenants
WHERE id = sqlc.arg('id')
    AND deletion_requested_at IS NOT NULL;

-- name: UpdateTenantInfo :one
-- Update the tenant name and its domains.
UPDATE tenants
SET name = sqlc.arg('name'),
    domain = sqlc.arg('domain'),
    admin_domain = sqlc.narg('admin_domain'),
    image_domain = sqlc.narg('image_domain')
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: UpdateTenantTimezone :one
-- Update the tenant display time zone (an IANA name). No row when the tenant
-- already has that zone, so the caller can tell a save that changes nothing
-- from one it has to answer for in the audit log.
UPDATE tenants
SET timezone = sqlc.arg('timezone')
WHERE id = sqlc.arg('id')
    AND timezone <> sqlc.arg('timezone')
RETURNING *;

-- name: UpdateTenantDefaultLocale :one
-- The default and the set it belongs to are written in one statement, so the
-- CHECK that the set holds the default sees them together and neither can be
-- saved apart from the other. No row when the tenant already has both, for the
-- reason UpdateTenantTimezone gives.
UPDATE tenants
SET default_locale = sqlc.arg('default_locale'),
    supported_locales = sqlc.arg('supported_locales')::text[]
WHERE id = sqlc.arg('id')
    AND (
        default_locale <> sqlc.arg('default_locale')
        OR supported_locales <> sqlc.arg('supported_locales')::text[]
    )
RETURNING *;

-- name: GetTenantByDomains :one
-- Return the first tenant that matches, keeping the order of the candidate
-- host names.
SELECT t.*
FROM unnest(sqlc.arg('domains')::text[]) WITH ORDINALITY AS candidate(domain, ord)
JOIN tenants t ON t.domain = candidate.domain
ORDER BY candidate.ord
LIMIT 1;

-- name: GetAdminTenantByDomains :one
-- Return the first tenant that matches admin_domain, or the admin.{domain}
-- fallback, keeping the order of the candidate host names.
SELECT t.*
FROM unnest(sqlc.arg('domains')::text[]) WITH ORDINALITY AS candidate(domain, ord)
JOIN tenants t
    ON t.admin_domain = candidate.domain
    OR (
        t.admin_domain IS NULL
        AND candidate.domain = CONCAT('admin.', t.domain)
    )
ORDER BY candidate.ord
LIMIT 1;

-- name: GetTenantByImageDomains :one
-- Return the first tenant whose image_domain matches, keeping the order of the
-- candidate host names.
SELECT t.*
FROM unnest(sqlc.arg('domains')::text[]) WITH ORDINALITY AS candidate(domain, ord)
JOIN tenants t ON t.image_domain = candidate.domain
ORDER BY candidate.ord
LIMIT 1;

-- name: LockTenantHosts :exec
-- Serializes, for the rest of the transaction, the writes that decide which
-- tenant a host name belongs to. The unique constraints keep two domains, two
-- stored admin domains, or two image domains apart, but none of them can see a
-- domain equal to another tenant's console host or image host, so two writes
-- that each pass
-- GetTenantHostsTaken would otherwise both commit.
SELECT pg_advisory_xact_lock(hashtextextended('tenant_hosts', 0));

-- name: GetTenantHostsTaken :one
-- Whether a tenant other than id already serves the domain, the console host,
-- or the image host as any of its own: its domain, its console host, which is
-- its admin_domain or else admin.{domain}, or its image_domain. A NULL
-- image_host is taken by no one. Take LockTenantHosts first, in a statement of
-- its own, so this sees every write that held it before.
--
-- The arguments are normalized hosts, and a stored host is compared in that
-- form too, without letter case or a trailing dot, before a port as well: a
-- host two tenants claimed when hosts were normalized is stored in another form
-- until an operator gives one of them another.
SELECT COALESCE(
        bool_or(
            sqlc.arg('domain')::text IN (h.domain, h.console_host, h.image_host)
        ),
        false
    )::boolean AS domain_taken,
    COALESCE(
        bool_or(
            sqlc.arg('console_host')::text IN (h.domain, h.console_host, h.image_host)
        ),
        false
    )::boolean AS console_host_taken,
    COALESCE(
        bool_or(
            sqlc.narg('image_host')::text IN (h.domain, h.console_host, h.image_host)
        ),
        false
    )::boolean AS image_host_taken
FROM tenants t
CROSS JOIN LATERAL (
    SELECT lower(regexp_replace(t.domain, '\.+(:[0-9]+)?$', '\1')) AS domain,
        lower(regexp_replace(COALESCE(t.admin_domain, CONCAT('admin.', t.domain)), '\.+(:[0-9]+)?$', '\1')) AS console_host,
        lower(regexp_replace(t.image_domain, '\.+(:[0-9]+)?$', '\1')) AS image_host
) h
WHERE t.id <> sqlc.arg('id');

-- name: LockTenantForUpdate :one
-- Lock the tenant row so concurrent writes to the tenant's branding
-- serialize: the branding image uploads and deletes (icon, logo, sign-in
-- image, brand marks), and the theme saves, each of which reads the image or
-- the theme in use first to decide what it changes.
-- That read must be a separate statement: READ COMMITTED freezes its snapshot
-- at statement start, so waiting for the lock in the same statement would
-- still see the pre-wait row.
SELECT id
FROM tenants
WHERE id = $1
FOR UPDATE;

-- Every tenant, for a maintenance job that works through them one at a time.
-- name: ListTenantIDs :many
SELECT id
FROM tenants
ORDER BY id;

-- ListTenantIDs with the zone each tenant's calendar days are counted in.
-- name: ListTenantTimeZones :many
SELECT id, timezone
FROM tenants
ORDER BY id;

-- name: CountAllTenants :one
SELECT COUNT(*)::int
FROM tenants;

-- name: CountActiveTenants :one
SELECT COUNT(*)::int
FROM tenants
WHERE status = 'active';

-- name: CountSuspendedTenants :one
-- A tenant marked for deletion stays suspended until the worker erases it, and
-- is left out here as the Tenants list's suspended filter leaves it out.
SELECT COUNT(*)::int
FROM tenants
WHERE status = 'suspended'
    AND deletion_requested_at IS NULL;

-- name: GetTenantByPublicID :one
SELECT *
FROM tenants
WHERE public_id = $1
LIMIT 1;

-- name: GetTenantByID :one
SELECT *
FROM tenants
WHERE id = $1
LIMIT 1;

-- name: GetTenantByIDForUpdate :one
-- The tenant, locked until the transaction ends, for a change of its status
-- that depends on the status it reads: resuming a tenant, and marking one for
-- deletion, each wait for the other rather than both committing.
SELECT *
FROM tenants
WHERE id = $1
FOR UPDATE;

-- name: GetTenantByUserIDAcrossTenants :one
SELECT t.id,
    t.public_id,
    t.name,
    t.created_at
FROM tenants t
    JOIN users u ON u.tenant_id = t.id
WHERE u.id = $1
LIMIT 1;

-- name: GetTenantConfigByTenantID :one
SELECT *
FROM tenant_config
WHERE tenant_id = $1
LIMIT 1;

-- name: UpsertTenantAgeVerification :one
-- An upsert for the reason UpsertTenantCommentSettings gives.
INSERT INTO tenant_config (tenant_id, age_verification)
VALUES ($1, $2)
ON CONFLICT (tenant_id) DO UPDATE
SET age_verification = EXCLUDED.age_verification,
    updated_at = NOW()
RETURNING *;

-- name: UpsertTenantEpisodeReviewRequired :one
-- An upsert for the reason UpsertTenantCommentSettings gives.
INSERT INTO tenant_config (tenant_id, episode_review_required)
VALUES ($1, $2)
ON CONFLICT (tenant_id) DO UPDATE
SET episode_review_required = EXCLUDED.episode_review_required,
    updated_at = NOW()
RETURNING *;

-- name: UpsertTenantPurchaseSettings :one
-- An upsert for the reason UpsertTenantCommentSettings gives. The default and
-- the store listings are written together because the console offers them as
-- one card, and the listings are where an app-only purchase sends a reader.
INSERT INTO tenant_config (tenant_id, purchase_availability, app_store_url, google_play_url)
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('purchase_availability'),
        sqlc.narg('app_store_url'),
        sqlc.narg('google_play_url')
    )
ON CONFLICT (tenant_id) DO UPDATE
SET purchase_availability = EXCLUDED.purchase_availability,
    app_store_url = EXCLUDED.app_store_url,
    google_play_url = EXCLUDED.google_play_url,
    updated_at = NOW()
RETURNING *;

-- name: UpsertTenantTipSettings :one
-- An upsert for the reason UpsertTenantCommentSettings gives. Whether tips are
-- on and the amounts offered are written together, since tips cannot be on
-- without an amount to give.
INSERT INTO tenant_config (tenant_id, tips_enabled, tip_amounts)
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('tips_enabled'),
        sqlc.arg('tip_amounts')::integer []
    )
ON CONFLICT (tenant_id) DO UPDATE
SET tips_enabled = EXCLUDED.tips_enabled,
    tip_amounts = EXCLUDED.tip_amounts,
    updated_at = NOW()
RETURNING *;

-- name: GetTenantTipAmounts :one
-- The amounts a reader may tip in, empty while the tenant takes no tips, so
-- a caller offers what this answers and nothing when it is empty. A tenant
-- with no config row takes none.
SELECT COALESCE((
        SELECT CASE WHEN tc.tips_enabled THEN tc.tip_amounts ELSE '{}'::integer [] END
        FROM tenant_config tc
        WHERE tc.tenant_id = sqlc.arg('tenant_id')
    ), '{}'::integer [])::integer [] AS tip_amounts;

-- name: LockTenantConfigByTenantID :one
-- Serializes the writes that together decide whether the store route has a
-- store that can sell: the store settings and the app association. A tenant
-- with no row has nothing to lock and cannot be on the store route either.
SELECT *
FROM tenant_config
WHERE tenant_id = $1
FOR UPDATE;

-- name: GetTenantAppPurchaseRoute :one
-- A tenant with no config row has no row here either, and sells through the
-- external checkout, which is what the column's default says.
SELECT app_purchase_route
FROM tenant_config
WHERE tenant_id = $1
LIMIT 1;

-- name: GetTenantCreatorPages :one
-- A tenant with no config row has no row here either, and shows its creators
-- nothing, which is what the columns' defaults say.
SELECT creator_pages_enabled,
    creator_pages_show_sales
FROM tenant_config
WHERE tenant_id = $1
LIMIT 1;

-- name: UpsertTenantCreatorPageSettings :one
-- An upsert for the reason UpsertTenantCommentSettings gives. Both switches
-- are written together because the console offers them as one card, and a
-- tenant may record that sales will be shown before turning the pages on.
INSERT INTO tenant_config (tenant_id, creator_pages_enabled, creator_pages_show_sales)
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('creator_pages_enabled'),
        sqlc.arg('creator_pages_show_sales')
    )
ON CONFLICT (tenant_id) DO UPDATE
SET creator_pages_enabled = EXCLUDED.creator_pages_enabled,
    creator_pages_show_sales = EXCLUDED.creator_pages_show_sales,
    updated_at = NOW()
RETURNING *;

-- name: UpsertTenantAppPurchaseRoute :one
-- An upsert for the reason UpsertTenantCommentSettings gives.
INSERT INTO tenant_config (tenant_id, app_purchase_route)
VALUES ($1, $2)
ON CONFLICT (tenant_id) DO UPDATE
SET app_purchase_route = EXCLUDED.app_purchase_route,
    updated_at = NOW()
RETURNING app_purchase_route;

-- name: UpsertTenantCommentSettings :one
-- The settings screen can save what the tenant has decided about commenting
-- for a tenant whose config row does not exist yet, so both columns are
-- written without disturbing the columns the other settings cards own.
--
-- The mode and the automatic removal threshold are written together because
-- the console offers them as one card: saving them separately would leave a
-- tenant who changed both with one of the two stored when the second write
-- failed.
INSERT INTO tenant_config (tenant_id, comment_mode, comment_auto_hide_report_threshold)
VALUES ($1, $2, $3)
ON CONFLICT (tenant_id) DO UPDATE
SET comment_mode = EXCLUDED.comment_mode,
    comment_auto_hide_report_threshold = EXCLUDED.comment_auto_hide_report_threshold,
    updated_at = NOW()
RETURNING *;

-- name: GetTenantLegalPages :one
-- The pages a tenant names as its terms of service and its privacy policy. A
-- page is published when any translation of it in a locale the tenant offers
-- is, as the storefront serves it then, and is read in the translation
-- published_page_translation_for picks for the locale; an unpublished page is
-- read in the one page_translation_for picks. No row where the tenant has no
-- config.
SELECT tc.terms_page_id,
    terms.slug AS terms_slug,
    terms_translation.locale AS terms_locale,
    terms_translation.title AS terms_title,
    (published_page_translation_for(terms.id, sqlc.arg('locale')) IS NOT NULL)::boolean AS terms_published,
    terms_translation.published_version_id AS terms_published_version_id,
    tc.privacy_page_id,
    privacy.slug AS privacy_slug,
    privacy_translation.locale AS privacy_locale,
    privacy_translation.title AS privacy_title,
    (published_page_translation_for(privacy.id, sqlc.arg('locale')) IS NOT NULL)::boolean AS privacy_published,
    privacy_translation.published_version_id AS privacy_published_version_id
FROM tenant_config tc
    LEFT JOIN pages terms ON terms.tenant_id = tc.tenant_id
    AND terms.id = tc.terms_page_id
    LEFT JOIN page_translations terms_translation ON terms_translation.id = COALESCE(
        published_page_translation_for(terms.id, sqlc.arg('locale')),
        page_translation_for(terms.id, sqlc.arg('locale'))
    )
    LEFT JOIN pages privacy ON privacy.tenant_id = tc.tenant_id
    AND privacy.id = tc.privacy_page_id
    LEFT JOIN page_translations privacy_translation ON privacy_translation.id = COALESCE(
        published_page_translation_for(privacy.id, sqlc.arg('locale')),
        page_translation_for(privacy.id, sqlc.arg('locale'))
    )
WHERE tc.tenant_id = sqlc.arg('tenant_id');

-- name: UpsertTenantLegalPages :one
-- An upsert for the reason UpsertTenantCommentSettings gives. Both pages are
-- written together because the console offers them as one card.
INSERT INTO tenant_config (tenant_id, terms_page_id, privacy_page_id)
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.narg('terms_page_id'),
        sqlc.narg('privacy_page_id')
    )
ON CONFLICT (tenant_id) DO UPDATE
SET terms_page_id = EXCLUDED.terms_page_id,
    privacy_page_id = EXCLUDED.privacy_page_id,
    updated_at = NOW()
RETURNING *;

-- name: UpsertTenantMobileAppAssociation :one
-- An upsert for the reason UpsertTenantCommentSettings gives. Both platforms
-- are written together because the console offers them as one card, and an
-- unconfigured platform is written as NULL and an empty list.
INSERT INTO tenant_config (
        tenant_id,
        android_application_id,
        android_sha256_cert_fingerprints,
        ios_team_id,
        ios_bundle_identifier
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.narg('android_application_id'),
        sqlc.arg('android_sha256_cert_fingerprints')::text [],
        sqlc.narg('ios_team_id'),
        sqlc.narg('ios_bundle_identifier')
    )
ON CONFLICT (tenant_id) DO UPDATE
SET android_application_id = EXCLUDED.android_application_id,
    android_sha256_cert_fingerprints = EXCLUDED.android_sha256_cert_fingerprints,
    ios_team_id = EXCLUDED.ios_team_id,
    ios_bundle_identifier = EXCLUDED.ios_bundle_identifier,
    updated_at = NOW()
RETURNING *;
