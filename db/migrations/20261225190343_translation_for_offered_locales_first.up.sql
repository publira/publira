-- FUNCTION: page_translation_for
-- The translation of a page to show for a locale, among those in a locale the
-- tenant offers: that locale's, else the tenant default locale's, else the
-- page's oldest. A page whose every translation is in a locale the tenant has
-- switched off is answered with one of those, in the same order, so the
-- console still finds and names it. What a reader is served is
-- published_page_translation_for's, which answers none of them.
CREATE OR REPLACE FUNCTION page_translation_for(page_id uuid, locale text) RETURNS uuid
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT pt.id
    FROM page_translations pt
        JOIN tenants t ON t.id = pt.tenant_id
    WHERE pt.page_id = page_translation_for.page_id
    ORDER BY (pt.locale = ANY (t.supported_locales)) DESC,
        (pt.locale = page_translation_for.locale) DESC,
        (pt.locale = t.default_locale) DESC,
        pt.created_at,
        pt.id
    LIMIT 1
$$;

-- FUNCTION: series_translation_for
-- The translation of a series to show for a locale, among those in a locale
-- the tenant offers: that locale's, else the tenant default locale's, else the
-- series' oldest. An empty locale asks for the tenant default locale's.
--
-- A series whose every translation is in a locale the tenant has switched off
-- is answered with one of those, in the same order. A page has none served
-- then, but a series is joined to its translation wherever it is read, so
-- answering no row would take it out of the catalog, a reader's library, and
-- the console at once.
CREATE OR REPLACE FUNCTION series_translation_for(series_id uuid, locale text) RETURNS SETOF series_translations
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT st.*
    FROM series_translations st
        JOIN tenants t ON t.id = st.tenant_id
    WHERE st.series_id = series_translation_for.series_id
    ORDER BY (st.locale = ANY (t.supported_locales)) DESC,
        (st.locale = series_translation_for.locale) DESC,
        (st.locale = t.default_locale) DESC,
        st.created_at,
        st.id
    LIMIT 1
$$;

-- FUNCTION: episode_translation_for
-- The translation of an episode to show for a locale, picked as
-- series_translation_for picks a series', one in a locale the tenant has
-- switched off included when the episode has no other.
CREATE OR REPLACE FUNCTION episode_translation_for(episode_id uuid, locale text) RETURNS SETOF episode_translations
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT et.*
    FROM episode_translations et
        JOIN tenants t ON t.id = et.tenant_id
    WHERE et.episode_id = episode_translation_for.episode_id
    ORDER BY (et.locale = ANY (t.supported_locales)) DESC,
        (et.locale = episode_translation_for.locale) DESC,
        (et.locale = t.default_locale) DESC,
        et.created_at,
        et.id
    LIMIT 1
$$;

-- FUNCTION: tenant_config_translation_for
-- The copy of a tenant's site to show for a locale, picked as
-- series_translation_for picks a series' translation, one in a locale the
-- tenant has switched off included when there is no other. No row when the
-- tenant has written no copy in any locale.
CREATE OR REPLACE FUNCTION tenant_config_translation_for(tenant_id uuid, locale text) RETURNS SETOF tenant_config_translations
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT tct.*
    FROM tenant_config_translations tct
        JOIN tenants t ON t.id = tct.tenant_id
    WHERE tct.tenant_id = tenant_config_translation_for.tenant_id
    ORDER BY (tct.locale = ANY (t.supported_locales)) DESC,
        (tct.locale = tenant_config_translation_for.locale) DESC,
        (tct.locale = t.default_locale) DESC,
        tct.created_at,
        tct.id
    LIMIT 1
$$;

-- FUNCTION: genre_translation_for
-- The name of a genre to show for a locale, picked as series_translation_for
-- picks a series' translation, one in a locale the tenant has switched off
-- included when the genre has no other.
CREATE OR REPLACE FUNCTION genre_translation_for(genre_id uuid, locale text) RETURNS SETOF genre_translations
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT gt.*
    FROM genre_translations gt
        JOIN tenants t ON t.id = gt.tenant_id
    WHERE gt.genre_id = genre_translation_for.genre_id
    ORDER BY (gt.locale = ANY (t.supported_locales)) DESC,
        (gt.locale = genre_translation_for.locale) DESC,
        (gt.locale = t.default_locale) DESC,
        gt.created_at,
        gt.id
    LIMIT 1
$$;

-- FUNCTION: announcement_translation_for
-- The translation of an announcement to show for a locale, picked as
-- series_translation_for picks a series', one in a locale the tenant has
-- switched off included when the announcement has no other.
CREATE OR REPLACE FUNCTION announcement_translation_for(announcement_id uuid, locale text) RETURNS SETOF announcement_translations
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT at.*
    FROM announcement_translations at
        JOIN tenants t ON t.id = at.tenant_id
    WHERE at.announcement_id = announcement_translation_for.announcement_id
    ORDER BY (at.locale = ANY (t.supported_locales)) DESC,
        (at.locale = announcement_translation_for.locale) DESC,
        (at.locale = t.default_locale) DESC,
        at.created_at,
        at.id
    LIMIT 1
$$;

-- FUNCTION: tenant_coin_name_for
-- The name of a tenant's coin to show for a locale, picked as
-- series_translation_for picks a series' translation, one in a locale the
-- tenant has switched off included when there is no other. No row when the
-- tenant has named the coin in no locale.
CREATE OR REPLACE FUNCTION tenant_coin_name_for(tenant_id uuid, locale text) RETURNS SETOF tenant_coin_name_translations
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT tcn.*
    FROM tenant_coin_name_translations tcn
        JOIN tenants t ON t.id = tcn.tenant_id
    WHERE tcn.tenant_id = tenant_coin_name_for.tenant_id
    ORDER BY (tcn.locale = ANY (t.supported_locales)) DESC,
        (tcn.locale = tenant_coin_name_for.locale) DESC,
        (tcn.locale = t.default_locale) DESC,
        tcn.created_at,
        tcn.id
    LIMIT 1
$$;
