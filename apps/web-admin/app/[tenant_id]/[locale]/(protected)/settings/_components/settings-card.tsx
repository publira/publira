"use client";

import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import type { FieldsetProps } from "@publira/ui-components/fieldset";
import { FormMessage } from "@publira/ui-components/form-message";
import { cn } from "@publira/utils";
import { createContext, use, useMemo } from "react";
import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";

interface SettingsCardContextValue {
  canEdit: boolean;
  closed: boolean;
  loadErrorMessage: string | undefined;
}

const SettingsCardContext = createContext<SettingsCardContextValue | null>(
  null
);

const useSettingsCard = () => {
  const context = use(SettingsCardContext);

  if (!context) {
    throw new Error("Rendered outside a SettingsCard.");
  }

  return context;
};

/**
 * One card of the settings screens: a heading over the form that saves the
 * setting, open only to a tenant administrator.
 *
 * A failed read closes the card, because its fields then hold none of the
 * stored values and a save would write that over them. The message that closes
 * it is the one {@link SettingsCardNotices} shows, so no card is closed without
 * saying why.
 *
 * ```tsx
 * <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
 *   <SettingsCard.Header>
 *     <SettingsCard.Title>Time zone</SettingsCard.Title>
 *     <SettingsCard.Description>…</SettingsCard.Description>
 *   </SettingsCard.Header>
 *   <SettingsCard.Form action={updateTimezoneAction}>
 *     <SettingsCard.Fieldset>
 *       <StoredFields stored={timezone}>…</StoredFields>
 *     </SettingsCard.Fieldset>
 *     <SettingsCard.Notices>Reload the page.</SettingsCard.Notices>
 *     <SettingsCard.Actions>
 *       <SettingsCard.Submit>
 *         <SettingsCard.SubmitLabel>Save</SettingsCard.SubmitLabel>
 *       </SettingsCard.Submit>
 *     </SettingsCard.Actions>
 *   </SettingsCard.Form>
 * </SettingsCard.Root>
 * ```
 */
const SettingsCard = ({
  canEdit,
  children,
  disabled = false,
  loadErrorMessage,
}: {
  canEdit: boolean;
  children: ReactNode;
  /** Closes the card for a reason of its own, which the card says itself. */
  disabled?: boolean;
  /** What the failed read of the stored setting says, absent when it was read. */
  loadErrorMessage?: string;
}) => {
  const closed = !canEdit || loadErrorMessage !== undefined || disabled;

  const context = useMemo(
    () => ({ canEdit, closed, loadErrorMessage }),
    [canEdit, closed, loadErrorMessage]
  );

  return (
    <SettingsCardContext value={context}>
      <ConsoleSection.Root>{children}</ConsoleSection.Root>
    </SettingsCardContext>
  );
};

const SettingsCardHeader = ({ children }: { children: ReactNode }) => (
  <ConsoleSection.Header>
    <ConsoleSection.Heading>{children}</ConsoleSection.Heading>
  </ConsoleSection.Header>
);

const SettingsCardForm = <State extends ActionForm.Result>({
  action,
  children,
  className,
  id,
}: Pick<ActionForm.RootProps<State>, "action" | "className" | "id"> & {
  children: ReactNode;
}) => (
  <ActionForm.Root
    action={action}
    className={cn("grid gap-4 sm:max-w-lg", className)}
    id={id}
  >
    {children}
  </ActionForm.Root>
);

/**
 * Controls that are closed while the card is, and while it is being saved: its
 * fields, or a button beside {@link SettingsCardSubmit} that opens a
 * confirmation.
 */
const SettingsCardFieldset = ({
  className,
  ...props
}: Omit<FieldsetProps, "className" | "disabled"> & { className?: string }) => {
  const { closed } = useSettingsCard();

  return (
    <ActionForm.Fieldset
      {...props}
      className={cn("grid gap-4", className)}
      disabled={closed}
    />
  );
};

/**
 * Why the card is closed: to anyone but a tenant administrator, that only one
 * can change it, and after a failed read, what the read said, followed by
 * `children`, which say what to do about this setting.
 */
const SettingsCardNotices = ({ children }: { children?: ReactNode }) => {
  const { canEdit, loadErrorMessage } = useSettingsCard();

  return (
    <>
      {canEdit ? null : (
        <FormMessage variant="destructive">
          <ClientMessage message="admin.settings.admin_only" />
        </FormMessage>
      )}

      {loadErrorMessage === undefined ? null : (
        <FormMessage variant="destructive">
          <span className="block">{loadErrorMessage}</span>
          {children ? <span className="block">{children}</span> : null}
        </FormMessage>
      )}
    </>
  );
};

const SettingsCardActions = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <div className={cn("mt-2 flex justify-end gap-2", className)}>{children}</div>
);

const SettingsCardSubmit = ({ children }: { children: ReactNode }) => (
  <ActionForm.Submit disabled={useSettingsCard().closed}>
    {children}
  </ActionForm.Submit>
);

/** The label of a button that saves the card, which says so while it does. */
const SettingsCardSubmitLabel = ({ children }: { children: ReactNode }) => (
  <>
    <ActionForm.Idle>{children}</ActionForm.Idle>
    <ActionForm.Pending>
      <ClientMessage message="admin.settings.saving" />
    </ActionForm.Pending>
  </>
);

export { Description, Title } from "@publira/layouts/admin/console-section";

export {
  SettingsCard as Root,
  SettingsCardActions as Actions,
  SettingsCardFieldset as Fieldset,
  SettingsCardForm as Form,
  SettingsCardHeader as Header,
  SettingsCardNotices as Notices,
  SettingsCardSubmit as Submit,
  SettingsCardSubmitLabel as SubmitLabel,
};
