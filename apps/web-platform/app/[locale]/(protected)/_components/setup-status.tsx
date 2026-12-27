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
import { getPlatformSearchSettings } from "#lib/search-settings";
import { searchEngineName } from "#lib/search-settings-shared";
import { getPlatformStorageSettings } from "#lib/storage-settings";
import { getPlatformWebPushSettings } from "#lib/webpush-settings";

import * as ConfigurationRow from "./configuration-row";
import {
  ConfigurationAction,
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
      <ConfigurationRow.Root>
        <ConfigurationRow.Setting>
          <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
          <ConfigurationRow.Necessity>
            <RequiredNecessity />
          </ConfigurationRow.Necessity>
        </ConfigurationRow.Setting>
        <ConfigurationRow.Status>
          <ConfigurationStatusBadge state="unavailable" />
        </ConfigurationRow.Status>
        <ConfigurationRow.Details>{result.message}</ConfigurationRow.Details>
        <ConfigurationRow.Action>
          <ConfigurationAction href="/general" state="unavailable" />
        </ConfigurationRow.Action>
      </ConfigurationRow.Root>
    );
  }

  return (
    <ConfigurationRow.Root>
      <ConfigurationRow.Setting>
        <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
        <ConfigurationRow.Necessity>
          <RequiredNecessity />
        </ConfigurationRow.Necessity>
      </ConfigurationRow.Setting>
      <ConfigurationRow.Status>
        <ConfigurationStatusBadge state="configured" />
      </ConfigurationRow.Status>
      <ConfigurationRow.Details>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message
            message="platform.configuration.general.detail"
            values={{
              language: getLocaleLabel(result.defaultLocale),
              time_zone: result.defaultTimezone,
            }}
          />
        </Suspense>
      </ConfigurationRow.Details>
      <ConfigurationRow.Action>
        <ConfigurationAction href="/general" state="configured" />
      </ConfigurationRow.Action>
    </ConfigurationRow.Root>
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
      <ConfigurationRow.Root>
        <ConfigurationRow.Setting>
          <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
          <ConfigurationRow.Necessity>
            <RequiredNecessity />
          </ConfigurationRow.Necessity>
        </ConfigurationRow.Setting>
        <ConfigurationRow.Status>
          <ConfigurationStatusBadge state="unavailable" />
        </ConfigurationRow.Status>
        <ConfigurationRow.Details>{result.message}</ConfigurationRow.Details>
        <ConfigurationRow.Action>
          <ConfigurationAction href="/services/email" state="unavailable" />
        </ConfigurationRow.Action>
      </ConfigurationRow.Root>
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
    <ConfigurationRow.Root>
      <ConfigurationRow.Setting>
        <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
        <ConfigurationRow.Necessity>
          <RequiredNecessity />
        </ConfigurationRow.Necessity>
      </ConfigurationRow.Setting>
      <ConfigurationRow.Status>
        <ConfigurationStatusBadge state={state} />
      </ConfigurationRow.Status>
      <ConfigurationRow.Details>{details}</ConfigurationRow.Details>
      <ConfigurationRow.Action>
        <ConfigurationAction href="/services/email" state={state} />
      </ConfigurationRow.Action>
    </ConfigurationRow.Root>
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
      <ConfigurationRow.Root>
        <ConfigurationRow.Setting>
          <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
          <ConfigurationRow.Necessity>
            <RequiredNecessity />
          </ConfigurationRow.Necessity>
        </ConfigurationRow.Setting>
        <ConfigurationRow.Status>
          <ConfigurationStatusBadge state="unavailable" />
        </ConfigurationRow.Status>
        <ConfigurationRow.Details>{result.message}</ConfigurationRow.Details>
        <ConfigurationRow.Action>
          <ConfigurationAction href="/services/storage" state="unavailable" />
        </ConfigurationRow.Action>
      </ConfigurationRow.Root>
    );
  }

  const state = storageConfigurationState(result.settings);

  return (
    <ConfigurationRow.Root>
      <ConfigurationRow.Setting>
        <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
        <ConfigurationRow.Necessity>
          <RequiredNecessity />
        </ConfigurationRow.Necessity>
      </ConfigurationRow.Setting>
      <ConfigurationRow.Status>
        <ConfigurationStatusBadge state={state} />
      </ConfigurationRow.Status>
      <ConfigurationRow.Details>
        {state === "configured" ? (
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
        )}
      </ConfigurationRow.Details>
      <ConfigurationRow.Action>
        <ConfigurationAction href="/services/storage" state={state} />
      </ConfigurationRow.Action>
    </ConfigurationRow.Root>
  );
};

