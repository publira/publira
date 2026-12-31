#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

acquire_e2e_lock

# `pnpm setup:db` (migrate + dev seed) against the E2E Postgres: db/commands.sh
# prefers PUBLIRA_DB_URL over the Dev Container `db` hostname, which does not
# resolve here. The seeded tenants' hosts carry this run's edge port.

e2e_log "running pnpm setup:db against ${PUBLIRA_DB_URL}"
(cd "${REPO_ROOT}" && PUBLIRA_EDGE_PORT="${PUBLIRA_E2E_EDGE_PORT}" pnpm setup:db)

# The dev seed names the Dev Container's `mailpit` service, a host that
# resolves neither here nor on the CI runner: every server in this stack is a
# host process and reaches mailpit on the port compose published. Rewriting the
# rows is what gives the mail-sending flows one path that behaves the same in
# both places, so a spec can read a confirmation link the database keeps only
# the hash of.
e2e_log "pointing SMTP settings at mailpit on 127.0.0.1:${PUBLIRA_E2E_MAILPIT_SMTP_PORT}"
psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -c "
  UPDATE platform_smtp_config
  SET host = '127.0.0.1', port = ${PUBLIRA_E2E_MAILPIT_SMTP_PORT}, revision = revision + 1, updated_at = NOW();
  UPDATE tenant_smtp_config
  SET host = '127.0.0.1', port = ${PUBLIRA_E2E_MAILPIT_SMTP_PORT}, updated_at = NOW();
"

# The forms that cause mail — sign-up, the resend, the password reset, the
# address change — are limited per address and per origin, and so are the
# sign-ins that fail. A suite drives them far more often than a person does, and
# every spec reaches the servers from the one browser, so the built-in
# allowances would refuse the later cases of a run instead of letting them
# assert what they are about. The limits themselves are covered by the Go tests;
# every other value here is the built-in default.
e2e_log "widening the mail-request and failed sign-in limits of the platform policy"
psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -c "
  INSERT INTO platform_policy_config (
    singleton, mfa_required_for_tenant_admin, mfa_required_for_platform_operator,
    password_verify_limit_per_minute, password_verify_limit_per_day,
    mail_request_limit_per_address_per_hour, mail_request_limit_per_address_per_day,
    mail_request_limit_per_source_per_hour, mail_request_limit_per_source_per_day,
    comment_post_limit_per_minute, comment_post_limit_per_day,
    comment_report_limit_per_minute, comment_report_limit_per_day,
    comment_duplicate_window_minutes,
    episode_rating_limit_per_minute, episode_rating_limit_per_day,
    contact_message_limit_per_account_per_hour, contact_message_limit_per_account_per_day,
    contact_message_limit_per_client_per_hour, contact_message_limit_per_client_per_day,
    viewer_preferences_limit_per_minute, viewer_preferences_limit_per_day,
    notification_settings_limit_per_minute, notification_settings_limit_per_day,
    store_purchase_confirm_limit_per_minute, store_purchase_confirm_limit_per_day,
    wait_free_ticket_use_limit_per_minute, wait_free_ticket_use_limit_per_day,
    legal_page_agreement_limit_per_minute, legal_page_agreement_limit_per_day,
    identity_link_limit_per_minute, identity_link_limit_per_day,
    icon_change_limit_per_minute, icon_change_limit_per_day,
    passkey_limit_per_minute, passkey_limit_per_day,
    series_remainder_checkout_limit_per_minute, series_remainder_checkout_limit_per_day,
    subscription_checkout_limit_per_minute, subscription_checkout_limit_per_day,
    purchase_checkout_limit_per_minute, purchase_checkout_limit_per_day,
    login_account_limit_per_minute, login_account_limit_per_day,
    login_source_limit_per_hour, login_source_limit_per_day,
    disposable_email_domains_url
  )
  VALUES (TRUE, FALSE, FALSE, 5, 50, 1000, 1000, 1000, 1000, 10, 100, 10, 50, 10, 30, 300, 3, 10, 10, 30, 30, 300, 30, 300, 10, 100, 10, 100, 10, 50, 5, 20, 5, 20, 10, 50, 10, 50, 10, 50, 10, 100, 5, 50, 1000, 1000, '')
  ON CONFLICT (singleton) DO UPDATE
  SET mail_request_limit_per_address_per_hour = EXCLUDED.mail_request_limit_per_address_per_hour,
      mail_request_limit_per_address_per_day = EXCLUDED.mail_request_limit_per_address_per_day,
      mail_request_limit_per_source_per_hour = EXCLUDED.mail_request_limit_per_source_per_hour,
      mail_request_limit_per_source_per_day = EXCLUDED.mail_request_limit_per_source_per_day,
      login_source_limit_per_hour = EXCLUDED.login_source_limit_per_hour,
      login_source_limit_per_day = EXCLUDED.login_source_limit_per_day,
      revision = platform_policy_config.revision + 1,
      updated_at = NOW();
