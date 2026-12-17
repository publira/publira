import type { Locale } from "@publira/i18n";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { formatDateTime } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { PlatformDashboardRecentEvent } from "#lib/dashboard";

import { RecentEventTarget } from "./recent-event-target";

/**
 * What happened, in the operator's own language.
 * `ListRecentPlatformEventsAcrossTenants` produces exactly these three kinds,
 * each with a key written out here so it stays a literal at the point it is
 * rendered; anything the query grows later falls back to the wording the row
 * itself carries.
 */
const RecentEventMessage = ({
  event,
}: {
  event: PlatformDashboardRecentEvent;
}) => {
  switch (event.eventType) {
    case "tenant_created": {
      return <Message message="platform.dashboard.events.tenant_created" />;
    }

    case "operator_role_granted": {
      return (
        <Message message="platform.dashboard.events.operator_role_granted" />
      );
    }

    case "end_user_created": {
      return <Message message="platform.dashboard.events.end_user_created" />;
    }

    default: {
      return event.action;
    }
  }
};

interface RecentEventRowsProps {
  events: readonly PlatformDashboardRecentEvent[];
  locale: Locale;
  timeZone: string;
}

/**
 * One table row per recent event. An event carries no ID and its time is to
 * the second, so events of one kind about one target in the same second share
 * every field the key reads; how many of them came before tells them apart.
 */
export const RecentEventRows = ({
  events,
  locale,
  timeZone,
}: RecentEventRowsProps) => {
  const counts = new Map<string, number>();

  return events.map((event) => {
    const fingerprint = `${event.at}-${event.eventType}-${event.target}`;
    const count = counts.get(fingerprint) ?? 0;
    counts.set(fingerprint, count + 1);

    return (
      <Table.Row key={`${fingerprint}:${count}`}>
        <Table.Cell className="font-medium">
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <RecentEventMessage event={event} />
          </Suspense>
        </Table.Cell>
        <Table.Cell>
          <RecentEventTarget event={event} />
        </Table.Cell>
        <Table.Cell>{event.actor || "system"}</Table.Cell>
        <Table.Cell>
          {formatDateTime(event.at, {
            fallback: "-",
            locale,
            timeZone,
          })}
        </Table.Cell>
      </Table.Row>
    );
  });
};
