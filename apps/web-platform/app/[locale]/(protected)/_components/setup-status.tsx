import { getLocaleLabel } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { FormMessage } from "@publira/ui-components/form-message";
import * as SectionErrorCatch from "@publira/ui-components/section-error-fallback";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Message } from "#components/message";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import {
  emailConfigurationState,
  getRequiredConfigurationState,
  policyConfigurationState,
  searchConfigurationState,
  storageConfigurationState,
  webPushConfigurationState,
} from "#lib/configuration-status";
import { getPlatformEmailSettings } from "#lib/email-settings";
import { getLocale } from "#lib/locale";
import {
  getPlatformPolicy,
  getPlatformRetentionDefaults,
} from "#lib/platform-policy";
import { getPlatformSettings } from "#lib/platform-settings";
import { getPlatformSearchSettingsForRootLocale } from "#lib/search-settings";
import { searchEngineName } from "#lib/search-settings-shared";
import { getPlatformStorageSettings } from "#lib/storage-settings";
import { getPlatformWebPushSettings } from "#lib/webpush-settings";

import {
  ConfigurationAction,
  ConfigurationRow,
  ConfigurationRowSkeleton,
  ConfigurationStatusBadge,
} from "./configuration-status";

const RequiredNecessity = () => (
  <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
    <Message message="platform.configuration.necessity.required" />
  </Suspense>
);

const OptionalNecessity = () => (
  <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
    <Message message="platform.configuration.necessity.optional" />
  </Suspense>
);

/** Silent when a read failed, since the row that failed already says so. */
const ConfigurationSummary = async () => {
  const state = await getRequiredConfigurationState();

  switch (state) {
    case "needs_setup": {
      return (
        <FormMessage variant="warning">
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="platform.configuration.summary_needs_setup" />
          </Suspense>
        </FormMessage>
      );
    }

    case "ready": {
      return (
        <FormMessage variant="success">
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="platform.configuration.summary_ready" />
          </Suspense>
        </FormMessage>
      );
    }

    default: {
      return null;
    }
  }
};

const GeneralRow = async () => {
  const result = await getPlatformSettings();

  const name = (
    <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
      <Message message="platform.configuration.general.name" />
    </Suspense>
  );

  if (!result.ok) {
    return (
      <ConfigurationRow
        action={<ConfigurationAction href="/general" state="unavailable" />}
        details={result.message}
        name={name}
        necessity={<RequiredNecessity />}
        status={<ConfigurationStatusBadge state="unavailable" />}
      />
    );
  }

  return (
    <ConfigurationRow
      action={<ConfigurationAction href="/general" state="configured" />}
      details={
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message
            message="platform.configuration.general.detail"
            values={{
              language: getLocaleLabel(result.defaultLocale),
              time_zone: result.defaultTimezone,
            }}
          />
        </Suspense>
      }
      name={name}
      necessity={<RequiredNecessity />}
      status={<ConfigurationStatusBadge state="configured" />}
    />
  );
};

const EmailRow = async () => {
  const result = await getPlatformEmailSettings();

  const name = (
    <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
      <Message message="platform.configuration.email.name" />
    </Suspense>
  );

  if (!result.ok) {
    return (
      <ConfigurationRow
        action={
          <ConfigurationAction href="/services/email" state="unavailable" />
        }
        details={result.message}
        name={name}
        necessity={<RequiredNecessity />}
        status={<ConfigurationStatusBadge state="unavailable" />}
      />
    );
  }

  const { settings } = result;
  const state = emailConfigurationState(settings);

  let details = (
    <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
      <Message
        message="platform.configuration.email.configured"
        values={{ from_address: settings.fromAddress }}
      />
    </Suspense>
  );

  if (state === "needs_setup") {
    details = settings.host.trim() ? (
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="platform.configuration.email.password_missing" />
      </Suspense>
    ) : (
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="platform.configuration.email.unconfigured" />
      </Suspense>
    );
  }

  return (
    <ConfigurationRow
      action={<ConfigurationAction href="/services/email" state={state} />}
      details={details}
      name={name}
      necessity={<RequiredNecessity />}
      status={<ConfigurationStatusBadge state={state} />}
    />
  );
};

