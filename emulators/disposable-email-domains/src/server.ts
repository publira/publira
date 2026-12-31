/**
 * Stands in for the maintained list of disposable email domains a platform
 * operator names, during an E2E run.
 *
 * `GET /disposable-email-domains` answers {@link DOMAINS} one per line, the
 * format of the list the platform policy names, and `e2e/scripts/db-setup.sh`
 * names it there.
 */
import { createServer } from "node:http";

import {
  answer,
  answerJSON,
  portFromEnv,
} from "@publira/emulator-shared/stand-in";

/**
 * Under the reserved `.example` top-level domain, so no address another suite
 * signs up with is on the list; a tenant refuses these only once it switches
 * the list on, and a spec reads them back from the route rather than repeating
 * them.
 */
const DOMAINS = ["throwaway.example"];

const port = portFromEnv("PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT");

createServer((request, response) => {
  switch (`${request.method} ${request.url}`) {
    case "GET /readyz": {
      answerJSON(response, 200, { status: "ok" });
      break;
    }

    case "GET /disposable-email-domains": {
      answer(
        response,
        200,
        "text/plain; charset=utf-8",
        `${DOMAINS.join("\n")}\n`
      );
      break;
    }

    default: {
      answer(response, 404, "text/plain", "not found");
    }
  }
}).listen(port, "127.0.0.1");
