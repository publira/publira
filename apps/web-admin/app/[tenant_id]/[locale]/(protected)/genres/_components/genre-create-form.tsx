import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { TenantLocales } from "#lib/tenant-locales";

import { createGenreAction } from "../_lib/actions";
import { GenreNameFields } from "./genre-name-fields";

export const GenreCreateForm = ({
  namePlaceholder,
  tenantId,
  tenantLocales,
}: {
  namePlaceholder: string;
  tenantId: string;
  tenantLocales: TenantLocales | null;
}) => (
  <ActionForm.Root action={createGenreAction} className="grid gap-4">
    <input name="tenant_id" type="hidden" value={tenantId} />
    <ActionForm.Fieldset>
      <GenreNameFields
        namePlaceholder={namePlaceholder}
        tenantLocales={tenantLocales}
      />
    </ActionForm.Fieldset>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit>
          <Message message="admin.genres.create_action" />
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