const StorageRow = async () => {
  const result = await getPlatformStorageSettings();

  const name = (
    <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
      <Message message="platform.configuration.storage.name" />
    </Suspense>
  );

  if (!result.ok) {
    return (
      <ConfigurationRow
        action={
          <ConfigurationAction href="/services/storage" state="unavailable" />
        }
        details={result.message}
        name={name}
        necessity={<RequiredNecessity />}
        status={<ConfigurationStatusBadge state="unavailable" />}
      />
    );
  }

  const state = storageConfigurationState(result.settings);

  return (
    <ConfigurationRow
      action={<ConfigurationAction href="/services/storage" state={state} />}
      details={
        state === "configured" ? (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message
              message="platform.configuration.storage.configured"
              values={{ bucket: result.settings.bucket }}
            />
          </Suspense>
        ) : (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.storage.unconfigured" />
          </Suspense>
        )
      }
      name={name}
      necessity={<RequiredNecessity />}
      status={<ConfigurationStatusBadge state={state} />}
    />
  );
};

const SearchRow = async () => {
  const result = await getPlatformSearchSettingsForRootLocale();

  const name = (
    <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
      <Message message="platform.configuration.search.name" />
    </Suspense>
  );

  if (!result.ok) {
    return (
      <ConfigurationRow
        action={
          <ConfigurationAction href="/services/search" state="unavailable" />
        }
        details={result.message}
        name={name}
        necessity={<OptionalNecessity />}
        status={<ConfigurationStatusBadge state="unavailable" />}
      />
    );
  }

  const { settings } = result;
  const state = searchConfigurationState(settings);

  const engines = {
    engine: searchEngineName(settings.engine),
    serving: searchEngineName(settings.serving.engine),
  };

  let details = (
    <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
      <Message
        message="platform.configuration.search.configured"
        values={engines}
      />
    </Suspense>
  );

  if (settings.buildState === "failed") {
    details = (
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message
          message="platform.configuration.search.failed"
          values={engines}
        />
      </Suspense>
    );
  } else if (settings.buildState === "building") {
    details = (
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message
          message="platform.configuration.search.building"
          values={engines}
        />
      </Suspense>
    );
  } else if (state === "defaults") {
    details = (
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="platform.configuration.search.defaults" />
      </Suspense>
    );
  }

  return (
    <ConfigurationRow
      action={<ConfigurationAction href="/services/search" state={state} />}
      details={details}
      name={name}
      necessity={<OptionalNecessity />}
      status={<ConfigurationStatusBadge state={state} />}
    />
  );
};

const WebPushRow = async () => {
  const locale = await getLocale();
  const result = await getPlatformWebPushSettings(locale);
  await redirectToLoginIfSessionRejected(result);

  const name = (
    <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
      <Message message="platform.configuration.webpush.name" />
    </Suspense>
  );

  if (!result.ok) {
    return (
      <ConfigurationRow
        action={
          <ConfigurationAction href="/services/webpush" state="unavailable" />
        }
        details={result.message}
        name={name}
        necessity={<OptionalNecessity />}
        status={<ConfigurationStatusBadge state="unavailable" />}
      />
    );
  }

  const state = webPushConfigurationState(result.settings);

  return (
    <ConfigurationRow
      action={<ConfigurationAction href="/services/webpush" state={state} />}
      details={
        state === "configured" ? (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.webpush.configured" />
          </Suspense>
        ) : (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.webpush.unconfigured" />
          </Suspense>
        )
      }
      name={name}
      necessity={<OptionalNecessity />}
      status={<ConfigurationStatusBadge state={state} />}
    />
  );
};

