import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

import { PolicyLimitField } from "../../_components/policy-limit-field";

interface RateLimitCountProps {
  defaultValue: number;
  disabled: boolean;
  /** The smallest value the server accepts; 1 when absent. */
  min?: number;
  /**
   * The form field the count is submitted as, which is also the key a
   * refusal of it comes back under.
   */
  name: string;
}

/*
 * One count of a limit, labelled by its window alone: the row it sits in
 * names the limit. The window is the same words on every row, so each count
 * renders its own label.
 */

export const RateLimitCountPerMinute = ({
  defaultValue,
  disabled,
  min,
  name,
}: RateLimitCountProps) => (
  <PolicyLimitField
    defaultValue={defaultValue}
    disabled={disabled}
    min={min}
    name={name}
  >
    <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
      <Message message="platform.policy.rate_limits.window.per_minute" />
    </Suspense>
  </PolicyLimitField>
);

export const RateLimitCountPerHour = ({
  defaultValue,
  disabled,
  min,
  name,
}: RateLimitCountProps) => (
  <PolicyLimitField
    defaultValue={defaultValue}
    disabled={disabled}
    min={min}
    name={name}
  >
    <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
      <Message message="platform.policy.rate_limits.window.per_hour" />
    </Suspense>
  </PolicyLimitField>
);

export const RateLimitCountPerDay = ({
  defaultValue,
  disabled,
  min,
  name,
}: RateLimitCountProps) => (
  <PolicyLimitField
    defaultValue={defaultValue}
    disabled={disabled}
    min={min}
    name={name}
  >
    <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
      <Message message="platform.policy.rate_limits.window.per_day" />
    </Suspense>
  </PolicyLimitField>
);

export const RateLimitCountPer10Seconds = ({
  defaultValue,
  disabled,
  min,
  name,
}: RateLimitCountProps) => (
  <PolicyLimitField
    defaultValue={defaultValue}
    disabled={disabled}
    min={min}
    name={name}
  >
    <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
      <Message message="platform.policy.rate_limits.window.per_10_seconds" />
    </Suspense>
  </PolicyLimitField>
);

export {
  RateLimitCountPer10Seconds as Per10Seconds,
  RateLimitCountPerDay as PerDay,
  RateLimitCountPerHour as PerHour,
  RateLimitCountPerMinute as PerMinute,
};
