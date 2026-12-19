import { createHash } from "node:crypto";

const DOCUMENT_CONTENT_SECURITY_POLICY = [
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const contentSecurityPolicy = ({
  inlineScripts,
  scriptSources = [],
}: {
  inlineScripts: readonly string[];
  scriptSources?: readonly string[];
}): string => {
  // Next.js emits an inline HMR bootstrap and uses eval in development.
  const scriptAuthorization =
    process.env.NODE_ENV === "development"
      ? ["'unsafe-inline'", "'unsafe-eval'"]
      : inlineScripts.map(
          (script) =>
            `'sha256-${createHash("sha256").update(script).digest("base64")}'`
        );

  const sources = ["'self'", ...scriptSources, ...scriptAuthorization];

  return `script-src ${sources.join(" ")}; ${DOCUMENT_CONTENT_SECURITY_POLICY}`;
};
