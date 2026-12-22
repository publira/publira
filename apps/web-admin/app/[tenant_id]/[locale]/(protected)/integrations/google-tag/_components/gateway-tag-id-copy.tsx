"use client";

import * as Identifier from "@publira/ui-components/identifier";

import { useClientMessages } from "#components/client-message";

/** Copies the ID of the tag the gateway forwards for. */
export const GatewayTagIdCopy = ({ value }: { value: string }) => {
  const t = useClientMessages();

  return (
    <Identifier.Copy
      aria-label={t("admin.settings.google_tag.gateway_tag_id_copy")}
      value={value}
    />
  );
};
