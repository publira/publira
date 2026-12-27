import type { Locale } from "@publira/i18n";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { Select } from "@publira/ui-components/select";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessagesFor } from "#lib/messages";
import { READER_STATUSES } from "#lib/reader-shared";

import type { ReaderFilters } from "../_lib/search-params";
import { readerStatusLabel } from "./reader-status-label";

interface ReaderFilterFormProps {
  filters: ReaderFilters;
  locale: Locale;
}

/** The status options, with "every state" first as the default view. */
const statusOptions = async (
  locale: Locale
): Promise<{ label: string; value: string }[]> => {
  const t = await getMessagesFor(locale);

  return [
    { label: t("admin.readers.filter.status_all"), value: "" },
    ...(await Promise.all(
      READER_STATUSES.map(async (status) => ({
        label: await readerStatusLabel(status, locale),
        value: status,
      }))
    )),
  ];
};

export const ReaderFilterForm = async ({
  filters,
  locale,
}: ReaderFilterFormProps) => {
  const t = await getMessagesFor(locale);

  return (
    <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Field.Root className="md:col-span-2">
        <Field.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.readers.filter.query" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input
            defaultValue={filters.query}
            name="q"
            placeholder={t("admin.readers.filter.query_placeholder")}
            type="search"
          />
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.readers.filter.status" />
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
            <Message message="admin.readers.filter.apply" />
          </Button>
        </Suspense>
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <LinkButton href="/readers" variant="outline">
            <Message message="admin.readers.filter.reset" />
          </LinkButton>
        </Suspense>
      </div>
    </form>
  );
};
