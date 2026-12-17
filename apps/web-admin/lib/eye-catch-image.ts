/**
 * What an eye-catch save does: give the eye-catch this image, cut into every
 * ratio from its centre, or take the eye-catch away when `null`.
 */
export type EyeCatchImageChange = {
  contentType?: string;
  data: Uint8Array;
} | null;
