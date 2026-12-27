import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { InstantInput } from "#components/instant-input";
import { Message } from "#components/message";
import { TimeZoneUnavailableMessage } from "#components/time-zone-unavailable";

interface PublishAtInputProps {
  /**
   * What a value means on this form; the create form and the schedule differ.
   * Shown only while the tenant's zone is known.
   */
  children: ReactNode;
  /** The stored publication instant, empty while there is none. */
  initialValue?: string;
  /** The tenant's zone, `null` when it could not be read. */
  timeZone: string | null;
}

/** When the episode is published, posted as `publish_at`. */
export const PublishAtInput = ({
  children,
  initialValue,
  timeZone,
}: PublishAtInputProps) => (
  <Field.Root>
    <Field.Label>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <Message message="admin.series.episodes.form.publish_at" />
      </Suspense>
    </Field.Label>
    <Field.Content>
      <InstantInput
        initialValue={initialValue}
        name="publish_at"
        step={60}
        timeZone={timeZone}
      />
      <ActionForm.FieldError name="publish_at" />
      {timeZone ? (
        <Field.Description>{children}</Field.Description>
      ) : (
        <TimeZoneUnavailableMessage />
      )}
    </Field.Content>
  </Field.Root>
);
