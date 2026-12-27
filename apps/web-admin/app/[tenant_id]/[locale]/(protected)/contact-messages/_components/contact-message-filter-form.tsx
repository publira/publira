import type { Locale } from "@publira/i18n";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { Select } from "@publira/ui-components/select";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { CONTACT_MESSAGE_STATUSES } from "#lib/contact-message-shared";
import { getMessagesFor } from "#lib/messages";

import type { ContactMessageFilters } from "../_lib/search-params";
import { contactMessageStatusLabel } from "./contact-message-status-label";

interface ContactMessageFilterFormProps {
  filters: ContactMessageFilters;
  locale: Locale;
}

/** The status options, with "every state" first as the default view. */
const statusOptions = async (
  locale: Locale
): Promise<{ label: string; value: string }[]> => {
  const t = await getMessagesFor(locale);

  return [
    { label: t("admin.contact_messages.filter.status_all"), value: "" },
    ...(await Promise.all(
      CONTACT_MESSAGE_STATUSES.map(async (status) => ({
        label: await contactMessageStatusLabel(status, locale),
        value: status,
      }))
    )),
  ];
};

/**
 * Finds the one message a reader's reference names. A form of its own, because
 * a reference names a message whatever its state: submitted beside the status,
 * it would come back empty whenever the inbox was filtered to another one.
 */
export const ContactMessageReferenceForm = async ({
  filters,
  locale,
}: ContactMessageFilterFormProps) => {
  const t = await getMessagesFor(locale);

  return (
    <form className="grid gap-4 md:grid-cols-2">
      <Field.Root>
        <Field.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.contact_messages.filter.reference" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="off"
            defaultValue={filters.reference}
            name="reference"
            placeholder={t(
              "admin.contact_messages.filter.reference_placeholder"
            )}
            type="search"
          />
        </Field.Content>
      </Field.Root>

      <div className="flex items-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <Button type="submit" variant="outline">
            <Message message="admin.contact_messages.filter.reference_submit" />
          </Button>
        </Suspense>
      </div>
    </form>
  );
};

export const ContactMessageFilterForm = async ({
  filters,
  locale,
}: ContactMessageFilterFormProps) => (
  <form className="grid gap-4 md:grid-cols-2">
    <Field.Root>
      <Field.Label>
        <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
          <Message message="admin.contact_messages.filter.status" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <Select
          defaultValue={filters.status}
          items={await statusOptions(locale)}
          name="status"
        />
      </Field.Content>
    </Field.Root>

    <div className="flex items-end gap-2">
      <Suspense fallback={<SkeletonButton className="w-24" />}>
        <Button type="submit">
          <Message message="admin.contact_messages.filter.apply" />
        </Button>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-24" />}>
        <LinkButton href="/contact-messages" variant="outline">
          <Message message="admin.contact_messages.filter.reset" />
        </LinkButton>
      </Suspense>
    </div>
  </form>
);
