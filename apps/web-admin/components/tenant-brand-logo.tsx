"use client";

import { cn } from "@publira/utils";
import Image from "next/image";
import { useState } from "react";
import type { ReactNode } from "react";

import type { TenantBrandingImageVariant } from "#lib/tenant-branding-image";

interface TenantBrandLogoProps {
  alt: string;
  /** What stands in for the logo when its image does not load. */
  children?: ReactNode;
  className?: string;
  priority?: boolean;
  variant: TenantBrandingImageVariant;
}

/**
 * The tenant's logo, or `children` when its image does not load.
 *
 * The failure is remembered for the URL that failed rather than for the
 * component: the console chrome stays mounted across a client-side navigation,
 * so a logo replaced on the branding screen arrives here as a new URL that has
 * to be tried even though the previous one failed.
 */
export const TenantBrandLogo = ({
  alt,
  children,
  className,
  priority = false,
  variant,
}: TenantBrandLogoProps) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (failedUrl === variant.url) {
    return children;
  }

  return (
    <Image
      alt={alt}
      className={cn("h-8 w-auto max-w-[9rem] object-contain", className)}
      height={variant.height}
      onError={() => setFailedUrl(variant.url)}
      priority={priority}
      sizes="160px"
      src={variant.url}
      width={variant.width}
    />
  );
};
