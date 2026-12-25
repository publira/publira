"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import { Input } from "@publira/ui-components/input";
import type { SecretFormMode } from "@publira/utils/secret-update";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { PlatformEmailSettingsFormState } from "../_lib/actions";

type SavedSettingsState = NonNullable<PlatformEmailSettingsFormState>;

interface SmtpPasswordContextValue {
  hasStoredPassword: boolean;
  mode: SecretFormMode;
  setMode: (mode: SecretFormMode) => void;
}

const SmtpPasswordContext = createContext<SmtpPasswordContextValue | null>(
  null
);

const useSmtpPassword = () => {
  const context = use(SmtpPasswordContext);

  if (!context) {
    throw new Error("SmtpPassword slots must be rendered inside SmtpPassword.");
  }

  return context;
};

const initialMode = (hasStoredPassword: boolean): SecretFormMode =>
  hasStoredPassword ? "keep" : "replace";

/**
 * The SMTP password, which never reaches the browser once stored: it is shown
 * masked until the operator asks to change or remove it, and a save that
 * stores one puts it back behind that mask. The mode travels with the form as
 * `password_mode`, as every stored secret's does, so a box opened and left
 * empty keeps the stored password and only "clear" removes it.
 *
 * ```tsx
 * <SmtpPassword.Root hasStoredPassword={…}>
 *   <SmtpPassword.While mode="keep">
 *     <SmtpPassword.Masked />
 *     <SmtpPassword.ModeButton mode="replace">{change}</SmtpPassword.ModeButton>
 *     <SmtpPassword.ModeButton mode="clear">{remove}</SmtpPassword.ModeButton>
 *   </SmtpPassword.While>
 *   <SmtpPassword.While mode="replace">
 *     <SmtpPassword.Input />
 *     <SmtpPassword.Stored>
 *       <SmtpPassword.ModeButton mode="keep">{undo}</SmtpPassword.ModeButton>
 *     </SmtpPassword.Stored>
 *   </SmtpPassword.While>
 *   <SmtpPassword.While mode="clear">
 *     {removed}
 *     <SmtpPassword.ModeButton mode="keep">{keep}</SmtpPassword.ModeButton>
 *   </SmtpPassword.While>
 * </SmtpPassword.Root>
 * ```
 */
const SmtpPassword = ({
  children,
  hasStoredPassword: initialHasStoredPassword,
}: {
  children: ReactNode;
  hasStoredPassword: boolean;
}) => {
  const state = ActionForm.useState<SavedSettingsState>();

  const hasStoredPassword = state?.ok
    ? state.settings.hasPassword
    : initialHasStoredPassword;

  const [mode, setMode] = useState(() => initialMode(initialHasStoredPassword));

  const context = useMemo(
    () => ({ hasStoredPassword, mode, setMode }),
    [hasStoredPassword, mode]
  );

  ActionForm.useSettled<SavedSettingsState>((settled) => {
    if (settled?.ok) {
      setMode(initialMode(settled.settings.hasPassword));
    }
  });

  return (
    <SmtpPasswordContext value={context}>
      {children}
      <input name="password_mode" type="hidden" value={mode} />
    </SmtpPasswordContext>
  );
};

/** Renders its children while the password is in `mode`. */
const SmtpPasswordWhile = ({
  children,
  mode,
}: {
  children: ReactNode;
  mode: SecretFormMode;
}) => (useSmtpPassword().mode === mode ? children : null);

/** Renders its children only while a password is stored. */
const SmtpPasswordStored = ({ children }: { children: ReactNode }) =>
  useSmtpPassword().hasStoredPassword ? children : null;

/** Switches the password to `mode`; `children` is the control's wording. */
const SmtpPasswordModeButton = ({
  children,
  mode,
}: {
  children: ReactNode;
  mode: SecretFormMode;
}) => {
  const { setMode } = useSmtpPassword();

  return (
    <Button
      onClick={() => {
        setMode(mode);
      }}
      type="button"
      variant="outline"
    >
      {children}
    </Button>
  );
};

/** The stored password, masked: all it is ever shown as. */
const SmtpPasswordMasked = () => (
  <Input defaultValue="****" disabled readOnly type="password" />
);

/** The box for a new password, posted as `password`. */
const SmtpPasswordInput = () => (
  <Input autoComplete="new-password" name="password" type="password" />
);

export {
  SmtpPassword as Root,
  SmtpPasswordInput as Input,
  SmtpPasswordMasked as Masked,
  SmtpPasswordModeButton as ModeButton,
  SmtpPasswordStored as Stored,
  SmtpPasswordWhile as While,
};
