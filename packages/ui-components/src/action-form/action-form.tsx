"use client";

import { Field as BaseField } from "@base-ui/react/field";
import type { JSX, ReactNode, SubmitEvent } from "react";
import {
  createContext,
  startTransition,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { requestFormReset, useFormStatus } from "react-dom";

import { Button } from "../button/button";
import type { ButtonProps } from "../button/button";
import { useFieldErrorRegistration } from "../field/field";
import { Fieldset } from "../fieldset/fieldset";
import type { FieldsetProps } from "../fieldset/fieldset";
import { FormMessage, FormMessageRegion } from "../form-message";

/**
 * The state a Server Action returns.
 *
 * - `null` — the initial state, before the form is submitted
 * - `{ ok: true, message }` — success
 * - `{ ok: false, message }` — failure
 *
 * `FieldErrors` names the fields a refusal may speak about.
 */
export type FormActionState<
  FieldErrors extends ActionFormFieldErrors = ActionFormFieldErrors,
> = ActionFormResult<FieldErrors> | null;

/**
 * What every state an `ActionForm` Action returns carries once it has run. A
 * form that needs more back, such as the settings a save confirmed, widens it.
 */
export interface ActionFormResult<
  FieldErrors extends ActionFormFieldErrors = ActionFormFieldErrors,
> {
  ok: boolean;
  message: string;
  /**
   * What the Action says about individual fields, keyed by the name an
   * `ActionFormFieldError` gives. Read only from a refused submission.
   */
  fieldErrors?: FieldErrors;
}

export type ActionFormFieldErrors = Partial<Record<string, string>>;

export interface ActionFormRenderProps<
  State extends ActionFormResult = ActionFormResult,
> {
  isPending: boolean;
  state: State | null;
}

/** An Action a submit control sends the form's fields to in place of the form's own. */
export type ActionFormControlAction = (formData: FormData) => void;

/** The name and value a control submits, as a submit button's pair is. */
interface ActionFormSubmitterEntry {
  name: string;
  value: string;
}

/** A control's own Action, and the pair that control adds to the fields. */
interface ActionFormControlSubmission {
  action: ActionFormControlAction;
  entry: ActionFormSubmitterEntry | null;
}

interface ActionFormContextValue {
  /** Where the submission in flight went: a control's own Action, or `null` for the form's. */
  submittedTo: ActionFormControlAction | null;
  submitTo: (submission: ActionFormControlSubmission) => void;
}

const ActionFormContext = createContext<ActionFormContextValue | null>(null);

/** Called with what the form's own Action returned, once it has returned. */
export type ActionFormSettledListener<
  State extends ActionFormResult = ActionFormResult,
> = (state: State | null) => void;

interface ActionFormStateContextValue {
  resubmit: () => void;
  state: ActionFormResult | null;
  subscribe: (listener: ActionFormSettledListener) => () => void;
}

const ActionFormStateContext =
  createContext<ActionFormStateContextValue | null>(null);

const useActionFormStateContext = (caller: string) => {
  const context = useContext(ActionFormStateContext);

  if (!context) {
    throw new Error(`${caller} must be rendered inside an ActionForm.`);
  }

  return context;
};

/**
 * The state the surrounding `ActionForm`'s Action last returned, `null` before
 * the first submission. `State` is taken on the caller's word.
 */
export const useActionFormState = <
  State extends ActionFormResult = ActionFormResult,
>() =>
  // SAFETY: the context holds what the form's own Action returned, and the
  // caller names that Action's state type, which the context cannot carry.
  useActionFormStateContext("useActionFormState").state as State | null;

/**
 * Calls `onSettled` with what the surrounding `ActionForm`'s own Action returned,
 * from inside the submission, so a follow-up such as a toast is not an Effect
 * watching the state. A control's own `formAction` does not call it.
 */
export const useActionFormSettled = <
  State extends ActionFormResult = ActionFormResult,
>(
  onSettled: ActionFormSettledListener<State>
): void => {
  const { subscribe } = useActionFormStateContext("useActionFormSettled");
  const handleSettled = useEffectEvent(onSettled);

  useEffect(
    () =>
      subscribe((state) => {
        // SAFETY: the listener is called with what the form's own Action
        // returned, whose state type the caller names as `State`.
        handleSettled(state as State | null);
      }),
    [subscribe]
  );
};

/**
 * Answers a function that sends what was last submitted to the surrounding
 * `ActionForm`'s own Action again, as it was submitted: the submitter's pair
 * and the fields a portal rendered outside the form, which may have unmounted
 * since, included. It does nothing before the first submission.
 *
 * For a submission an Action refused for something the operator settles
 * elsewhere, such as confirming it's them, and that goes ahead unchanged once
 * they have; the fields on screen may no longer hold what was sent.
 */
export const useActionFormResubmit = (): (() => void) =>
  useActionFormStateContext("useActionFormResubmit").resubmit;

export interface ActionFormFieldErrorProps {
  className?: string;
  /** The key of `fieldErrors` this message belongs to. */
  name: string;
}

/**
 * What a refused submission says about one field, placed next to that field.
 * Renders nothing until the Action returns `{ ok: false, fieldErrors }` with an
 * entry under `name`. Inside a `Field`, the message is the field's error: its
 * control is marked invalid and described by the message while it is shown.
 */
export const ActionFormFieldError = ({
  className,
  name,
}: ActionFormFieldErrorProps): JSX.Element | null => {
  const state = useActionFormState();
  const registerError = useFieldErrorRegistration();
  const error = state && !state.ok ? state.fieldErrors?.[name] : undefined;

  // Registered from the ref, so the field is invalid exactly while the
  // message is in the document.
  const errorRef = useCallback(() => registerError?.(), [registerError]);

  if (!error) {
    return null;
  }

  if (!registerError) {
    return (
      <FormMessage className={className} variant="destructive">
        {error}
      </FormMessage>
    );
  }

  return (
    <BaseField.Error
      match
      ref={errorRef}
      render={<FormMessage className={className} variant="destructive" />}
    >
      {error}
    </BaseField.Error>
  );
};

/** The Action of the control a slot sits in, `null` for the form's own. */
const ActionFormControlContext = createContext<ActionFormControlAction | null>(
  null
);

/**
 * Whether the submission in flight is the one `control` started, `null` naming
 * the form's own. A plain `<form>` reports the Action it is running; outside a
 * control with a `formAction` of its own, any submission of that form counts.
 */
const useSubmissionPending = (control: ActionFormControlAction | null) => {
  const { action, pending } = useFormStatus();
  const form = useContext(ActionFormContext);

  if (!pending) {
    return false;
  }

  if (form) {
    return form.submittedTo === control;
  }

  return control === null || action === control;
};

/** Whether the submission in flight is the one the surrounding control started. */
const useOwnSubmissionPending = () =>
  useSubmissionPending(useContext(ActionFormControlContext));

export interface ActionFormSubmitProps {
  /** Names the item the control acts on where a list holds several of them. */
  "aria-label"?: string;
  /** The state of a toggle, such as following, the submission would change. */
  "aria-pressed"?: boolean;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  /**
   * The id of the form this control submits when a portal, such as a
   * dialog's, puts it outside that form's DOM. It must still sit inside the
   * form in the React tree: that is where `useFormStatus` reports the form's
   * submission, so it is what disables the control and swaps its wording.
   */
  form?: string;
  /**
   * The caller's own Action for this control to send the form's fields to in
   * place of the form's, such as a connection test beside a save. Inside an
   * `ActionForm` the form keeps what it holds afterwards, and the control is
   * not the form's default button, so Enter in a field still submits to the
   * form's own Action. In a plain `<form>` it is the button's `formAction`.
   */
  formAction?: ActionFormControlAction;
  /** Submitted with `value` when this control submits the form, as a submit button's name is. */
  name?: string;
  size?: ButtonProps["size"];
  value?: string;
  variant?: ButtonProps["variant"];
}

/**
 * Submit control for the form's content.
 *
 * Keeping the label in `children` lets a server-rendered `<Message />` sit at
 * the point where it is displayed, while `useFormStatus` still disables the
 * control during its Server Action, and marks it busy while the submission it
 * started is in flight. Wording that changes meanwhile goes in
 * `ActionFormIdle` / `ActionFormPending`.
 */
export const ActionFormSubmit = ({
  "aria-label": ariaLabel,
  "aria-pressed": ariaPressed,
  children,
  className,
  disabled,
  form: formId,
  formAction,
  name,
  size,
  value,
  variant,
}: ActionFormSubmitProps): JSX.Element => {
  const { pending } = useFormStatus();
  const form = useContext(ActionFormContext);
  const control = formAction ?? null;
  const busy = useSubmissionPending(control);
  const submitsThroughActionForm = form !== null && formAction !== undefined;

  return (
    <ActionFormControlContext value={control}>
      <Button
        aria-busy={busy || undefined}
        aria-label={ariaLabel}
        aria-pressed={ariaPressed}
        className={className}
        disabled={disabled || pending}
        form={formId}
        formAction={submitsThroughActionForm ? undefined : formAction}
        name={name}
        onClick={
          submitsThroughActionForm
            ? () => {
                form.submitTo({
                  action: formAction,
                  entry: name ? { name, value: value ?? "" } : null,
                });
              }
            : undefined
        }
        size={size}
        type={submitsThroughActionForm ? "button" : "submit"}
        value={value}
        variant={variant}
      >
        {children}
      </Button>
    </ActionFormControlContext>
  );
};

/**
 * The fields the form submits, closed while its Action is in flight: the
 * Action carries what they held when the form was submitted, so an edit made
 * meanwhile would sit under the result unsaved.
 */
export const ActionFormFieldset = ({
  disabled,
  ...props
}: FieldsetProps): JSX.Element => {
  const { pending } = useFormStatus();

  return <Fieldset {...props} disabled={disabled || pending} />;
};

/**
 * Renders its children except while the surrounding control's submission is in
 * flight. Outside an `ActionFormSubmit` given a `formAction`, that is the
 * submission to the form's own Action.
 */
export const ActionFormIdle = ({
  children,
}: {
  children: ReactNode;
}): ReactNode => (useOwnSubmissionPending() ? null : children);

/** Renders its children only while the surrounding control's submission is in flight. */
export const ActionFormPending = ({
  children,
}: {
  children: ReactNode;
}): ReactNode => (useOwnSubmissionPending() ? children : null);

type ActionFormRenderFunction<State extends ActionFormResult> = (
  props: ActionFormRenderProps<State>
) => ReactNode;

const isRenderFunction = <State extends ActionFormResult>(
  children: ReactNode | ActionFormRenderFunction<State>
): children is ActionFormRenderFunction<State> =>
  typeof children === "function";

/**
 * A copy of `formData`, so what an Action or a wrapper around it does to the
 * one it was handed leaves the submission `useActionFormResubmit` sends alone.
 */
const copyFormData = (formData: FormData): FormData => {
  const copy = new FormData();

  for (const [name, value] of formData) {
    copy.append(name, value);
  }

  return copy;
};

export interface ActionFormProps<
  State extends ActionFormResult = ActionFormResult,
> {
  action: (
    prevState: State | null,
    formData: FormData
  ) => Promise<State | null>;
  children: ReactNode | ActionFormRenderFunction<State>;
  className?: string;
  /**
   * The `<form>`'s id, for a submit control outside it to name with `form` —
   * the confirm button of a dialog, which portals out of the form.
   */
  id?: string;
  /**
   * Show the message when the Action returns `{ ok: true }`. Defaults to true:
   * a returned success message is meant to be shown. Callers that redirect
   * never produce this state; pass `false` to suppress one.
   */
  showSuccess?: boolean;
}

/**
 * A form component that encapsulates `useActionState`.
 *
 * **Node mode** — pass a ReactNode as `children`. The message the Action
 * returns is rendered for you; the submit control is one of the children, so
 * its wording and its classes sit on the element itself:
 *
 * ```tsx
 * <ActionForm.Root action={myAction}>
 *   <Field.Root>...</Field.Root>
 *   <ActionForm.Submit className="w-full">
 *     <ActionForm.Idle>Save</ActionForm.Idle>
 *     <ActionForm.Pending>Saving...</ActionForm.Pending>
 *   </ActionForm.Submit>
 * </ActionForm.Root>
 * ```
 *
 * **Render-function mode** — place the message yourself, and read the state
 * the Action returned. The message goes in a `FormMessageRegion`, rendered
 * whether or not there is one, so that screen readers announce it:
 *
 * ```tsx
 * <ActionForm.Root action={myAction}>
 *   {({ isPending, state }) => (
 *     <>
 *       <Field.Root>...</Field.Root>
 *       <FormMessageRegion variant={state?.ok ? "success" : "destructive"}>
 *         {state?.message}
 *       </FormMessageRegion>
 *       <Button disabled={isPending} type="submit">Save</Button>
 *     </>
 *   )}
 * </ActionForm.Root>
 * ```
 */
export const ActionForm = <State extends ActionFormResult = ActionFormResult>({
  action,
  children,
  className,
  id,
  showSuccess = true,
}: ActionFormProps<State>): JSX.Element => {
  const formRef = useRef<HTMLFormElement>(null);
  const controlSubmissionRef = useRef<ActionFormControlSubmission | null>(null);
  const listenersRef = useRef(new Set<ActionFormSettledListener>());
  const lastSubmissionRef = useRef<FormData | null>(null);

  const [submittedTo, setSubmittedTo] =
    useState<ActionFormControlAction | null>(null);

  const [state, formAction, isPending] = useActionState(
    async (prevState: State | null, formData: FormData) => {
      const nextState = await action(prevState, formData);

      for (const listener of listenersRef.current) {
        listener(nextState);
      }

      const form = formRef.current;

      if (nextState?.ok && form) {
        startTransition(() => {
          requestFormReset(form);
        });
      }

      return nextState;
    },
    null
  );

  // React resets a form whose `action` is a function as soon as it is
  // submitted, so the Action runs from here and the fields are reset above only
  // when it succeeds; a refused submission keeps what was typed.
  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const controlSubmission = controlSubmissionRef.current;
    controlSubmissionRef.current = null;
    const controlAction = controlSubmission?.action ?? null;

    const formData = new FormData(
      event.currentTarget,
      event.nativeEvent.submitter
    );

    // A control with its own Action is not a submit button, so the browser
    // leaves its pair out and it is added here.
    if (controlSubmission?.entry) {
      formData.append(
        controlSubmission.entry.name,
        controlSubmission.entry.value
      );
    }

    if (!controlAction) {
      lastSubmissionRef.current = copyFormData(formData);
    }

    setSubmittedTo(() => controlAction);
    startTransition(() => {
      if (controlAction) {
        controlAction(formData);
      } else {
        formAction(formData);
      }
    });
  };

  const resubmit = useCallback(() => {
    const lastSubmission = lastSubmissionRef.current;

    if (!lastSubmission) {
      return;
    }

    setSubmittedTo(null);
    startTransition(() => {
      formAction(copyFormData(lastSubmission));
    });
  }, [formAction]);

  // `requestSubmit` dispatches the submit event before it returns, so the
  // Action is read by `handleSubmit` above or, when validation stops the
  // submission, cleared here.
  const submitTo = useCallback(
    (controlSubmission: ActionFormControlSubmission) => {
      controlSubmissionRef.current = controlSubmission;
      formRef.current?.requestSubmit();
      controlSubmissionRef.current = null;
    },
    []
  );

  const context = useMemo(
    () => ({ submitTo, submittedTo }),
    [submitTo, submittedTo]
  );

  const subscribe = useCallback((listener: ActionFormSettledListener) => {
    listenersRef.current.add(listener);

    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const stateContext = useMemo(
    () => ({ resubmit, state, subscribe }),
    [resubmit, state, subscribe]
  );

  return (
    <ActionFormStateContext value={stateContext}>
      <ActionFormContext value={context}>
        <form
          action={formAction}
          className={className}
          id={id}
          onSubmit={handleSubmit}
          ref={formRef}
        >
          {isRenderFunction(children) ? (
            children({ isPending, state })
          ) : (
            <>
              {children}

              <FormMessageRegion
                variant={state?.ok ? "success" : "destructive"}
              >
                {state && (showSuccess || !state.ok) ? state.message : null}
              </FormMessageRegion>
            </>
          )}
        </form>
      </ActionFormContext>
    </ActionFormStateContext>
  );
};
