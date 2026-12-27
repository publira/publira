import { Message } from "#components/message";
import type { SetUpNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

/** Why a sign-in to `provider` did not set the account up. */
export const SetUpNoticeMessage = ({
  notice,
  provider,
}: {
  notice: SetUpNotice;
  provider: SignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  switch (notice) {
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

    default: {
      return (
        <Message message="platform.auth.providers.failed" values={values} />
      );
    }
  }
};
