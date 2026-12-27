import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { AccountNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

const NoticeSentence = ({
  notice,
  provider,
}: {
  notice: AccountNotice;
  provider: SignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  switch (notice) {
    case "already_linked": {
      return (
        <Message
          message="platform.settings.linked.errors.already_linked"
          values={values}
        />
      );
    }

    case "last_method": {
      return <Message message="platform.settings.linked.errors.last_method" />;
    }

    case "link_expired": {
      return <Message message="platform.settings.linked.errors.link_expired" />;
    }

    case "linked": {
      return (
        <Message message="platform.settings.linked.linked" values={values} />
      );
    }

    case "linked_elsewhere": {
      return (
        <Message
          message="platform.auth.providers.errors.linked_elsewhere"
          values={values}
        />
      );
    }

    case "rate_limited": {
      return <Message message="errors.rpc.rate_limited" />;
    }

    case "unavailable": {
      return (
        <Message
          message="platform.auth.providers.errors.unavailable"
          values={values}
        />
      );
    }

    case "unconfirmed": {
      return <Message message="platform.settings.linked.errors.unconfirmed" />;
    }

    case "unlinked": {
      return (
        <Message message="platform.settings.linked.unlinked" values={values} />
      );
    }

    case "unverified": {
      return (
        <Message message="platform.auth.providers.failed" values={values} />
      );
    }

    default: {
      return <Message message="platform.settings.linked.failed" />;
    }
  }
};

/** What the last link or unlink came to. */
export const LinkedAccountNotice = (props: {
  notice: AccountNotice;
  provider: SignInProvider;
}) => (
  <FormMessage
    variant={
      props.notice === "linked" || props.notice === "unlinked"
        ? "success"
        : "destructive"
    }
  >
    <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
      <NoticeSentence {...props} />
    </Suspense>
  </FormMessage>
);
