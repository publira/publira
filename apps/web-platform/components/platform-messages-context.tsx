"use client";

import type { MessageValues } from "@publira/intl";
import { createClientMessages } from "@publira/intl/client";

import type {
  PlatformClientCatalog,
  PlatformClientMessageKey,
} from "#lib/messages";

export const {
  ClientMessagesProvider: PlatformCatalogProvider,
  useClientMessages,
} = createClientMessages<PlatformClientCatalog>();

export const ClientMessage = ({
  message,
  values,
}: {
  message: PlatformClientMessageKey;
  values?: MessageValues;
}): string => useClientMessages()(message, values);
