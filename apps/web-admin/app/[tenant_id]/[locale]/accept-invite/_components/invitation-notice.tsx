import { Message } from "#components/message";
import type { InvitationNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

/** Why a sign-in to `provider` did not accept the invitation. */
export const InvitationNoticeMessage = ({
  notice,
  passwordSignInDisabled,
  provider,
}: {
  notice: InvitationNotice;
  passwordSignInDisabled: boolean;
  provider: ConsoleSignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  switch (notice) {
    case "already_linked": {
      return passwordSignInDisabled ? (
        <Message
          message="admin.auth.accept_invite.errors.provider_already_linked_password_off"
          values={values}
        />
      ) : (
        <Message
          message="admin.auth.accept_invite.errors.provider_already_linked"
          values={values}
        />
      );
    }

    case "link_after_sign_in": {
      return passwordSignInDisabled ? (
        <Message message="admin.auth.accept_invite.errors.provider_link_after_sign_in_password_off" />
      ) : (
        <Message message="admin.auth.accept_invite.errors.provider_link_after_sign_in" />
      );
    }

    case "linked_elsewhere": {
      return (
        <Message
          message="admin.auth.providers.errors.linked_elsewhere"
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
          message="admin.auth.providers.errors.unavailable"
          values={values}
        />
      );
    }

    default: {
      return <Message message="admin.auth.providers.failed" values={values} />;
    }
  }
};
