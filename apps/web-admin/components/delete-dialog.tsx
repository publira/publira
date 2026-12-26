"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import * as Field from "@publira/ui-components/field";
import { FormMessageRegion } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import { cn } from "@publira/utils";
import Link from "next/link";
import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MouseEvent, ReactNode } from "react";

import { ClientMessage } from "#components/client-message";

interface DeleteDialogContextValue {
  /** Whether focus goes back to the trigger once the dialog has closed. */
  finalFocus: () => boolean;
  isConfirmed: (typed: string) => boolean;
  /** Closes the dialog and takes the reader to the element with this id. */
  leaveForSection: (sectionId: string) => void;
  /** Counts the openings, so that each one mounts a form of its own. */
  opening: number;
  setTyped: (typed: string) => void;
  typed: string;
}

const DeleteDialogContext = createContext<DeleteDialogContextValue | null>(
  null
);

const useDeleteDialogContext = (caller: string) => {
  const context = use(DeleteDialogContext);

  if (!context) {
    throw new Error(`${caller} must be rendered inside a DeleteDialog.`);
  }

  return context;
};

/**
 * Deletes a record from a dialog that asks for its name, or for whatever else
 * `isConfirmed` compares. A refusal stays in the dialog, with a link to what
 * still refers to the record; a deletion leaves the screen, which the Action
 * redirects from. Every opening starts over, with an empty field and no
 * refusal left from the last one.
 *
 * ```tsx
 * <DeleteDialog.Root isConfirmed={(typed) => typed === name}>
 *   <DeleteDialog.Trigger>Delete this label</DeleteDialog.Trigger>
 *   <DeleteDialog.Form action={action}>
 *     {({ state }) => (
 *       <>
 *         <input name="label_id" type="hidden" value={labelId} />
 *         <DeleteDialog.Header>
 *           <DeleteDialog.Title>Delete “{name}”?</DeleteDialog.Title>
 *           <DeleteDialog.Description>…</DeleteDialog.Description>
 *         </DeleteDialog.Header>
 *         <DeleteDialog.Confirmation name="name_confirmation">
 *           Enter the label's name to confirm
 *         </DeleteDialog.Confirmation>
 *         <DeleteDialog.Refusal>
 *           {state?.reference ? (
 *             <DeleteDialog.ReferenceLink href="/series">
 *               View its series
 *             </DeleteDialog.ReferenceLink>
 *           ) : null}
 *         </DeleteDialog.Refusal>
 *         <DeleteDialog.Footer>
 *           <DeleteDialog.Submit>Delete label</DeleteDialog.Submit>
 *         </DeleteDialog.Footer>
 *       </>
 *     )}
 *   </DeleteDialog.Form>
 * </DeleteDialog.Root>
 * ```
 */
const DeleteDialog = ({
  children,
  isConfirmed,
}: {
  children: ReactNode;
  /**
   * Whether what was typed names the record. The Action compares it again, so
   * this only saves a request it would refuse.
   */
  isConfirmed: (typed: string) => boolean;
}) => {
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(0);
  const [typed, setTyped] = useState("");
  // Set when the dialog closes for a section of the screen. Focus then stays
  // off the trigger, which would scroll back to it, and the section is
  // scrolled to once the dialog has released the page's scroll.
  const leftFor = useRef<string | null>(null);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);

    if (next) {
      leftFor.current = null;
      setOpening((current) => current + 1);
      setTyped("");
    }
  };

  const handleOpenChangeComplete = (next: boolean) => {
    if (!next && leftFor.current) {
      document
        .querySelector(`#${CSS.escape(leftFor.current)}`)
        ?.scrollIntoView({ block: "start" });
    }
  };

  const finalFocus = useCallback(() => leftFor.current === null, []);

  const leaveForSection = useCallback((sectionId: string) => {
    leftFor.current = sectionId;
    setOpen(false);
  }, []);

  const context = useMemo(
    () => ({
      finalFocus,
      isConfirmed,
      leaveForSection,
      opening,
      setTyped,
      typed,
    }),
    [finalFocus, isConfirmed, leaveForSection, opening, typed]
  );

  return (
    <DeleteDialogContext value={context}>
      <Dialog.Root
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={handleOpenChangeComplete}
        open={open}
      >
        {children}
      </Dialog.Root>
    </DeleteDialogContext>
  );
};

