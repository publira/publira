/**
 * Stands in for the maintained list of disposable email domains a platform
 * operator names, during an E2E run.
 *
 * `GET /disposable-email-domains` answers {@link DOMAINS} one per line, the
 * format of the list the platform policy names, and `e2e/scripts/db-setup.sh`
 * names it there.
 */
import { standIn } from "@publira/emulator-shared/stand-in";

/**
 * Under the reserved `.example` top-level domain, so no address another suite
 * signs up with is on the list; a tenant refuses these only once it switches
 * the list on, and a spec reads them back from the route rather than repeating
 * them.
 */
const DOMAINS = ["throwaway.example"];

export const createApp = () =>
  standIn().get("/disposable-email-domains", (c) =>
    c.text(`${DOMAINS.join("\n")}\n`)
  );
