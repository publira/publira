import { SkeletonLine } from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";

export const AdminDomainPreview = ({
  adminDomain = "",
  className,
  domain,
}: {
  adminDomain?: string;
  className?: string;
  domain: string;
}) => {
  const trimmedAdminDomain = adminDomain.trim();

  if (trimmedAdminDomain) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)}>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message
            message="platform.tenants.admin_domain_preview_set"
            values={{ domain: trimmedAdminDomain }}
          />
        </Suspense>
      </p>
    );
  }

  return (
    <p className={cn("text-sm text-muted-foreground", className)}>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message
          message="platform.tenants.admin_domain_preview_current"
          values={{ domain: `admin.${domain}` }}
        />
      </Suspense>
    </p>
  );
};
