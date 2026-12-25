import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";

interface TenantSectionNavProps {
  current: "detail" | "members";
  tenantId: string;
}

export const TenantSectionNav = ({
  current,
  tenantId,
}: TenantSectionNavProps) => (
  <div className="flex flex-wrap gap-2">
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <LinkButton
        render={<Link href={encodePath("tenants", tenantId)} />}
        variant={current === "detail" ? "default" : "outline"}
      >
        <Message message="platform.tenants.section_basic" />
      </LinkButton>
    </Suspense>
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <LinkButton
        render={<Link href={encodePath("tenants", tenantId, "members")} />}
        variant={current === "members" ? "default" : "outline"}
      >
        <Message message="platform.tenants.members_nav" />
      </LinkButton>
    </Suspense>
  </div>
);
