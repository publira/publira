"use client";

import type { MessageValues } from "@publira/intl";
import { createClientMessages } from "@publira/intl/client";

import type {
  StorefrontClientCatalog,
  StorefrontClientMessageKey,
} from "#lib/messages";

export const {
  ClientMessagesProvider: StorefrontCatalogProvider,
  useClientMessages,
} = createClientMessages<StorefrontClientCatalog>();

export const ClientMessage = ({
  message,
  values,
}: {
  message: StorefrontClientMessageKey;
  values?: MessageValues;
}): string => useClientMessages()(message, values);