"

# A reader may ask for one archive of their data an hour and a day. The member
# settings suite asks once per attempt, so a retry, or a second run against the
# same stack, would be refused before it reached what it asserts.
e2e_log "widening the data export limit of the platform policy"
psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -c "
  UPDATE platform_policy_config
  SET data_export_limit_per_hour = 100,
      data_export_limit_per_day = 100,
      revision = revision + 1,
      updated_at = NOW();
"

# No disposable-domain list ships with the server, so the stack names the one
# its stand-in serves, as an operator names a maintained list. A tenant refuses
# nothing from it until it switches the list on, which only the email rejection
# suite does, on a tenant of its own. The documentation's screenshots of the
# policy show this URL, so another port or path changes them.
disposable_email_domains_url="http://127.0.0.1:${PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT}/disposable-email-domains"
e2e_log "naming ${disposable_email_domains_url} as the disposable email domain list"
psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -c "
  UPDATE platform_policy_config
  SET disposable_email_domains_url = '${disposable_email_domains_url}',
      revision = revision + 1,
      updated_at = NOW();
"

# Creates the bucket and uploads the images the development seed's rows name:
# every series' and label's eye-catch, every creator's icon, and every episode's
# body pages.
# The bucket is saved with the publiractl the stack's servers were built
# beside, when there is one, rather than one `go run` compiles.
e2e_log "running pnpm seed:storage"
publiractl="${REPO_ROOT}/server/bin/publiractl"
if [[ -x "${publiractl}" ]]; then
  (cd "${REPO_ROOT}" && PUBLIRA_PUBLIRACTL="${publiractl}" pnpm seed:storage)
else
  (cd "${REPO_ROOT}" && pnpm seed:storage)
fi

# The development seed dates its catalogue and its accounts from the moment it
# runs, which a screenshot compared pixel by pixel cannot absorb. Applied here
# rather than by the screenshot specs so every suite reads the same dates the
# baseline was taken against.
screenshot_baseline_sql="${REPO_ROOT}/db/seeds/scenarios/160_screenshot_baseline.sql"
e2e_log "applying ${screenshot_baseline_sql}"
psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -q -f "${screenshot_baseline_sql}"

# The ranking the engagement batch would have computed. Applied here for the
# same reason as the baseline above: the screenshot projects photograph the
# seeded state before any suite has applied a scenario, and the chart and the
# top page's numbered module have to be there when they do.
ranking_sql="${REPO_ROOT}/db/seeds/scenarios/170_ranking.sql"
e2e_log "applying ${ranking_sql}"
psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -q -f "${ranking_sql}"

# Web Push, configured. Applied here rather than by a spec because the setting
# is platform-wide: every storefront offers the browser notification switch
# once it exists, so the stack starts in that state for every suite.
web_push_sql="${REPO_ROOT}/db/seeds/scenarios/250_web_push.sql"
e2e_log "applying ${web_push_sql}"
psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -q -f "${web_push_sql}"

# On OpenSearch the engine is saved as the platform's, the way an operator
# saves it, and the index is built before any server starts rather than by the
# worker's first pass: the seed above wrote its rows straight to Postgres, and
# the suite's first search must not find the storefront still on sql.
if [[ "${PUBLIRA_E2E_SEARCH_BACKEND}" == "opensearch" ]]; then
  if [[ ! -x "${publiractl}" ]]; then
    e2e_err "publiractl binary not found at ${publiractl}; run: pnpm build:server"
    exit 1
  fi
  e2e_log "saving the search engine ${PUBLIRA_E2E_OPENSEARCH_URL}"
  "${publiractl}" search set --engine opensearch --url "${PUBLIRA_E2E_OPENSEARCH_URL}"
  e2e_log "building the catalog index"
  "${publiractl}" search reindex
fi

e2e_log "database and storage ready"