const DeleteDialogTrigger = ({ children }: { children: ReactNode }) => (
  <Dialog.Trigger render={<Button type="button" variant="destructive" />}>
    {children}
  </Dialog.Trigger>
);

/** The popup and the form in it, whose hidden fields the caller writes. */
const DeleteDialogForm = <State extends ActionForm.Result>({
  action,
  children,
}: Pick<ActionForm.RootProps<State>, "action"> & {
  children: (props: ActionForm.RenderProps<State>) => ReactNode;
}) => {
  const { finalFocus, opening } = useDeleteDialogContext("DeleteDialogForm");

  return (
    <Dialog.Portal>
      <Dialog.Backdrop />
      <Dialog.Viewport>
        <Dialog.Popup finalFocus={finalFocus}>
          <ActionForm.Root action={action} className="grid gap-4" key={opening}>
            {children}
          </ActionForm.Root>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  );
};

const DeleteDialogTitle = ({ children }: { children: ReactNode }) => (
  <Dialog.Title className="text-lg font-semibold">{children}</Dialog.Title>
);

const DeleteDialogDescription = ({ children }: { children: ReactNode }) => (
  <Dialog.Description className="grid gap-2 text-sm text-muted-foreground">
    {children}
  </Dialog.Description>
);

/** The field the record's name is typed into. Its label is the child. */
const DeleteDialogConfirmation = ({
  children,
  name,
}: {
  children: ReactNode;
  /** The name the field is submitted under. */
  name: string;
}) => {
  const { setTyped, typed } = useDeleteDialogContext(
    "DeleteDialogConfirmation"
  );

  return (
    <Field.Root>
      <Field.Label required>{children}</Field.Label>
      <Field.Content>
        <Input
          autoComplete="off"
          name={name}
          onValueChange={setTyped}
          required
          spellCheck={false}
          type="text"
          value={typed}
        />
      </Field.Content>
    </Field.Root>
  );
};

/**
 * Why the Action refused the deletion, followed by the link to what refers to
 * the record, for a refusal that has one.
 */
const DeleteDialogRefusal = ({ children }: { children?: ReactNode }) => {
  const state = ActionForm.useState();

  return (
    <FormMessageRegion variant="destructive">
      {state ? (
        <>
          {state.message}
          {children ? <> {children}</> : null}
        </>
      ) : null}
    </FormMessageRegion>
  );
};

const referenceLinkClassName = cn("font-medium underline underline-offset-4");

/** A link to the screen that holds what refers to the record. */
const DeleteDialogReferenceLink = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) => (
  <Link className={referenceLinkClassName} href={href}>
    {children}
  </Link>
);

/**
 * A link to the section of the same screen that holds what refers to the
 * record. It closes the dialog, which covers that section.
 */
const DeleteDialogSectionLink = ({
  children,
  sectionId,
}: {
  children: ReactNode;
  sectionId: string;
}) => {
  const { leaveForSection } = useDeleteDialogContext("DeleteDialogSectionLink");

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    leaveForSection(sectionId);
  };

  return (
    <a
      className={referenceLinkClassName}
      href={`#${sectionId}`}
      onClick={handleClick}
    >
      {children}
    </a>
  );
};

/** The way out of the dialog, beside the submit control the caller writes. */
const DeleteDialogFooter = ({ children }: { children: ReactNode }) => (
  <Dialog.Footer>
    <Dialog.Close render={<Button type="button" variant="outline" />}>
      <ClientMessage message="admin.common.cancel" />
    </Dialog.Close>
    {children}
  </Dialog.Footer>
);

/** The submit control, closed until what was typed names the record. */
const DeleteDialogSubmit = ({ children }: { children: ReactNode }) => {
  const { isConfirmed, typed } = useDeleteDialogContext("DeleteDialogSubmit");

  return (
    <ActionForm.Submit
      disabled={!isConfirmed(typed)}
      variant="destructiveFilled"
    >
      {children}
    </ActionForm.Submit>
  );
};

export { Header } from "@publira/ui-components/dialog";

export {
  DeleteDialog as Root,
  DeleteDialogConfirmation as Confirmation,
  DeleteDialogDescription as Description,
  DeleteDialogFooter as Footer,
  DeleteDialogForm as Form,
  DeleteDialogReferenceLink as ReferenceLink,
  DeleteDialogRefusal as Refusal,
  DeleteDialogSectionLink as SectionLink,
  DeleteDialogSubmit as Submit,
  DeleteDialogTitle as Title,
  DeleteDialogTrigger as Trigger,
};
