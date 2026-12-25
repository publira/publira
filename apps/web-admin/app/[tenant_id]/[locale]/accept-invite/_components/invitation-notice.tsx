import { Message } from "#components/message";
import type { InvitationNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

/** Why a sign-in to `provider` did not accept the invitation. */
export const InvitationNoticeMessage = ({
  notice,
  provider,
}: {
  notice: InvitationNotice;
  provider: ConsoleSignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  switch (notice) {
    case "already_linked": {
      return (
        <Message
          message="admin.auth.accept_invite.provider_already_linked"
          values={values}
        />
      );
    }

    case "link_after_sign_in": {
      return (
        <Message message="admin.auth.accept_invite.provider_link_after_sign_in" />
      );
    }

    case "linked_elsewhere": {
      return (
        <Message
          message="admin.auth.providers.linked_elsewhere"
          values={values}
        />
      );
    }

    case "rate_limited": {
      return <Message message="errors.rpc.rate-limited" />;
    }

    case "unavailable": {
      return (
        <Message message="admin.auth.providers.unavailable" values={values} />
      );
    }

    default: {
      return <Message message="admin.auth.providers.failed" values={values} />;
    }
  }
};
