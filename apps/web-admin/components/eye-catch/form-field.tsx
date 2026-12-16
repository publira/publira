"use client";

import { useCallback, useRef, useState } from "react";
import type { ChangeEventHandler } from "react";
import { useFormStatus } from "react-dom";

import { useObjectUrl } from "#lib/use-object-url";

import { EyeCatchImageField } from "./image-field";
import type { EyeCatchVariantItem } from "./types";

interface EyeCatchFormFieldProps {
  /**
   * Whether the record may be left without an eye-catch. A campaign banner may
   * not — its API has no way to clear the image — so its form offers no delete.
   */
  clearable?: boolean;
  /** When the saved eye-catch last changed, which the Action compares against. */
  eyeCatchImageUpdatedAt: string;
  variants: EyeCatchVariantItem[];
}

/**
 * The stateful part of a form that replaces or removes a whole eye-catch: the
 * picked file's preview and name, and the delete toggle.
 * The form around it is composed on the server, and every control here closes
 * while its save is in flight, since the Action carries what they held.
 */
export const EyeCatchFormField = ({
  clearable = true,
  eyeCatchImageUpdatedAt,
  variants,
}: EyeCatchFormFieldProps) => {
  const { pending } = useFormStatus();
  const [clearEyeCatchImage, setClearEyeCatchImage] = useState(false);

  const {
    clear: clearPreview,
    show: showPreview,
    url: localPreviewUrl,
  } = useObjectUrl();

  const [fileName, setFileName] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleVariantImageClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleImageFileChange = useCallback<
    ChangeEventHandler<HTMLInputElement>
  >(
    (event) => {
      const file = event.currentTarget.files?.[0];

      if (file) {
        showPreview(file);
        setFileName(file.name);
        setClearEyeCatchImage(false);
      } else {
        clearPreview();
        setFileName("");
      }
    },
    [clearPreview, showPreview]
  );

  const handleDeleteToggle = useCallback(() => {
    setClearEyeCatchImage((current) => !current);
  }, []);

  return (
    <>
      <input
        name="current_eye_catch_image_updated_at"
        type="hidden"
        value={eyeCatchImageUpdatedAt}
      />
      <EyeCatchImageField
        clearable={clearable}
        clearEyeCatchImage={clearEyeCatchImage}
        disabled={pending}
        fileName={fileName}
        fileInputRef={fileInputRef}
        hasVariants={variants.length > 0}
        localPreviewUrl={localPreviewUrl}
        onDeleteToggle={handleDeleteToggle}
        onImageFileChange={handleImageFileChange}
        onVariantImageClick={handleVariantImageClick}
        variants={variants}
      />
    </>
  );
};
