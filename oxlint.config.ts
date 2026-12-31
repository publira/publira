import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import jsPlugins, { jsPluginSettings } from "ultracite/oxlint/js-plugins";
import next from "ultracite/oxlint/next";
import nextJsPlugins from "ultracite/oxlint/next/js-plugins";
import react from "ultracite/oxlint/react";

export default defineConfig({
  extends: [core, react, next, jsPlugins, nextJsPlugins, antiSlop],
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    "**/gen/**",
    ".agents/skills/**",
  ],
  jsPlugins: [
    { name: "publira", specifier: "./packages/oxlint-plugin/src/index.ts" },
  ],
  overrides: [
    {
      // The screens the design brief governs. See apps/AGENTS.md "Radius,
      // shadow, and the face data is set in".
      files: ["apps/**", "packages/**"],
      rules: {
        "publira/design-tokens": "error",
      },
    },
    {
      files: ["apps/**"],
      rules: {
        "publira/no-message-accessor-parameter": "error",
      },
    },
    {
      /**
       * The files whose functions still take the message accessor. A file
       * leaves the list once none of its functions does, and none is added to
       * it. A `[` or `]` of a path is escaped, because a glob reads a pair of
       * them as a set of characters.
       */
      files: [
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/announcements/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/audit-logs/_components/audit-log-cells.tsx",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/branding/_components/tenant-branding-image-form.tsx",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/branding/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/campaign-banners/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/coins/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/comments/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/genres/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/integrations/payment/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/integrations/sign-in/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/labels/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/pages/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/promotion-codes/_components/promotion-code-terms.tsx",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/promotion-codes/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/reconciliation/_components/reconciliation-labels.tsx",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/reconciliation/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/series/\\[series_id\\]/episodes/\\[episode_id\\]/_components/episode-preview.tsx",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/series/\\[series_id\\]/episodes/\\[episode_id\\]/_lib/eye-catch-actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/series/\\[series_id\\]/episodes/_components/episode-credits-range-form.tsx",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/series/\\[series_id\\]/volumes/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/series/_lib/actions.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/settings/policy/_lib/policy-form-schemas.ts",
        "apps/web-admin/app/\\[tenant_id\\]/\\[locale\\]/(protected)/subscription-plans/_lib/actions.ts",
        "apps/web-admin/app/api/v1/episode-pages/replace/route.ts",
        "apps/web-admin/app/api/v1/episode-pages/route.ts",
        "apps/web-admin/app/api/v1/series-import/route.ts",
        "apps/web-admin/components/eye-catch/aspects.ts",
        "apps/web-admin/components/eye-catch/upload-aspect-image.ts",
        "apps/web-admin/components/passkey-ceremony.ts",
        "apps/web-admin/components/sortable-list.tsx",
        "apps/web-admin/lib/api-keys.ts",
        "apps/web-admin/lib/auth.ts",
        "apps/web-admin/lib/brand-marks.ts",
        "apps/web-admin/lib/coins.ts",
        "apps/web-admin/lib/comment-actions.ts",
        "apps/web-admin/lib/creator.ts",
        "apps/web-admin/lib/email-settings.test.ts",
        "apps/web-admin/lib/email-settings.ts",
        "apps/web-admin/lib/episode.ts",
        "apps/web-admin/lib/eye-catch-image.ts",
        "apps/web-admin/lib/fcm-settings.ts",
        "apps/web-admin/lib/inbound-email-settings.test.ts",
        "apps/web-admin/lib/inbound-email-settings.ts",
        "apps/web-admin/lib/label.ts",
        "apps/web-admin/lib/mail-event-settings.test.ts",
        "apps/web-admin/lib/mail-event-settings.ts",
        "apps/web-admin/lib/mfa.ts",
        "apps/web-admin/lib/page-upload-request.ts",
        "apps/web-admin/lib/page.ts",
        "apps/web-admin/lib/password-refusal.ts",
        "apps/web-admin/lib/payment-settings.test.ts",
        "apps/web-admin/lib/payment-settings.ts",
        "apps/web-admin/lib/purchased-item.ts",
        "apps/web-admin/lib/reader-icon-settings.ts",
        "apps/web-admin/lib/series-import-manifest.ts",
        "apps/web-admin/lib/series-import.ts",
        "apps/web-admin/lib/series.ts",
        "apps/web-admin/lib/service-account-key.ts",
        "apps/web-admin/lib/settings-error.ts",
        "apps/web-admin/lib/settings-request.test.ts",
        "apps/web-admin/lib/settings-request.ts",
        "apps/web-admin/lib/site-settings.ts",
        "apps/web-admin/lib/store-payment-settings.ts",
        "apps/web-admin/lib/tenant-age-verification.ts",
        "apps/web-admin/lib/tenant-analytics-settings.ts",
        "apps/web-admin/lib/tenant-comment-settings.ts",
        "apps/web-admin/lib/tenant-community-limits.ts",
        "apps/web-admin/lib/tenant-crawler-settings-shared.ts",
        "apps/web-admin/lib/tenant-crawler-settings.ts",
        "apps/web-admin/lib/tenant-creator-page-settings.ts",
        "apps/web-admin/lib/tenant-email-rejection-settings.ts",
        "apps/web-admin/lib/tenant-episode-review-settings.ts",
        "apps/web-admin/lib/tenant-legal-pages.ts",
        "apps/web-admin/lib/tenant-mobile-app-association.ts",
        "apps/web-admin/lib/tenant-purchase-settings.ts",
        "apps/web-admin/lib/tenant-retention-settings.ts",
        "apps/web-admin/lib/tenant-sign-in-settings.ts",
        "apps/web-admin/lib/tenant-sign-up-settings.ts",
        "apps/web-admin/lib/tenant-site-verification-shared.ts",
        "apps/web-admin/lib/tenant-site-verification.ts",
        "apps/web-admin/lib/tenant-tax-settings.ts",
        "apps/web-admin/lib/tenant-timezone.test.ts",
        "apps/web-admin/lib/tenant-timezone.ts",
        "apps/web-admin/lib/theme-settings.test.ts",
        "apps/web-admin/lib/theme-settings.ts",
        "apps/web-admin/lib/volume.ts",
        "apps/web-admin/lib/webhooks.ts",
        "apps/web-platform/app/\\[locale\\]/(protected)/operators/\\[operator_id\\]/_lib/actions.ts",
        "apps/web-platform/app/\\[locale\\]/(protected)/policies/_lib/form-schemas.ts",
        "apps/web-platform/app/\\[locale\\]/(protected)/tenants/\\[tenant_id\\]/members/_components/tenant-members-manager.tsx",
        "apps/web-platform/lib/email-change.test.ts",
        "apps/web-platform/lib/mfa.ts",
        "apps/web-platform/lib/operator-proof.ts",
        "apps/web-platform/lib/operators.ts",
        "apps/web-platform/lib/password-change.test.ts",
        "apps/web-platform/lib/password-change.ts",
        "apps/web-platform/lib/password-refusal.ts",
        "apps/web-platform/lib/tenants.ts",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(auth)/login/_components/passkey-sign-in.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(auth)/login/_lib/actions.ts",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(auth)/login/two-step/_lib/actions.test.ts",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(auth)/pay/\\[provider_id\\]/\\[checkout_id\\]/_components/browser-checkout-form.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/creators/\\[creator_id\\]/page.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/genres/\\[genre_id\\]/page.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/labels/\\[label_id\\]/page.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/my/library/_components/purchase-library.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/my/library/_components/purchase-tax.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/series/\\[series_id\\]/episodes/\\[episode_id\\]/_components/episode-comic-viewer.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/series/\\[series_id\\]/page.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/settings/_components/account-icon-field.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/settings/_lib/actions.ts",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/settings/_lib/icon-actions.ts",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/settings/security/_components/passkey-addition.tsx",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/settings/security/_lib/confirmation-refusal.ts",
        "apps/web-storefront/app/\\[tenant_id\\]/\\[locale\\]/(site)/settings/security/_lib/mfa-actions.ts",
        "apps/web-storefront/components/json-ld.test.tsx",
        "apps/web-storefront/components/json-ld.tsx",
        "apps/web-storefront/components/paid-price.tsx",
        "apps/web-storefront/components/payment-provider-choice.tsx",
        "apps/web-storefront/lib/auth-request-refusal-message.ts",
        "apps/web-storefront/lib/email-refusal-message.ts",
        "apps/web-storefront/lib/episode-rating.ts",
        "apps/web-storefront/lib/episode-title.ts",
        "apps/web-storefront/lib/mfa-refusal-message.ts",
        "apps/web-storefront/lib/notification-copy.ts",
        "apps/web-storefront/lib/pages.ts",
        "apps/web-storefront/lib/password-refusal-message.ts",
        "apps/web-storefront/lib/share-text.ts",
      ],
      rules: {
        "publira/no-message-accessor-parameter": "off",
      },
    },
    {
      /**
       * A test names a class in order to assert something about it, which is
       * the opposite of using one: `theme-preview.test.tsx` renders the
       * preview and checks that no gradient utility came back. Reading those
       * as usages would make the rule fire on the tests that defend it.
       */
      files: ["**/*.{test,spec}.{js,jsx,ts,tsx}"],
      rules: {
        "publira/design-tokens": "off",
      },
    },
    {
      // The rule's own advice names the classes it refuses.
      files: ["packages/oxlint-plugin/src/design-tokens.ts"],
      rules: {
        "publira/design-tokens": "off",
      },
    },
    {
      /**
       * The places a raw `<svg>` belongs, each because nothing in
       * `@publira/icons` could stand in for it. See apps/AGENTS.md "Icons".
       */
      files: [
        // The icon set itself, which every other screen draws from.
        "packages/icons/src/**",
        // A generated image rather than an icon: the geometry is computed from
        // the text it encodes, and the fixed black-on-white palette is what
        // makes the code scannable.
        "packages/ui-components/src/qr-code/qr-code.tsx",
        // A chart rather than an icon: its bars and lines are drawn from the
        // figures a screen hands it, in a box the screen sizes, which no fixed
        // glyph can be.
        "packages/ui-components/src/chart/chart.tsx",
      ],
      rules: {
        "publira/no-jsx-svg": "off",
      },
    },
    {
      // `t` of a spec looks up the label of a screen to find it by, and that
      // screen already spells the key out.
      files: ["e2e/**"],
      rules: {
        "publira/literal-message-key": "off",
      },
    },
    {
      // opentype.js names its ES module build in the `module` field alone,
      // which Node.js does not read, so the script imports it by path.
      files: ["scripts/images/generate-logo-mark.ts"],
      rules: {
        "publira/no-package-internals": "off",
      },
    },
    {
      // RuleTester declares its cases through the Vitest functions this file
      // hands it, so no `it()` call appears in the file for the rule to count.
      files: ["packages/oxlint-plugin/src/index.test.ts"],
      rules: {
        "sonarjs/no-empty-test-file": "off",
      },
    },
    {
      /**
       * Next.js calls the code these tests exercise — a page, a layout, a
       * Server Action, a Route Handler, and the components they render — with
       * its own arguments only, and that code reaches `next/*`, the session,
       * and the API client by importing them. No parameter is left for a test
       * to hand it a fake through, so replacing the module is the only seam.
       * The consoles' Vitest setups stand in for `next/root-params`, a
       * placeholder the Next.js compiler replaces and that throws when anything
       * else imports it, for every test at once.
       */
      files: [
        "**/*.test.{ts,tsx}",
        "apps/web-admin/vitest.setup.ts",
        "apps/web-platform/vitest.setup.ts",
      ],
      rules: {
        "anti-slop/no-module-mocking": "off",
      },
    },
    {
      // `Shapes` is the name lucide gives the icon the genre navigation shows,
      // a picture of shapes rather than the structure of a value.
      files: [
        "packages/icons/src/index.ts",
        "packages/icons/src/shapes-icon.tsx",
        "packages/icons/src/glyphs.test.tsx",
        "apps/web-admin/components/admin-navigation.tsx",
      ],
      rules: {
        "anti-slop/no-shape-in-symbol-names": "off",
      },
    },
    {
      // These name the address ranges themselves: the proxies a request's
      // forwarded chain is believed from, and the addresses a tenant's server
      // container may not be reached on.
      files: [
        "packages/utils/src/client-address.ts",
        "packages/utils/src/client-address.test.ts",
        "apps/web-storefront/lib/public-address.ts",
        "apps/web-storefront/lib/public-address.test.ts",
      ],
      rules: {
        "sonarjs/no-hardcoded-ip": "off",
      },
    },
    {
      // Decrypting a page XORs every byte of the image on the main thread, and
      // working a byte's XOR out without the operator takes a loop over its
      // eight bits.
      files: ["packages/comic-viewer-shell/src/viewer-fetch.ts"],
      rules: {
        "no-bitwise": "off",
      },
    },
    {
      // Cursor pagination helpers must await each page sequentially (token
      // depends on the previous response); parallel Promise.all is wrong there.
      files: ["packages/api-client/src/**/*.{ts,tsx}"],
      rules: {
        "no-await-in-loop": "off",
      },
    },
    {
      /**
       * `Date` exemptions. Two kinds, both narrow:
       *
       * 1. An external API is typed `Date` and will not take an instant —
       *    cookie `expires`.
       * 2. Epoch-millisecond arithmetic against an interface that defines its
       *    timestamps that way (the Next.js cache handler's TTLs). `Date.now()`
       *    carries no zone or wall-clock semantics, so the hazard the rule
       *    exists for does not apply.
       *
       * Listed per file, not per package, so a new file in these packages is
       * still covered. Adding a path is a deliberate decision and needs the
       * reason recorded here; "Temporal was inconvenient" is not one.
       * See the coding-standards skill, "Date and time".
       */
      files: [
        // Sets cookie `expires`, typed `Date` by the Next.js cookie API.
        "packages/web-session/src/index.ts",
        // Exercises the cookie `expires` boundary above.
        "packages/web-session/src/index.test.ts",
        // The Google tag's js command takes a Date.
        "apps/web-storefront/lib/analytics-consent.ts",
      ],
      rules: {
        "no-restricted-globals": "off",
      },
    },
    {
      /**
       * `prefer-tag-over-role` wants `<output>` wherever `role="status"`
       * appears, and for a form message that swap is the bug: `<output>` is a
       * resettable element, so the reset React runs after a form Action
       * settles replaces its children with a single text node. React keeps
       * rendering into the nodes that reset detached, and every message after
       * the first stops reaching the document. See apps/AGENTS.md "Live
       * regions in a form".
       */
      files: ["packages/ui-components/src/form-message/form-message.tsx"],
      rules: {
        "jsx-a11y/prefer-tag-over-role": "off",
      },
    },
    {
      // The inline scripts are exported template literals that interpolate,
      // which `isolatedDeclarations` cannot infer a type for and this rule
      // calls inferable.
      files: ["packages/i18n/src/i18n.ts"],
      rules: {
        "typescript/no-inferrable-types": "off",
      },
    },
    {
      /**
       * `LOCALE_LANG_SCRIPT`, the Google tag's consent defaults, and the
       * storefront's theme preference ship as JavaScript source, so the only test that proves anything runs it:
       * asserting on the string would still pass on a script the browser
       * cannot execute. The "dynamic" code is built by the module under test,
       * evaluated in a fresh context against a `document` stub.
       */
      files: [
        "packages/i18n/src/i18n.test.ts",
        "apps/web-storefront/lib/google-tag-scripts.test.ts",
        "apps/web-storefront/lib/theme-preference.test.ts",
      ],
      rules: {
        "sonarjs/code-eval": "off",
      },
    },
    {
      /**
       * `<DocumentLocale>` reapplies the `<head>` script's rule over the locale
       * cookies, and each test has to put the cookies there the way a browser
       * would; a cookie library would only be testing itself.
       */
      files: ["packages/locale/src/document-locale.test.tsx"],
      rules: {
        "unicorn/no-document-cookie": "off",
      },
    },
    {
      /**
       * The locale has to reach `<html lang>` before the browser paints, and a
       * root layout cannot read it: an `<html>` attribute has no child
       * `<Suspense>` boundary a read could move into, so awaiting there
       * settles the whole tree before anything below it can flush. So every
       * root layout renders no locale at all and an inline `<head>` script
       * writes one during parsing, which is the pattern Next.js documents for
       * cookie-driven `<html>` attributes.
       *
       * The injected source is `LOCALE_LANG_SCRIPT` in the cookie consoles and
       * `PATH_LOCALE_LANG_SCRIPT` in `web-storefront`, constants built from
       * `getLocales` and the locale cookie names in `@publira/i18n`. No
       * request-derived value reaches either, and the script writes an
       * attribute rather than markup. See apps/AGENTS.md "UI locale".
       *
       * `web-platform` rewrites onto `/[locale]/...`, so its document lives
       * one directory deep, at `app/[locale]/layout.tsx`, which `*` matches
       * without also covering `(protected)/layout.tsx`. `web-admin` and
       * `web-storefront` put the locale segment below the tenant, which puts
       * their documents one directory deeper, at
       * `app/[tenant_id]/[locale]/layout.tsx`, above the `(protected)`,
       * `(site)`, and `(auth)` layouts.
       */
      files: [
        "apps/web-platform/app/*/layout.tsx",
        "apps/web-admin/app/*/*/layout.tsx",
        "apps/web-storefront/app/*/*/layout.tsx",
      ],
      rules: {
        "react/no-danger": "off",
      },
    },
    {
      /**
       * A schema.org document is the text of a
       * `<script type="application/ld+json">`, and a child string there would
       * be escaped as HTML, which is not JSON any more. So the one component
       * that writes such an element sets its content directly, from
       * `serializeJsonLd` in `lib/json-ld.ts`: `JSON.stringify` output with
       * every `<` escaped, so no value in it, tenant-authored or not, can close
       * the element and add markup.
       */
      files: ["apps/web-storefront/components/json-ld.tsx"],
      rules: {
        "react/no-danger": "off",
      },
    },
    {
      /**
       * The inline half of Google's gtag.js snippet is script by definition,
       * so the loader sets it directly, from `gtagInitScript` in
       * `lib/google-tag-scripts.ts`: the tenant's measurement ID and server
       * container origin, which the API stores only in their fixed formats,
       * written as `JSON.stringify` literals with every `<` escaped.
       */
      files: ["apps/web-storefront/app/*/*/_components/google-tag-loader.tsx"],
      rules: {
        "react/no-danger": "off",
      },
    },
    {
      /**
       * All three apps ship their document with no `lang`, and the `<head>`
       * script the `react/no-danger` override above allows writes one once a
       * locale has been read.
       *
       * Until it runs the document names no language, and a document whose
       * script finds no locale keeps naming none. A `lang` the document is not
       * written in tells a screen reader to pronounce the page in the wrong
       * language, which is worse for the reader this rule protects than an
       * absent one, and it is what apps/AGENTS.md means by not misreporting
       * an unresolved locale as a language.
       */
      files: [
        "apps/web-platform/app/*/layout.tsx",
        "apps/web-admin/app/*/*/layout.tsx",
        "apps/web-storefront/app/*/*/layout.tsx",
      ],
      rules: {
        "jsx-a11y/html-has-lang": "off",
        "jsx-a11y/lang": "off",
      },
    },
    {
      /**
       * The locale Action writes a UI preference, not privileged state: it
       * stores one value from `getLocales()` in `publira_locale`, and every read parses that
       * cookie again (`parseLocaleCookie`), so a forged or hand-edited value is
       * discarded rather than reaching application code. Requiring a
       * session would tie a display setting to sign-in without protecting
       * anything. Every other cookie write in these apps stays covered — the
       * override names this one file per app. See apps/AGENTS.md "UI locale".
       */
      files: ["apps/*/lib/locale-action.ts"],
      rules: {
        "react-doctor/server-auth-actions": "off",
      },
    },
    {
      /**
       * `packages/icons` is the one place allowed to touch `lucide-react`: it
       * is the wrapper that gives every icon the same props and the same
       * import path. See apps/AGENTS.md "Icons".
       */
      files: ["packages/icons/src/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-imports": "off",
      },
    },
  ],
  rules: {
    // Monorepo test names use `*.integration.test.ts` etc.
    "github/filenames-match-regex": "off",
    /**
     * Date/time must go through Temporal (`@publira/utils`), not `Date`.
     * `new Date(str)` reads zone-less input in the host zone and `getTime()`
     * comparisons hide that, so the same value means different instants per
     * browser and per server. See the coding-standards skill, "Date and
     * time".
     */
    "no-restricted-globals": [
      "error",
      {
        // Also catches `globalThis.Date` / `window.Date` / `self.Date`, which
        // the bare `name` form lets through.
        checkGlobalObject: true,
        globals: [
          {
            message:
              "Use Temporal and the @publira/utils date helpers instead of Date (see the coding-standards skill). Only modules feeding an external API that requires a Date are exempt, via an oxlint.config.ts override.",
            name: "Date",
          },
        ],
      },
    ],
    /**
     * Icons come from `@publira/icons`, never straight from `lucide-react`.
     * The wrapper is what keeps one icon set, one prop shape, and one import
     * path across the apps. See apps/AGENTS.md "Icons".
     */
    "no-restricted-imports": [
      "error",
      {
        paths: [
          {
            message:
              "Import icons from @publira/icons instead of lucide-react. Only packages/icons may wrap lucide, via an oxlint.config.ts override.",
            name: "lucide-react",
          },
        ],
        // `paths` is an exact match, so the deep entry points lucide also
        // publishes (`lucide-react/dist/esm/icons/check`) need a pattern.
        patterns: [
          {
            group: ["lucide-react/**"],
            message:
              "Import icons from @publira/icons instead of lucide-react. Only packages/icons may wrap lucide, via an oxlint.config.ts override.",
          },
        ],
      },
    ],
    // The conventions of the AGENTS.md files and the coding-standards skill
    // that one file is enough to decide.
    "publira/dynamic-segment-name": "error",
    "publira/english-test-label": "error",
    "publira/env-name": "error",
    "publira/layout-name": "error",
    "publira/literal-message-key": "error",
    "publira/no-derived-rpc-message": "error",
    "publira/no-instant-false": "error",
    // Icons come from `@publira/icons`, so JSX draws no `<svg>` of its own.
    // See apps/AGENTS.md "Icons".
    "publira/no-jsx-svg": "error",
    "publira/no-native-drag": "error",
    "publira/no-package-internals": "error",
    "publira/no-private-cache-profile": "error",
    "publira/no-template-import": "error",
    "publira/no-throw-in-use-cache": "error",
    "publira/stable-import-name": "error",
    // Fires on non-route modules whose path/name contains "page".
    "react-doctor/nextjs-missing-metadata": "off",
    // Large form/workspace components are known debt.
    "react-doctor/no-giant-component": "off",
    // React Compiler is not enabled in next.config; keep useCallback intentional.
    "react-doctor/react-compiler-no-manual-memoization": "off",
    // Complexity gates are valuable but need dedicated refactors; enable later.
    "sonarjs/cognitive-complexity": "off",
    // Complexity gates are valuable but need dedicated refactors; enable later.
    "sonarjs/expression-complexity": "off",
    // React components use PascalCase; sonarjs only allows camelCase.
    "sonarjs/function-name": "off",
    // Domain unions routinely have 3+ members (status, role, tab keys, …).
    "sonarjs/max-union-size": "off",
    // Repeated UI and error strings are normal; the threshold is too noisy.
    "sonarjs/no-duplicate-string": "off",
    // Flags UI copy that merely mentions a password (false positives).
    "sonarjs/no-hardcoded-passwords": "off",
    // Without type information, which the JS plugin bridge does not give it,
    // this cannot see that `redirect()` returns `never` or that a switch is
    // exhaustive, and it reports an Effect that returns a cleanup on some paths
    // only. TypeScript already rejects a reachable end in a function whose
    // declared return type excludes undefined.
    "sonarjs/no-inconsistent-returns": "off",
    // TypeScript optional fields and API shapes use undefined, not null.
    "sonarjs/no-undefined-assignment": "off",
    // Complexity gates are valuable but need dedicated refactors; enable later.
    "sonarjs/too-many-break-or-continue-in-loop": "off",
  },
  settings: jsPluginSettings,
});
