import { execFileSync } from "node:child_process";
import path from "node:path";

const scriptPath = path.join(
  import.meta.dirname,
  "../scripts/image-processor.sh"
);

// Absolute path avoids PATH lookup (oxlint sonarjs/no-os-command-from-path).
// `/bin/bash` rather than `/usr/bin/bash`: only the former exists on macOS.
const bashBin = process.env.PUBLIRA_BASH_BIN?.trim() || "/bin/bash";

const runImageProcessorScript = (action: "start-wait" | "stop"): void => {
  execFileSync(bashBin, [scriptPath, action], { stdio: "inherit" });
};

/**
 * Take the image processing service down while the server stays up. Every
 * image of the stack is converted there, so a spec that calls it runs in the
 * chain of the specs that stop the server (see `playwright.config.ts`).
 * Always pair with {@link startImageProcessor} in an `afterAll`.
 */
export const stopImageProcessor = (): void => {
  runImageProcessorScript("stop");
};

/** Restart the service and block until `/readyz` reports ok again. */
export const startImageProcessor = (): void => {
  runImageProcessorScript("start-wait");
};
