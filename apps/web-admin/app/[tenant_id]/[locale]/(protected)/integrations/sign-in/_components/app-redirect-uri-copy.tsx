"use client";

import * as Identifier from "@publira/ui-components/identifier";

import { useClientMessages } from "#components/client-message";

/** Copies an app's Microsoft redirect URI, named for a screen reader. */
export const AppRedirectUriCopy = ({
  platform,
  value,
}: {
  platform: "android" | "ios";
  value: string;
}) => {
  const t = useClientMessages();

  return (
    <Identifier.Copy
      aria-label={
        platform === "ios"
          ? t("admin.settings.sign_in.microsoft.copy_ios_redirect_uri")
          : t("admin.settings.sign_in.microsoft.copy_android_redirect_uri")
      }
      value={value}
    />
  );
};
