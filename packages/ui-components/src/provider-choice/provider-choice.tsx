"use client";

import { createContext, use, useMemo, useState } from "react";
import type { JSX, ReactNode } from "react";

import { Select } from "../select/select";

interface ProviderChoiceContextValue {
  credentialsProvider: string;
  provider: string;
  setProvider: (provider: string) => void;
}

const ProviderChoiceContext = createContext<ProviderChoiceContextValue | null>(
  null
);

const useProviderChoice = () => {
  const context = use(ProviderChoiceContext);

  if (!context) {
    throw new Error(
      "ProviderChoice slots must be rendered inside ProviderChoice."
    );
  }

  return context;
};

/**
 * The provider being configured, which decides whose credential fields and
 * webhook URL are shown. Seeded once per mount; the form keys it by the saved
 * settings.
 */
export const ProviderChoice = ({
  children,
  credentialsProvider,
  initialProvider,
}: {
  children: ReactNode;
  /** The provider whose credentials are stored, or empty when none are. */
  credentialsProvider: string;
  initialProvider: string;
}): JSX.Element => {
  const [provider, setProvider] = useState(initialProvider);

  const context = useMemo(
    () => ({ credentialsProvider, provider, setProvider }),
    [credentialsProvider, provider]
  );

  return (
    <ProviderChoiceContext value={context}>{children}</ProviderChoiceContext>
  );
};

/** The select, posted as `provider`. Each option is the provider's own name. */
export const ProviderChoiceSelect = ({
  providers,
}: {
  providers: readonly { displayName: string; id: string }[];
}): JSX.Element => {
  const { provider, setProvider } = useProviderChoice();

  return (
    <>
      <Select
        disabled={providers.length === 0}
        items={providers.map((candidate) => ({
          label: candidate.displayName,
          value: candidate.id,
        }))}
        onValueChange={setProvider}
        value={provider}
      />
      <input name="provider" type="hidden" value={provider} />
    </>
  );
};

/** Renders its children while `provider` is the one chosen. */
export const ProviderChoicePanel = ({
  children,
  provider,
}: {
  children: ReactNode;
  provider: string;
}): ReactNode => (useProviderChoice().provider === provider ? children : null);

/**
 * Renders its children while the chosen provider is not the one whose
 * credentials are stored, which a save would clear.
 */
export const ProviderChoiceChangeNotice = ({
  children,
}: {
  children: ReactNode;
}): ReactNode => {
  const { credentialsProvider, provider } = useProviderChoice();

  return credentialsProvider !== "" && provider !== credentialsProvider
    ? children
    : null;
};
