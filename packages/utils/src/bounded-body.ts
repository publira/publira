class PayloadTooLargeError extends Error {
  constructor() {
    super("request body exceeds the payload limit");
    this.name = "PayloadTooLargeError";
  }
}

const declaredLength = (request: Request): number | null => {
  const value = request.headers.get("content-length");

  return value !== null && /^\d+$/u.test(value) ? Number(value) : null;
};

/**
 * The request body, or `null` once it is larger than `maxBytes`. A
 * `Content-Length` past the bound is refused before anything is read, and a
 * body that runs past it anyway stops being read at that point, so the caller
 * never holds more than `maxBytes` of it.
 */
export const readBoundedBody = async (
  request: Request,
  maxBytes: number
): Promise<Uint8Array<ArrayBuffer> | null> => {
  if (!request.body) {
    return new Uint8Array();
  }

  if ((declaredLength(request) ?? 0) > maxBytes) {
    await request.body.cancel();

    return null;
  }

  let length = 0;

  const bounded = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        length += chunk.byteLength;

        if (length > maxBytes) {
          controller.error(new PayloadTooLargeError());

          return;
        }

        controller.enqueue(chunk);
      },
    })
  );

  try {
    return new Uint8Array(await new Response(bounded).arrayBuffer());
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return null;
    }

    throw error;
  }
};
