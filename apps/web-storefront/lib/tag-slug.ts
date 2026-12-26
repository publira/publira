import { routeParamString } from "@publira/utils/route-params";
import { z } from "zod";

/** Bound of a decoded slug, in UTF-16 code units. */
const MAX_SLUG_LENGTH = 255;

/** The most characters one UTF-16 code unit takes percent-encoded. */
const ENCODED_CODE_UNIT_LENGTH = 9;

/**
 * Next.js hands the segment to a page still percent-encoded, and to
 * `generateMetadata` and a Route Handler already decoded. A tag slug holds no
 * `%`, so decoding a decoded one changes nothing, and a segment that cannot be
 * decoded keeps the `%` the slug's pattern refuses.
 */
const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/**
 * The shape `catalogslug.FromName` produces: runs of letters, digits, and
 * combining marks joined by single hyphens, with no hyphen at either end.
 * Letters of every script survive there — a genre named "恋愛" keeps an
 * identity of its own — so this is not the ASCII path slug of a published
 * page, and a URL carrying one percent-encodes it like any other segment.
 */
export const tagSlugSchema = routeParamString({
  maxLength: MAX_SLUG_LENGTH * ENCODED_CODE_UNIT_LENGTH,
})
  .transform(decodeSegment)
  .pipe(
    z
      .string()
      .trim()
      .max(MAX_SLUG_LENGTH)
      .regex(/^[\p{L}\p{N}\p{M}]+(?:-[\p{L}\p{N}\p{M}]+)*$/u)
  );
