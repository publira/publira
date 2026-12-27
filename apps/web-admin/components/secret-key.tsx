"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import { Input } from "@publira/ui-components/input";
import { Textarea } from "@publira/ui-components/textarea";
import type { SecretFormMode } from "@publira/utils/secret-update";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

interface SecretKeyContextValue {
  accept: string;
  fieldError: string;
  hint: string;
  mode: SecretFormMode;
  name: string;
  setMode: (mode: SecretFormMode) => void;
}

const SecretKeyContext = createContext<SecretKeyContextValue | null>(null);

const useSecretKey = () => {
  const context = use(SecretKeyContext);

  if (!context) {
    throw new Error("SecretKey slots must be rendered inside SecretKey.");
  }

  return context;
};

/**
 * A stored key shows as its hint and can be replaced or removed; a key being
 * entered is a file or pasted text. The mode travels with the form so the
 * Action can tell "left as it is" from "removed".
 */
const SecretKey = ({
  accept,
  children,
  configured,
  fieldError,
  hint,
  name,
}: {
  /** The file types {@link SecretKeyFile} offers to choose from. */
  accept: string;
  children: ReactNode;
  configured: boolean;
  /** The key of `fieldErrors` {@link SecretKeyFieldError} reads. */
  fieldError: string;
  hint: string;
  name: string;
}) => {
  const [mode, setMode] = useState<SecretFormMode>(
    configured ? "keep" : "replace"
  );

  const context = useMemo(
    () => ({ accept, fieldError, hint, mode, name, setMode }),
    [accept, fieldError, hint, mode, name]
  );

  return (
    <SecretKeyContext value={context}>
      <input name={`${name}_mode`} type="hidden" value={mode} />
      <input
        name={`${name}_configured`}
        type="hidden"
        value={configured ? "1" : "0"}
      />
      {children}
    </SecretKeyContext>
  );
};

/** Renders its children while the key is in `mode`. */
const SecretKeyWhile = ({
  children,
  mode,
}: {
  children: ReactNode;
  mode: SecretFormMode;
}) => (useSecretKey().mode === mode ? children : null);

/** Switches the key to `mode`; `children` is the control's wording. */
const SecretKeyModeButton = ({
  children,
  mode,
}: {
  children: ReactNode;
  mode: SecretFormMode;
}) => {
  const { setMode } = useSecretKey();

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

/** The stored key's mask. */
const SecretKeyHint = () => {
  const { hint } = useSecretKey();

  return <Input disabled readOnly type="text" value={hint} />;
};

/** The new key as a file, posted as `<name>_file`. */
const SecretKeyFile = () => {
  const { accept, name } = useSecretKey();

  return <Input accept={accept} name={`${name}_file`} type="file" />;
};

/** The new key as pasted text, posted as `name`. */
const SecretKeyText = () => {
  const { name } = useSecretKey();

  return (
    <Textarea
      autoComplete="off"
      className="text-xs"
      name={name}
      rows={4}
      spellCheck={false}
    />
  );
};

/** What a refused submission says about the key. */
const SecretKeyFieldError = () => {
  const { fieldError } = useSecretKey();

  return <ActionForm.FieldError name={fieldError} />;
};

export {
  SecretKey as Root,
  SecretKeyFile as File,
  SecretKeyFieldError as FieldError,
  SecretKeyHint as Hint,
  SecretKeyModeButton as ModeButton,
  SecretKeyText as Text,
  SecretKeyWhile as While,
};
