import { Message } from "#components/message";
import type { LoginNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

/** What a sign-in to `provider` came to, in the sign-in screen's words. */
export const LoginNoticeMessage = ({
  notice,
  passwordSignInDisabled,
  provider,
}: {
  notice: LoginNotice;
  passwordSignInDisabled: boolean;
  provider: ConsoleSignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  switch (notice) {
    case "accepted": {
      return (
        <Message message="admin.auth.providers.accepted" values={values} />
      );
    }

    case "not_linked": {
      return passwordSignInDisabled ? (
        <Message
          message="admin.auth.providers.errors.not_linked_password_off"
          values={values}
        />
      ) : (
        <Message
          message="admin.auth.providers.errors.not_linked"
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
