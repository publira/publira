"use client";

import type { Locale } from "@publira/i18n";
import { UserIcon } from "@publira/icons";
import { Button } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import { unstable_rethrow as rethrow } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { ChangeEvent } from "react";

import { AccountIcon } from "#components/account-icon";
import { ClientMessage, useClientMessages } from "#components/client-message";
import {
  ACCOUNT_ICON_CONTENT_TYPES,
  checkAccountIconImage,
} from "#lib/account-icon";
import type { AccountIconFileProblem } from "#lib/account-icon";
import type { AccountIcon as AccountIconValue } from "#lib/auth";
import type { TenantReaderIconChoice } from "#lib/reader-icon-policy";

import {
  removeIconAction,
  selectIconAction,
  uploadIconAction,
} from "../_lib/icon-actions";
import type { IconActionResult } from "../_lib/icon-actions";

const useFileProblemMessage = () => {
  const t = useClientMessages();

  return (problem: AccountIconFileProblem): string => {
    switch (problem) {
      case "too-large": {
        return t("storefront.settings.validation.icon_too_large");
      }

      case "too-small": {
        return t("storefront.settings.validation.icon_too_small");
      }

      case "unsupported": {
        return t("storefront.settings.validation.icon_unsupported");
      }

      default: {
        return problem satisfies never;
      }
    }
  };
};

const UploadLabel = ({
  hasIcon,
  isUploading,
}: {
  hasIcon: boolean;
  isUploading: boolean;
}) => {
  if (isUploading) {
    return <ClientMessage message="storefront.settings.icon_uploading" />;
  }

  return hasIcon ? (
    <ClientMessage message="storefront.settings.icon_replace" />
  ) : (
    <ClientMessage message="storefront.settings.icon_upload" />
  );
};

type IconChange = "remove" | "select" | "upload";

/**
 * The reader's icon on the settings screen: the icon or the stand-in for one,
 * the way the tenant's policy lets the reader set it — a control that uploads
 * an image, or a picker of the tenant's presets — and a control that removes
 * it. The screen leaves the field out where the policy allows no icon, so
 * nothing here offers a change the API would refuse.
 *
 * Each change is saved as soon as it is made rather than with the profile form
 * below it. The Action that saves it refreshes the account read, so the icon
 * here and the one in the header's account menu are both drawn again.
 */
