"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import * as Field from "@publira/ui-components/field";
import { FormMessageRegion } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import * as PasswordInput from "@publira/ui-components/password-input";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";
import { usePasskeyConfirmation } from "#components/passkey-ceremony";
import type { PasskeyFailure } from "#components/passkey-ceremony";
import type { ReauthenticationRequiredState } from "#lib/reauthentication";
import {
  beginReauthenticationPasskeyAction,
  reauthenticateAction,
  startReauthenticationAction,
} from "#lib/reauthentication-actions";
import {
  REAUTHENTICATION_CHANNEL,
  reauthenticationReportSchema,
} from "#lib/reauthentication-channel";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

type ReauthenticationAsked = ReauthenticationRequiredState["reauthentication"];

/**
 * Asks the operator to re-authenticate, then calls `resubmit`, which sends the
 * refused submission again.
 */
type Ask = (resubmit: () => void, request: ReauthenticationAsked) => void;

const ReauthenticationContext = createContext<Ask | null>(null);

const isReauthenticationRequired = (
  state: ActionForm.Result | null
): state is ReauthenticationRequiredState =>
  state !== null && !state.ok && "reauthentication" in state;

/** Closes the dialog and sends the refused form again once the proof is in. */
const ReauthenticationConfirmed = ({
  onConfirmed,
}: {
  onConfirmed: () => void;
}) => {
  ActionForm.useSettled((state) => {
    if (state?.ok) {
      onConfirmed();
    }
  });

  return null;
};

/** Why the dialog is still open after a sign-in to a provider. */
type ProviderProblem = "blocked" | "failed" | "unavailable" | "unconfirmed";

