import type * as ActionForm from "@publira/ui-components/action-form";
import { useRouter } from "next/navigation";

import type { EpisodePagesUploadResponse } from "#lib/episode-pages-upload";
import { untilOnline } from "#lib/until-online";

const readUploadResponse = async (
  response: Response
): Promise<EpisodePagesUploadResponse | null> => {
  try {
    // SAFETY: the only endpoint this hook posts to is the episode pages Route
    // Handler, which answers every request with this body; a body that is not
    // JSON at all rejects and is read as no answer below.
    return (await response.json()) as EpisodePagesUploadResponse;
  } catch {
    return null;
  }
};

const submittedBytes = (formData: FormData) =>
  [...formData.values()].reduce(
    (total, value) => total + (value instanceof File ? value.size : 0),
    0
  );

interface PageUploadOptions {
  /** What a send that failed without an answer from the route says. */
  failed: string;
  /**
   * What a send whose outcome is unknown says — cut off on the way, or failed
   * between the route and the API: the pages may have changed all the same, so
   * it asks the operator to check them first.
   */
  interrupted: string;
  /** The most the files in the form may add up to. */
  maxBytes: number;
  /** The route the form is posted to, from `lib/episode-pages-upload.ts`. */
  path: string;
  /** What files over `maxBytes`, or a body a proxy refused, say. */
  tooLarge: string;
}

/**
 * The Action of a form that posts page images to one of the upload routes
 * rather than to a Server Action, whose body is capped well below them
 * (`lib/episode-pages-upload.ts`). It refreshes the screen once the pages are
 * in, and goes to the login page the route names when the session was
 * rejected.
 */
export const usePageUploadAction = ({
  failed,
  interrupted,
  maxBytes,
  path,
  tooLarge,
}: PageUploadOptions) => {
  const router = useRouter();

  return async (
    _prevState: ActionForm.State,
    formData: FormData
  ): Promise<ActionForm.State> => {
    // Refused here so a submission the route would refuse is not sent first.
    if (submittedBytes(formData) > maxBytes) {
      return { message: tooLarge, ok: false };
    }

    await untilOnline();
    let response: Response;

    try {
      response = await fetch(path, { body: formData, method: "POST" });
    } catch {
      // The pages may have changed before the connection went, so the list is
      // read again for the operator to check before sending them twice.
      router.refresh();

      return { message: interrupted, ok: false };
    }

    // A proxy in front with a lower limit than the route answers this itself,
    // in a body of its own.
    if (response.status === 413) {
      return { message: tooLarge, ok: false };
    }

    const result = await readUploadResponse(response);

    if (!result) {
      return { message: failed, ok: false };
    }

    if (result.outcomeUnknown) {
      router.refresh();

      return { message: interrupted, ok: false };
    }

    if (result.location) {
      router.push(result.location);
    } else if (result.ok) {
      router.refresh();
    }

    return { message: result.message, ok: result.ok };
  };
};
