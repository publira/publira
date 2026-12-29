"use client";

import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import type { ReactEventHandler, ReactNode } from "react";
import { useState } from "react";

import { ClientMessage, useClientMessages } from "#components/client-message";
import type { CropRect } from "#lib/crop-rect";

import type { CropAspect, CropSource } from "./crop";
import { ImageCropFrame } from "./crop-frame";

interface ImageCropDialogProps {
  aspect: CropAspect;
  /** An `ImageCropDialogTitle` naming what is being framed. */
  children: ReactNode;
  crop: CropRect | null;
  /** The picked file, as the blob URL the form field created for it. */
  imageUrl: string;
  open: boolean;
  source: CropSource | null;
  onCropChange: (crop: CropRect) => void;
  onImageLoad: ReactEventHandler<HTMLImageElement>;
  onOpenChange: (open: boolean) => void;
}

/**
 * The frame at a size an editor can actually judge. The field a file is picked
 * in is a preview a few hundred pixels wide at most, which is enough to show
 * what was framed and far too little to frame anything in.
 *
 * It opens on its own as soon as a file is chosen, because framing is part of
 * choosing rather than a step to remember afterwards, and the field's own
 * button opens it again for a second pass.
 */
const ImageCropDialog = ({
  aspect,
  children,
  crop,
  imageUrl,
  onCropChange,
  onImageLoad,
  onOpenChange,
  open,
  source,
}: ImageCropDialogProps) => {
  const t = useClientMessages();
  // A picked file in a format the browser does not decode has no frame to set,
  // and the server cuts it from its center.
  const [undecodedUrl, setUndecodedUrl] = useState<string | null>(null);
  const isUndecoded = undecodedUrl === imageUrl;

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Viewport>
          <Dialog.Popup className="w-[min(92vw,48rem)]">
            <Dialog.Header>
              {children}
              <Dialog.Description className="text-sm text-muted-foreground">
                {isUndecoded ? (
                  <ClientMessage message="admin.image_crop.unavailable" />
                ) : (
                  <ClientMessage message="admin.image_crop.description" />
                )}
              </Dialog.Description>
            </Dialog.Header>
            {isUndecoded ? null : (
              <div className="mt-4">
                <ImageCropFrame
                  aspect={aspect}
                  crop={crop}
                  imageUrl={imageUrl}
                  onCropChange={onCropChange}
                  onImageError={() => setUndecodedUrl(imageUrl)}
                  onImageLoad={onImageLoad}
                  source={source}
                />
              </div>
            )}
            <Dialog.Footer>
              <Dialog.Close
                render={
                  <Button type="button">{t("admin.image_crop.done")}</Button>
                }
              />
            </Dialog.Footer>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

/**
 * What is being framed, in the words of the screen that opened the dialog. The
 * dialog covers that screen, so the image it is showing has to be named again.
 */
const ImageCropDialogTitle = ({ children }: { children: ReactNode }) => (
  <Dialog.Title className="text-lg font-semibold">{children}</Dialog.Title>
);

export { ImageCropDialog as Root, ImageCropDialogTitle as Title };
