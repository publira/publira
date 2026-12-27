import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { setReaderBirthDateAction } from "../_lib/actions";

interface ChangeBirthDateButtonProps {
  /** The stored date as `YYYY-MM-DD`, or empty. */
  birthDate: string;
  /** The name the dialog calls the reader by. */
  name: string;
  publicId: string;
  readerId: string;
  tenantId: string;
}

/**
 * Sets or clears the reader's birth date from a dialog that says what the
 * change does to their access before staff confirm it.
 */
export const ChangeBirthDateButton = ({
  birthDate,
  name,
  publicId,
  readerId,
  tenantId,
}: ChangeBirthDateButtonProps) => {
  const formId = `birth-date-reader-${publicId}`;

  return (
    <ConfirmButton.Root
      action={setReaderBirthDateAction}
      className="justify-items-start"
      id={formId}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="public_id" type="hidden" value={publicId} />
      <input name="reader_id" type="hidden" value={readerId} />
      <Suspense fallback={<SkeletonButton className="w-22" size="sm" />}>
        <ConfirmButton.Trigger size="sm" variant="outline">
          <ActionForm.Idle>
            <Message message="admin.readers.birth_date_change" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.readers.birth_date_saving" />
          </ActionForm.Pending>
        </ConfirmButton.Trigger>
      </Suspense>
      <ConfirmButton.Content>
        <ConfirmButton.Header>
          <ConfirmButton.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message
                message="admin.readers.birth_date_confirm_title"
                values={{ name }}
              />
            </Suspense>
          </ConfirmButton.Title>
          <ConfirmButton.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="admin.readers.birth_date_confirm_description" />
            </Suspense>
          </ConfirmButton.Description>
        </ConfirmButton.Header>
        <Field.Root className="mt-4">
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.readers.birth_date" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            {/* The popup is portaled out of the form, so the input joins it by id. */}
            <Input
              defaultValue={birthDate}
              form={formId}
              name="birth_date"
              type="date"
            />
          </Field.Content>
        </Field.Root>
        <ConfirmButton.Footer>
          <Suspense fallback={<SkeletonButton className="w-20" />}>
            <ConfirmButton.Action variant="default">
              <Message message="admin.readers.birth_date_confirm_action" />
            </ConfirmButton.Action>
          </Suspense>
        </ConfirmButton.Footer>
      </ConfirmButton.Content>
    </ConfirmButton.Root>
  );
};
