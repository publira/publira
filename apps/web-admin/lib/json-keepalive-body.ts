/**
 * How often a JSON answer still being worked out sends a byte. Every hop
 * between the browser and the app closes a connection that sits silent for
 * long enough — CloudFront after 30 seconds unless its origin says otherwise,
 * an AWS load balancer and nginx after 60 — and this stays well inside the
 * shortest of them.
 */
export const JSON_KEEPALIVE_INTERVAL_MS = 15_000;

const encoder = new TextEncoder();

/**
 * A body for an answer that takes longer than a hop will wait in silence: a
 * newline at once and another every `intervalMs` until `answer` settles, then
 * the answer as JSON. Whitespace before a JSON value is part of the JSON text
 * (RFC 8259), so `response.json()` reads the body as it would the answer alone.
 *
 * The work behind `answer` is not tied to the body. A reader that goes away
 * stops the newlines and nothing else, and an answer that rejects errors the
 * body, which its reader sees as a connection that was cut off.
 */
export const jsonKeepaliveBody = <T>(
  answer: Promise<T>,
  intervalMs = JSON_KEEPALIVE_INTERVAL_MS
): ReadableStream<Uint8Array> => {
  let timer: ReturnType<typeof setInterval> | undefined;
  let reading = true;

  const finish = async (
    controller: ReadableStreamDefaultController<Uint8Array>
  ) => {
    try {
      const value = await answer;

      if (reading) {
        controller.enqueue(encoder.encode(JSON.stringify(value)));
        controller.close();
      }
    } catch (error) {
      if (reading) {
        controller.error(error);
      }
    } finally {
      clearInterval(timer);
    }
  };

  return new ReadableStream<Uint8Array>({
    cancel() {
      reading = false;
      clearInterval(timer);
    },
    start(controller) {
      controller.enqueue(encoder.encode("\n"));
      timer = setInterval(() => {
        controller.enqueue(encoder.encode("\n"));
      }, intervalMs);

      void finish(controller);
    },
  });
};
