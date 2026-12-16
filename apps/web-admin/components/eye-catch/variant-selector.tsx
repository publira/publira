"use client";

import { cn } from "@publira/utils";
import Image from "next/image";

import { ClientMessage, useClientMessages } from "#components/client-message";

import {
  eyeCatchAspectClassName,
  eyeCatchAspectName,
  eyeCatchAspectOrder,
} from "./aspects";
import type { EyeCatchVariantItem } from "./types";

interface EyeCatchVariantSelectorProps {
  disabled?: boolean;
  localPreviewUrl: string;
  onImageClick: () => void;
  variants: EyeCatchVariantItem[];
}

/**
 * The saved eye-catch in each of its ratios, as one button that picks the
 * file replacing all of them: the form saves one image for every ratio, so no
 * single ratio is offered on its own here. Replacing one ratio alone is
 * `EyeCatchAspectImages`.
 */
export const EyeCatchVariantSelector = ({
  disabled = false,
  localPreviewUrl,
  onImageClick,
  variants,
}: EyeCatchVariantSelectorProps) => {
  const t = useClientMessages();

  const variantsByType = new Map<string, typeof variants>();

  for (const variant of variants) {
    if (!variantsByType.has(variant.variantType)) {
      variantsByType.set(variant.variantType, []);
    }

    variantsByType.get(variant.variantType)?.push(variant);
  }

  for (const variantList of variantsByType.values()) {
    variantList.sort((a, b) => b.width - a.width);
  }

  const displayGroups = [...variantsByType.entries()].toSorted(
    (a, b) => eyeCatchAspectOrder(a[0]) - eyeCatchAspectOrder(b[0])
  );

  if (variants.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <ClientMessage message="admin.eye_catch.variants_empty" />
      </p>
    );
  }

  return (
    <button
      aria-label={t("admin.eye_catch.select_aria")}
      className="group grid w-full cursor-pointer gap-3 disabled:pointer-events-none disabled:opacity-50 sm:grid-cols-2"
      disabled={disabled}
      onClick={onImageClick}
      type="button"
    >
      {displayGroups.map(([typeKey, typeVariants]) => {
        const aspectName = eyeCatchAspectName(t, typeKey);

        const variantAlt = t("admin.eye_catch.variant_alt", {
          aspect: aspectName,
        });

        const fallbackVariant = typeVariants.at(-1);

        if (!fallbackVariant) {
          return null;
        }

        const sourcesToRender = typeVariants.slice(0, -1).toReversed();

        return (
          <span
            className="grid gap-2 border border-border/60 p-2 transition-colors duration-state ease-state group-hover:border-blue-300"
            key={typeKey}
          >
            <span className="text-xs text-muted-foreground">{aspectName}</span>
            <span
              className={cn(
                "relative block overflow-hidden rounded-surface border border-border/50 bg-muted/40",
                eyeCatchAspectClassName(typeKey)
              )}
            >
              {localPreviewUrl ? (
                <Image
                  alt={variantAlt}
                  className="h-full w-full object-cover"
                  fill
                  sizes="(max-width: 768px) 50vw, 240px"
                  src={localPreviewUrl}
                  unoptimized
                />
              ) : (
                <picture>
                  {sourcesToRender.map((variant, index) => {
                    const nextSize =
                      index > 0
                        ? sourcesToRender[index - 1].width
                        : fallbackVariant.width;

                    return (
                      <source
                        key={variant.label}
                        media={`(max-width: ${nextSize - 1}px)`}
                        srcSet={variant.url}
                      />
                    );
                  })}
                  {/* blob/remote preview sources; next/image cannot take srcSet art direction */}
                  {/* oxlint-disable-next-line react-doctor/nextjs-no-img-element */}
                  <img
                    alt={variantAlt}
                    className="h-full w-full object-cover"
                    src={fallbackVariant.url}
                  />
                </picture>
              )}
            </span>
          </span>
        );
      })}
    </button>
  );
};
