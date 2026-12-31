import { defineConfig } from "vitest/config";

const name = "@publira/utils";

/**
 * The host zones the suite runs under, so that a date helper that falls back to
 * the host's zone fails instead of agreeing with a UTC machine. It takes one on
 * each side of UTC: midnight UTC read in a zone ahead of it is still the same
 * day, and only a zone behind it shows the day moving.
 */
const HOST_TIME_ZONES = ["Pacific/Kiritimati", "Pacific/Pago_Pago"];

export default defineConfig({
  test: {
    name,
    projects: HOST_TIME_ZONES.map((timeZone) => ({
      extends: "../../vitest.shared.ts",
      test: {
        name: `${name} (${timeZone})`,
        env: { TZ: timeZone },
      },
    })),
  },
});