const ProviderProblemMessage = ({
  problem,
  provider,
}: {
  problem: ProviderProblem;
  provider: ConsoleSignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  switch (problem) {
    case "blocked": {
      return (
        <ClientMessage message="admin.reauthentication.provider.blocked" />
      );
    }

    case "unavailable": {
      return (
        <ClientMessage
          message="admin.auth.providers.unavailable"
          values={values}
        />
      );
    }

    case "unconfirmed": {
      return (
        <ClientMessage
          message="admin.reauthentication.provider.unconfirmed"
          values={values}
        />
      );
    }

    default: {
      return <ClientMessage message="admin.reauthentication.errors.failed" />;
    }
  }
};

/**
 * Confirming with a sign-in to a linked provider. It happens in a window of
 * its own, so the refused form behind the dialog keeps what was typed into it,
 * and the window reports back over `REAUTHENTICATION_CHANNEL`.
 */
const ReauthenticationProviders = ({
  onConfirmed,
  providers,
  tenantId,
}: {
  onConfirmed: () => void;
  providers: readonly ConsoleSignInProvider[];
  tenantId: string;
}) => {
  const [waitingFor, setWaitingFor] = useState<ConsoleSignInProvider | null>(
    null
  );

  const [failure, setFailure] = useState<{
    problem: ProviderProblem;
    provider: ConsoleSignInProvider;
  } | null>(null);

  const attemptRef = useRef<{
    id: string;
    provider: ConsoleSignInProvider;
  } | null>(null);

  const handleReport = useEffectEvent((event: MessageEvent<unknown>) => {
    const report = reauthenticationReportSchema.safeParse(event.data);
    const attempt = attemptRef.current;

    if (!(report.success && attempt?.id === report.data.attempt)) {
      return;
    }

    const { outcome } = report.data;
    attemptRef.current = null;
    setWaitingFor(null);

    if (outcome === "confirmed") {
      onConfirmed();
    } else if (outcome !== "cancelled") {
      setFailure({ problem: outcome, provider: attempt.provider });
    }
  });

  useEffect(() => {
    const channel = new BroadcastChannel(REAUTHENTICATION_CHANNEL);
    channel.addEventListener("message", handleReport);

    return () => {
      channel.close();
    };
  }, []);

  const handleContinue = async (provider: ConsoleSignInProvider) => {
    setFailure(null);

    // Opened before anything is awaited: a browser lets a page open a window
    // only while it is handling the click.
    const popup = window.open("", "_blank", "popup,width=520,height=680");

    if (!popup) {
      setFailure({ problem: "blocked", provider });

      return;
    }

    setWaitingFor(provider);

    try {
      const started = await startReauthenticationAction(tenantId, provider);

      if (started) {
        attemptRef.current = { id: started.attempt, provider };
        popup.location.replace(started.url);

        return;
      }

      setFailure({ problem: "unavailable", provider });
    } catch {
      setFailure({ problem: "failed", provider });
    }

    popup.close();
    setWaitingFor(null);
  };

  if (providers.length === 0) {
    return null;
  }

  // One node or null, which is what leaves the region below without its box.
  let message: ReactNode = null;

  if (failure) {
    message = <ProviderProblemMessage {...failure} />;
  } else if (waitingFor) {
    message = (
      <ClientMessage
        message="admin.reauthentication.provider.waiting"
        values={{ provider: SIGN_IN_PROVIDER_NAMES[waitingFor] }}
      />
    );
  }

  return (
    <div className="grid gap-2">
      {providers.map((provider) => (
        <Button
          key={provider}
          onClick={() => {
            void handleContinue(provider);
          }}
          type="button"
          variant="outline"
        >
          <ClientMessage
            message="admin.auth.providers.continue"
            values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
          />
        </Button>
      ))}
      <FormMessageRegion variant={failure ? "destructive" : "info"}>
        {message}
      </FormMessageRegion>
    </div>
  );
};

const ReauthenticationForm = ({
  onConfirmed,
  request,
}: {
  onConfirmed: () => void;
  request: ReauthenticationAsked;
}) => {
  const confirmed = usePasskeyConfirmation<ActionForm.State>(
    beginReauthenticationPasskeyAction,
    reauthenticateAction
  );

  return (
    <ActionForm.Root<ActionForm.Result | PasskeyFailure>
      action={confirmed}
      className="mt-4 grid gap-4"
      showSuccess={false}
    >
      <ReauthenticationConfirmed onConfirmed={onConfirmed} />
      <input name="tenant_id" type="hidden" value={request.tenantId} />
      {request.password ||
      request.authenticator ||
      request.passkey ||
      request.providers.length > 0 ? null : (
        <p className="text-sm text-muted-foreground">
          <ClientMessage message="admin.reauthentication.no_proof" />
        </p>
      )}
      <ActionForm.Fieldset className="grid gap-4">
        {request.password ? (
          <Field.Root>
            <Field.Label>
              <ClientMessage message="admin.reauthentication.password_label" />
            </Field.Label>
            <Field.Content>
              <PasswordInput.Root>
                <PasswordInput.Control
                  autoComplete="current-password"
                  name="password"
                />
                <PasswordInput.Toggle>
                  <ClientMessage message="admin.common.show_password" />
                </PasswordInput.Toggle>
              </PasswordInput.Root>
              <ActionForm.FieldError name="password" />
            </Field.Content>
          </Field.Root>
        ) : null}
        {request.authenticator ? (
          <Field.Root>
            <Field.Label>
              {request.password ? (
                <ClientMessage message="admin.reauthentication.code_label" />
              ) : (
                <ClientMessage message="admin.reauthentication.code_only_label" />
              )}
            </Field.Label>
            <Field.Content>
              <Input
                autoComplete="one-time-code"
                // A recovery code carries letters and a separator, so the
                // numeric keypad would get in its way here.
                inputMode="text"
                name="confirmation_code"
                type="text"
              />
              <Field.Description>
                {request.password ? (
                  <ClientMessage message="admin.reauthentication.code_description" />
                ) : (
                  <ClientMessage message="admin.reauthentication.code_only_description" />
                )}
              </Field.Description>
            </Field.Content>
          </Field.Root>
        ) : null}
      </ActionForm.Fieldset>
      <ReauthenticationProviders
        onConfirmed={onConfirmed}
        providers={request.providers}
        tenantId={request.tenantId}
      />
      <Dialog.Footer>
        <Dialog.Close render={<Button type="button" variant="outline" />}>
          <ClientMessage message="admin.common.cancel" />
        </Dialog.Close>
        {request.passkey ? (
          // `usePasskeyConfirmation` has a passkey make the proof when the
          // form carries this pair and no code.
          <ActionForm.Submit
            name="confirmation_passkey"
            value="true"
            variant="outline"
          >
            <ClientMessage message="admin.reauthentication.use_passkey" />
          </ActionForm.Submit>
        ) : null}
        {request.password || request.authenticator ? (
          <ActionForm.Submit>
            <ActionForm.Idle>
              <ClientMessage message="admin.reauthentication.submit" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <ClientMessage message="admin.reauthentication.submitting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        ) : null}
      </Dialog.Footer>
    </ActionForm.Root>
  );
};

/**
 * Where a refusal for want of a re-authentication is answered: a dialog that
 * asks the operator for their password, a code, a passkey, or a sign-in to a
 * linked provider, and then sends the refused submission again, as it was
 * sent, with the step-up token the proof earned. It is the submission rather
 * than the form as it now stands: a field a dialog held, such as a refund's
 * reason, is gone once that dialog has closed.
 *
 * The signed-in layout places it once, around every screen, and each form
 * whose Action calls `withReauthentication` holds a
 * `Reauthentication.Request`. The dialog is rendered here rather than inside
 * the form, so its own form is not nested in the refused one, in the DOM or
 * in the React tree a submit event bubbles through.
 */
export const ReauthenticationRoot = ({ children }: { children: ReactNode }) => {
  const [pending, setPending] = useState<{
    request: ReauthenticationAsked;
    resubmit: () => void;
  } | null>(null);

  // Every request opens on an empty form, not on what was typed last time.
  const [attempt, setAttempt] = useState(0);

  const ask = useCallback<Ask>((resubmit, request) => {
    setPending({ request, resubmit });
    setAttempt((current) => current + 1);
  }, []);

  return (
    <ReauthenticationContext value={ask}>
      {children}
      <Dialog.Root
        onOpenChange={(open) => {
          if (!open) {
            setPending(null);
          }
        }}
        open={pending !== null}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="z-50" />
          <Dialog.Viewport>
            <Dialog.Popup className="z-60 w-[min(92vw,28rem)]">
              <Dialog.Header>
                <Dialog.Title className="text-lg font-semibold">
                  <ClientMessage message="admin.reauthentication.title" />
                </Dialog.Title>
                <Dialog.Description className="text-sm text-muted-foreground">
                  <ClientMessage message="admin.reauthentication.description" />
                </Dialog.Description>
              </Dialog.Header>
              {pending ? (
                <ReauthenticationForm
                  key={attempt}
                  onConfirmed={() => {
                    setPending(null);
                    pending.resubmit();
                  }}
                  request={pending.request}
                />
              ) : null}
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </ReauthenticationContext>
  );
};

/**
 * Placed in a form whose Action calls `withReauthentication`: when the Action
 * answers that the API asked for a re-authentication, it hands the surrounding
 * `Reauthentication.Root` the way to send that submission again.
 */
export const ReauthenticationRequest = () => {
  const ask = use(ReauthenticationContext);
  const resubmit = ActionForm.useResubmit();

  // Outside a Root, as a form rendered on its own is, the refusal is left to
  // the form's own message: there is no dialog to ask in.
  ActionForm.useSettled((state) => {
    if (ask && isReauthenticationRequired(state)) {
      ask(resubmit, state.reauthentication);
    }
  });

  return null;
};

export { ReauthenticationRequest as Request, ReauthenticationRoot as Root };
