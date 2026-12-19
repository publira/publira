import { expect } from "@playwright/test";

export const expectContentSecurityPolicy = (
  policy: string | undefined,
  inlineScriptCount: number,
  scriptSources: readonly string[] = []
): void => {
  const directives = policy?.split("; ") ?? [];

  expect(directives).toEqual(
    expect.arrayContaining([
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ])
  );

  const scripts =
    directives
      .find((directive) => directive.startsWith("script-src "))
      ?.split(" ")
      .slice(1) ?? [];

  expect(scripts).toEqual(expect.arrayContaining(["'self'", ...scriptSources]));
  expect(
    scripts.filter((source) => /^'sha256-[A-Za-z0-9+/]{43}='$/u.test(source))
  ).toHaveLength(inlineScriptCount);
  expect(scripts).not.toContain("'unsafe-inline'");
  expect(scripts).not.toContain("'unsafe-eval'");
  expect(scripts).not.toContain("https:");
  expect(scripts).not.toContain("*");
};
