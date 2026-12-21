"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { RadioGroup } from "@publira/ui-components/radio-group";
import { useState } from "react";
import type { ChangeEvent } from "react";

import { ClientMessage } from "#components/client-message";
import {
  HELP_LINK_CUSTOM_BASE_URL_ERROR,
  HELP_LINK_FIELD_NAMES,
  isHelpLinkMode,
} from "#lib/help-link-policy-shared";
import type { HelpLinkPolicy } from "#lib/help-link-policy-shared";

const modeItems = [
  {
    description: (
      <ClientMessage message="platform.help_links.official_description" />
    ),
    label: <ClientMessage message="platform.help_links.official_label" />,
    value: "official",
  },
  {
    description: (
      <ClientMessage message="platform.help_links.custom_description" />
    ),
    label: <ClientMessage message="platform.help_links.custom_label" />,
    value: "custom",
  },
  {
    description: (
      <ClientMessage message="platform.help_links.disabled_description" />
    ),
    label: <ClientMessage message="platform.help_links.disabled_label" />,
    value: "disabled",
  },
] as const;

interface HelpLinkFieldsProps {
  /** Whether the choice is shown read-only, posting nothing. */
  disabled: boolean;
  /** The choice the fields start on: the stored one, or the default. */
  initialPolicy: HelpLinkPolicy;
}

/**
 * Where the Platform Console's Help links lead, as the General settings screen
 * and the initial setup screen both ask for it.
 *
 * The base address field is shown only for a custom URL, and keeps what was
 * typed in it while another mode is chosen, so switching back does not lose
 * it; a hidden field posts nothing, and the server would refuse a base sent
 * with any other mode.
 */
export const HelpLinkFields = ({
  disabled,
  initialPolicy,
}: HelpLinkFieldsProps) => {
  const [mode, setMode] = useState(initialPolicy.mode);

  const [customBaseUrl, setCustomBaseUrl] = useState(
    initialPolicy.customBaseUrl
  );

  const handleModeChange = (value: string) => {
    if (isHelpLinkMode(value)) {
      setMode(value);
    }
  };

  const handleCustomBaseUrlChange = (event: ChangeEvent<HTMLInputElement>) => {
    setCustomBaseUrl(event.target.value);
  };

  return (
    <>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium text-foreground">
          <ClientMessage message="platform.help_links.mode_legend" />
        </legend>
        <RadioGroup
          disabled={disabled}
          items={modeItems}
          name={HELP_LINK_FIELD_NAMES.mode}
          onValueChange={handleModeChange}
          value={mode}
        />
      </fieldset>

      {mode === "custom" ? (
        <Field.Root>
          <Field.Label required>
            <ClientMessage message="platform.help_links.custom_base_url_label" />
          </Field.Label>
          <Field.Content>
            <Input
              autoComplete="off"
              disabled={disabled}
              name={HELP_LINK_FIELD_NAMES.customBaseUrl}
              onChange={handleCustomBaseUrlChange}
              placeholder="https://docs.example.com"
              required
              spellCheck={false}
              type="text"
              value={customBaseUrl}
            />
            <Field.Description>
              <ClientMessage message="platform.help_links.custom_base_url_help" />
            </Field.Description>
            <ActionForm.FieldError name={HELP_LINK_CUSTOM_BASE_URL_ERROR} />
          </Field.Content>
        </Field.Root>
      ) : null}
    </>
  );
};