export const AccountIconField = ({
  choice,
  icon,
  iconPresetId,
  locale,
  tenantId,
}: {
  choice: Exclude<TenantReaderIconChoice, { kind: "disabled" }>;
  icon: AccountIconValue | null;
  iconPresetId: string | null;
  locale: Locale;
  tenantId: string;
}) => {
  const t = useClientMessages();
  const fileProblemMessage = useFileProblemMessage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<IconActionResult | null>(null);
  const [action, setAction] = useState<IconChange | null>(null);
  const [isPending, startTransition] = useTransition();

  const change = (
    next: IconChange,
    send: () => Promise<IconActionResult>,
    failed: string
  ) => {
    setAction(next);
    setOutcome(null);
    startTransition(async () => {
      try {
        setOutcome(await send());
      } catch (error) {
        // A redirect the Action answers with, such as the one to sign in again,
        // arrives as a throw too.
        rethrow(error);

        // An Action that never answered, or a failure it could not word. The
        // reader is told the one thing they can act on: try again.
        setOutcome({ message: failed, ok: false });
      }
    });
  };

  const formFor = () => {
    const body = new FormData();
    body.set("locale", locale);
    body.set("tenantId", tenantId);

    return body;
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    // Cleared so that picking the same file again, after a refusal, is still a
    // change the input reports.
    event.currentTarget.value = "";

    if (!file) {
      return;
    }

    change(
      "upload",
      async () => {
        const problem = await checkAccountIconImage(file);

        if (problem) {
          return { message: fileProblemMessage(problem), ok: false };
        }

        const body = formFor();
        body.set("icon", file);

        return uploadIconAction(body);
      },
      t("storefront.settings.icon_upload_failed")
    );
  };

  const onSelect = (presetId: string) => {
    change(
      "select",
      () => {
        const body = formFor();
        body.set("presetId", presetId);

        return selectIconAction(body);
      },
      t("storefront.settings.icon_select_failed")
    );
  };

  const onRemove = () => {
    change(
      "remove",
      () => removeIconAction(formFor()),
      t("storefront.settings.icon_remove_failed")
    );
  };

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        <ClientMessage message="storefront.settings.icon_label" />
      </p>
      <div className="flex items-center gap-4">
        <AccountIcon
          alt={t("storefront.settings.icon_alt")}
          className="size-20 shrink-0 rounded-full border border-border object-cover"
          fallback={
            <span className="flex size-20 shrink-0 items-center justify-center rounded-full border border-border bg-muted">
              <UserIcon
                aria-hidden="true"
                className="size-8 text-muted-foreground"
              />
            </span>
          }
          icon={icon}
          size={80}
        />
        <div className="flex flex-wrap gap-2">
          {choice.kind === "upload" ? (
            <>
              <input
                accept={ACCOUNT_ICON_CONTENT_TYPES.join(",")}
                aria-label={
                  icon
                    ? t("storefront.settings.icon_replace")
                    : t("storefront.settings.icon_upload")
                }
                className="hidden"
                onChange={onFileChange}
                ref={fileInputRef}
                type="file"
              />
              <Button
                disabled={isPending}
                onClick={() => fileInputRef.current?.click()}
                size="sm"
                type="button"
                variant="outline"
              >
                <UploadLabel
                  hasIcon={icon !== null}
                  isUploading={isPending && action === "upload"}
                />
              </Button>
            </>
          ) : null}
          {icon ? (
            <Button
              disabled={isPending}
              onClick={onRemove}
              size="sm"
              type="button"
              variant="ghost"
            >
              {isPending && action === "remove" ? (
                <ClientMessage message="storefront.settings.icon_removing" />
              ) : (
                <ClientMessage message="storefront.settings.icon_remove" />
              )}
            </Button>
          ) : null}
        </div>
      </div>
      {choice.kind === "preset" ? (
        <ul
          aria-busy={isPending && action === "select"}
          aria-label={t("storefront.settings.icon_presets_label")}
          className="flex flex-wrap gap-2"
        >
          {choice.presets.map((preset, index) => {
            const current = preset.id === iconPresetId;

            return (
              <li key={preset.id}>
                <button
                  aria-label={t("storefront.settings.icon_preset_option", {
                    number: index + 1,
                  })}
                  aria-pressed={current}
                  className="flex size-12 items-center justify-center overflow-hidden rounded-full border border-border bg-muted transition-shadow duration-state ease-state hover:ring-2 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 aria-pressed:ring-2 aria-pressed:ring-primary"
                  disabled={isPending}
                  onClick={() => {
                    if (!current) {
                      onSelect(preset.id);
                    }
                  }}
                  type="button"
                >
                  {/* The button's label names the choice. */}
                  <AccountIcon
                    alt=""
                    className="size-full object-cover"
                    fallback={
                      <UserIcon
                        aria-hidden="true"
                        className="size-5 text-muted-foreground"
                      />
                    }
                    icon={preset.icon}
                    size={48}
                  />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        <ClientMessage message="storefront.settings.icon_visibility_help" />
      </p>
      <p className="text-xs text-muted-foreground">
        {choice.kind === "preset" ? (
          <ClientMessage message="storefront.settings.icon_preset_help" />
        ) : (
          <ClientMessage message="storefront.settings.icon_help" />
        )}
      </p>
      {outcome ? (
        <FormMessage variant={outcome.ok ? "success" : "destructive"}>
          {outcome.message}
        </FormMessage>
      ) : null}
    </div>
  );
};
