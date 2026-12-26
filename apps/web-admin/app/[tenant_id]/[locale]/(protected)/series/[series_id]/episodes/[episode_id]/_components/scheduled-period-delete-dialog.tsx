"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { createContext, use } from "react";
import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";
import { SettledToast } from "#components/settled-toast";

/** The id of the form the dialog confirms, which its popup is portaled out of. */
const FormIdContext = createContext<string | null>(null);

interface ScheduledPeriodDeleteDialogProps {
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  children: ReactNode;
  /** The form field the Action reads the period's ID from. */
  fieldName: string;
  periodId: string;
  tenantId: string;
}

/**
 * Deletes one scheduled period of an episode once staff confirm it. The row
 * leaves the list with the trigger in it, so success is a toast.
 *
 * The caller words the trigger, the question, and the confirming button after
 * the kind of period it lists: a free reading period, or a campaign.
 */
const ScheduledPeriodDeleteDialog = ({
  action,
  children,
  fieldName,
  periodId,
  tenantId,
}: ScheduledPeriodDeleteDialogProps) => {
  const formId = `delete-period-${periodId}`;

  return (
    <ActionForm.Root
      action={action}
      className="grid gap-1"
      id={formId}
      showSuccess={false}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name={fieldName} type="hidden" value={periodId} />
      <SettledToast />
      <ActionForm.Fieldset className="grid">
        <FormIdContext value={formId}>
          <ConfirmDialog.Root>{children}</ConfirmDialog.Root>
        </FormIdContext>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};

const ScheduledPeriodDeleteDialogTrigger = ({
  children,
}: {
  children: ReactNode;
}) => (
  <ConfirmDialog.Trigger
    render={<Button size="sm" type="button" variant="outline" />}
  >
    {children}
  </ConfirmDialog.Trigger>
);

/** The way out of the dialog, beside the confirming button the caller writes. */
const ScheduledPeriodDeleteDialogFooter = ({
  children,
}: {
  children: ReactNode;
}) => (
  <ConfirmDialog.Footer>
    <ConfirmDialog.Cancel>
      <ClientMessage message="admin.common.cancel" />
    </ConfirmDialog.Cancel>
    {children}
  </ConfirmDialog.Footer>
);

const ScheduledPeriodDeleteDialogAction = ({
  children,
}: {
  children: ReactNode;
}) => {
  const formId = use(FormIdContext);

  if (!formId) {
    throw new Error(
      "ScheduledPeriodDeleteDialogAction must be rendered inside a ScheduledPeriodDeleteDialog."
    );
  }

  return <ConfirmDialog.Action form={formId}>{children}</ConfirmDialog.Action>;
};

export {
  Content,
  Description,
  Header,
  Title,
} from "@publira/ui-components/confirm-dialog";

export {
  ScheduledPeriodDeleteDialog as Root,
  ScheduledPeriodDeleteDialogAction as Action,
  ScheduledPeriodDeleteDialogFooter as Footer,
  ScheduledPeriodDeleteDialogTrigger as Trigger,
};
