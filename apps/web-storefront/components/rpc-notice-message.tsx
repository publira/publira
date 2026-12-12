import { Message } from "#components/message";
import type { RpcNotice } from "#lib/rpc-notice";

/**
 * The shared wording of an {@link RpcNotice}, for a screen reached by a
 * redirect that named one. The caller wraps it in the `<Suspense>` sized for
 * the sentence.
 */
export const RpcNoticeMessage = ({ notice }: { notice: RpcNotice }) => {
  switch (notice) {
    case "conflict": {
      return <Message message="errors.rpc.conflict" />;
    }

    case "forbidden": {
      return <Message message="errors.rpc.forbidden" />;
    }

    case "invalid_argument": {
      return <Message message="errors.rpc.invalid-argument" />;
    }

    case "not_found": {
      return <Message message="errors.rpc.not-found" />;
    }

    case "rate_limited": {
      return <Message message="errors.rpc.rate-limited" />;
    }

    case "unauthenticated": {
      return <Message message="errors.rpc.unauthenticated" />;
    }

    case "unavailable": {
      return <Message message="errors.rpc.unavailable" />;
    }

    default: {
      return notice satisfies never;
    }
  }
};
