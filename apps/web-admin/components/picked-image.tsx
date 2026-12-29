"use client";

import type { CSSProperties } from "react";
import { useState } from "react";

import { ClientMessage } from "#components/client-message";

/**
 * The preview of a picked file inside a frame of a known size, or a line saying
 * there is none for a format the browser does not decode, such as a HEIC
 * outside Safari.
 */
export const PickedImage = ({
  alt,
  className = "h-full w-full object-cover",
  src,
  style,
}: {
  alt: string;
  className?: string;
  /** The object URL of the file. */
  src: string;
  style?: CSSProperties;
}) => {
  const [undecodedSrc, setUndecodedSrc] = useState<string | null>(null);

  return undecodedSrc === src ? (
    <span className="flex h-full items-center justify-center px-2 text-center text-xs text-muted-foreground">
      <ClientMessage message="admin.image_preview.unavailable" />
    </span>
  ) : (
    // A blob URL has nothing for next/image to optimize.
    // oxlint-disable-next-line next/no-img-element, react-doctor/nextjs-no-img-element
    <img
      alt={alt}
      className={className}
      onError={() => setUndecodedSrc(src)}
      src={src}
      style={style}
    />
  );
};