const SearchRow = async () => {
  const result = await getPlatformSearchSettings();

  const name = (
    <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
      <Message message="platform.configuration.search.name" />
    </Suspense>
  );

  if (!result.ok) {
    return (
      <ConfigurationRow.Root>
        <ConfigurationRow.Setting>
          <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
          <ConfigurationRow.Necessity>
            <OptionalNecessity />
          </ConfigurationRow.Necessity>
        </ConfigurationRow.Setting>
        <ConfigurationRow.Status>
          <ConfigurationStatusBadge state="unavailable" />
        </ConfigurationRow.Status>
        <ConfigurationRow.Details>{result.message}</ConfigurationRow.Details>
        <ConfigurationRow.Action>
          <ConfigurationAction href="/services/search" state="unavailable" />
        </ConfigurationRow.Action>
      </ConfigurationRow.Root>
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
    <ConfigurationRow.Root>
      <ConfigurationRow.Setting>
        <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
        <ConfigurationRow.Necessity>
          <OptionalNecessity />
        </ConfigurationRow.Necessity>
      </ConfigurationRow.Setting>
      <ConfigurationRow.Status>
        <ConfigurationStatusBadge state={state} />
      </ConfigurationRow.Status>
      <ConfigurationRow.Details>{details}</ConfigurationRow.Details>
      <ConfigurationRow.Action>
        <ConfigurationAction href="/services/search" state={state} />
      </ConfigurationRow.Action>
    </ConfigurationRow.Root>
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
      <ConfigurationRow.Root>
        <ConfigurationRow.Setting>
          <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
          <ConfigurationRow.Necessity>
            <OptionalNecessity />
          </ConfigurationRow.Necessity>
        </ConfigurationRow.Setting>
        <ConfigurationRow.Status>
          <ConfigurationStatusBadge state="unavailable" />
        </ConfigurationRow.Status>
        <ConfigurationRow.Details>{result.message}</ConfigurationRow.Details>
        <ConfigurationRow.Action>
          <ConfigurationAction href="/services/webpush" state="unavailable" />
        </ConfigurationRow.Action>
      </ConfigurationRow.Root>
    );
  }

  const state = webPushConfigurationState(result.settings);

  return (
    <ConfigurationRow.Root>
      <ConfigurationRow.Setting>
        <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
        <ConfigurationRow.Necessity>
          <OptionalNecessity />
        </ConfigurationRow.Necessity>
      </ConfigurationRow.Setting>
      <ConfigurationRow.Status>
        <ConfigurationStatusBadge state={state} />
      </ConfigurationRow.Status>
      <ConfigurationRow.Details>
        {state === "configured" ? (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.webpush.configured" />
          </Suspense>
        ) : (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.webpush.unconfigured" />
          </Suspense>
        )}
      </ConfigurationRow.Details>
      <ConfigurationRow.Action>
        <ConfigurationAction href="/services/webpush" state={state} />
      </ConfigurationRow.Action>
    </ConfigurationRow.Root>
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
      <ConfigurationRow.Root>
        <ConfigurationRow.Setting>
          <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
          <ConfigurationRow.Necessity>
            <OptionalNecessity />
          </ConfigurationRow.Necessity>
        </ConfigurationRow.Setting>
        <ConfigurationRow.Status>
          <ConfigurationStatusBadge state="unavailable" />
        </ConfigurationRow.Status>
        <ConfigurationRow.Details>
          {failure.ok ? null : failure.message}
        </ConfigurationRow.Details>
        <ConfigurationRow.Action>
          <ConfigurationAction href="/policies/security" state="unavailable" />
        </ConfigurationRow.Action>
      </ConfigurationRow.Root>
    );
  }

  const state = policyConfigurationState([policy.revision, retention.revision]);

  return (
    <ConfigurationRow.Root>
      <ConfigurationRow.Setting>
        <ConfigurationRow.Name>{name}</ConfigurationRow.Name>
        <ConfigurationRow.Necessity>
          <OptionalNecessity />
        </ConfigurationRow.Necessity>
      </ConfigurationRow.Setting>
      <ConfigurationRow.Status>
        <ConfigurationStatusBadge state={state} />
      </ConfigurationRow.Status>
      <ConfigurationRow.Details>
        {state === "defaults" ? (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.policies.defaults" />
          </Suspense>
        ) : (
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.configuration.policies.configured" />
          </Suspense>
        )}
      </ConfigurationRow.Details>
      <ConfigurationRow.Action>
        <ConfigurationAction href="/policies/security" state={state} />
      </ConfigurationRow.Action>
    </ConfigurationRow.Root>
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
      <ConfigurationRow.Root>
        <ConfigurationRow.Setting>
          <ConfigurationRow.Name>
            <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
              {name}
            </Suspense>
          </ConfigurationRow.Name>
          <ConfigurationRow.Necessity>{necessity}</ConfigurationRow.Necessity>
        </ConfigurationRow.Setting>
        <ConfigurationRow.Status>
          <ConfigurationStatusBadge state="unavailable" />
        </ConfigurationRow.Status>
        <ConfigurationRow.Details>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.common.retry_later" />
          </Suspense>
          <SectionErrorCatch.Digest>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="platform.common.error_id" />
            </Suspense>
          </SectionErrorCatch.Digest>
        </ConfigurationRow.Details>
        <ConfigurationRow.Action>
          <ConfigurationAction href={href} state="unavailable" />
        </ConfigurationRow.Action>
      </ConfigurationRow.Root>
    }
  >
    <Suspense fallback={<ConfigurationRow.Skeleton />}>{children}</Suspense>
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
