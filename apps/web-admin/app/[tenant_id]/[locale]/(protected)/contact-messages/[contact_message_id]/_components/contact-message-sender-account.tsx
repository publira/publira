import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";

import type { ContactMessageItem } from "../../contact-message-types";

interface ContactMessageSenderAccountProps {
  contactMessage: Pick<ContactMessageItem, "senderName" | "senderPublicId">;
}

/**
 * Where staff look up what the sender bought and what opens for them. Only the
 * account the API names as the sender's is linked: a reply-to address is
 * whatever was typed into the form, so one that matches a reader is never
 * offered as that reader's account.
 *
 * The reader page opens in a tab of its own, which keeps the answer being
 * written on this one.
 */
export const ContactMessageSenderAccount = ({
  contactMessage: { senderName, senderPublicId },
}: ContactMessageSenderAccountProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.contact_messages.sender_account.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            {senderPublicId ? (
              <Message
                message="admin.contact_messages.sender_account.description"
                values={{ name: senderName || senderPublicId }}
              />
            ) : (
              <Message message="admin.contact_messages.sender_account.guest" />
            )}
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    {senderPublicId ? (
      <div>
        <Suspense fallback={<SkeletonButton className="w-44" size="sm" />}>
          <LinkButton
            href={encodePath("readers", senderPublicId)}
            rel="noopener"
            size="sm"
            target="_blank"
            variant="outline"
          >
            <Message message="admin.contact_messages.sender_account.open" />
          </LinkButton>
        </Suspense>
      </div>
    ) : null}
  </ConsoleSection.Root>
);