const PoliciesRow = async () => {
  const [policy, retention] = await Promise.all([
    getPlatformPolicy(),
    getPlatformRetentionDefaults(),
  ]);

  const name = (
    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
      <Message message="platform.configuration.policies.name" />
    </Suspense>
  );

  if (!(policy.ok && retention.ok)) {
    const failure = policy.ok ? retention : policy;

    return (
      <ConfigurationRow
        action={
          <ConfigurationAction href="/policies/security" state="unavailable" />
        }
        details={failure.ok ? null : failure.message}
        name={name}
        necessity={<OptionalNecessity />}
        status={<ConfigurationStatusBadge state="unavailable" />}
      />
    );
  }

  const state = policyConfigurationState([policy.revision, retention.revision]);

  return (
    <ConfigurationRow
      action={<ConfigurationAction href="/policies/security" state={state} />}
      details={
        state === "defaults" ? (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.policies.defaults" />
          </Suspense>
        ) : (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.policies.configured" />
          </Suspense>
        )
      }
      name={name}
      necessity={<OptionalNecessity />}
      status={<ConfigurationStatusBadge state={state} />}
    />
  );
};

/**
 * A row whose read threw stands as unavailable, the same as one whose read
 * answered a failure, so the other rows and the rest of the Dashboard stay.
 */
const RowBoundary = ({
  children,
  href,
  name,
  necessity,
}: {
  children: ReactNode;
  href: string;
  name: ReactNode;
  necessity: ReactNode;
}) => (
  <SectionErrorCatch.Root
    fallback={
      <ConfigurationRow
        action={<ConfigurationAction href={href} state="unavailable" />}
        details={
          <>
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="platform.common.retry_later" />
            </Suspense>
            <SectionErrorCatch.Digest>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="platform.common.error_id" />
              </Suspense>
            </SectionErrorCatch.Digest>
          </>
        }
        name={
          <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
            {name}
          </Suspense>
        }
        necessity={necessity}
        status={<ConfigurationStatusBadge state="unavailable" />}
      />
    }
  >
    <Suspense fallback={<ConfigurationRowSkeleton />}>{children}</Suspense>
  </SectionErrorCatch.Root>
);

/**
 * Whether each setting the platform needs, or can do without, is in place, with
 * a way into the screen that configures it.
 */
export const SetupStatusSection = () => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="platform.configuration.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="platform.configuration.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SectionErrorCatch.Root fallback={null}>
      <Suspense fallback={<Skeleton className="h-9 w-full" />}>
        <ConfigurationSummary />
      </Suspense>
    </SectionErrorCatch.Root>
    <Table.Root>
      <Table.Header>
        <Table.Row>
          <Table.Head className="w-56">
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="platform.configuration.columns.setting" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-36">
            <Suspense fallback={<SkeletonLine className="h-4 w-14" />}>
              <Message message="platform.configuration.columns.status" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-14" />}>
              <Message message="platform.configuration.columns.details" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-28" />
        </Table.Row>
      </Table.Header>
      <Table.Body>
        <RowBoundary
          href="/general"
          name={<Message message="platform.configuration.general.name" />}
          necessity={<RequiredNecessity />}
        >
          <GeneralRow />
        </RowBoundary>
        <RowBoundary
          href="/services/email"
          name={<Message message="platform.configuration.email.name" />}
          necessity={<RequiredNecessity />}
        >
          <EmailRow />
        </RowBoundary>
        <RowBoundary
          href="/services/storage"
          name={<Message message="platform.configuration.storage.name" />}
          necessity={<RequiredNecessity />}
        >
          <StorageRow />
        </RowBoundary>
        <RowBoundary
          href="/services/search"
          name={<Message message="platform.configuration.search.name" />}
          necessity={<OptionalNecessity />}
        >
          <SearchRow />
        </RowBoundary>
        <RowBoundary
          href="/services/webpush"
          name={<Message message="platform.configuration.webpush.name" />}
          necessity={<OptionalNecessity />}
        >
          <WebPushRow />
        </RowBoundary>
        <RowBoundary
          href="/policies/security"
          name={<Message message="platform.configuration.policies.name" />}
          necessity={<OptionalNecessity />}
        >
          <PoliciesRow />
        </RowBoundary>
      </Table.Body>
    </Table.Root>
  </ConsoleSection.Root>
);
