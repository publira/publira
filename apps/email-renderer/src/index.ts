import { once } from "node:events";

import { createEmailRendererServer, listenOptionsFromEnv } from "./server.ts";

const listenOptions = listenOptionsFromEnv(process.env);

const serveUntilSignal = async (): Promise<void> => {
  const signalled = Promise.race([
    once(process, "SIGINT"),
    once(process, "SIGTERM"),
  ]);

  await using server = createEmailRendererServer();
  server.listen(listenOptions);
  await signalled;
};

try {
  await serveUntilSignal();
} catch (error) {
  console.error("email-renderer shutdown failed", error);
  process.exitCode = 1;
}
