import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  findComponentNamespaces,
  partsDeclaredAsExported,
} from "./component-namespaces";

const Root = () => null;
const DialogRoot = () => null;
const DialogTitle = () => null;
const useSettled = () => null;

describe("findComponentNamespaces", () => {
  let directory: string;

  const write = (file: string, source: string) => {
    const target = path.join(directory, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, source);
  };

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "component-namespaces-"));
  });

  afterEach(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  it("finds a renamed root in a route's components and in the shared ones", () => {
    write(
      "app/[locale]/(protected)/_components/smtp-test.tsx",
      "export {\n  SmtpTestResult as Result,\n  SmtpTestRoot as Root,\n};\n"
    );
    write("components/group-nav.tsx", "export { GroupNav as Root };\n");

    expect(findComponentNamespaces(directory)).toEqual([
      "app/[locale]/(protected)/_components/smtp-test.tsx",
      "components/group-nav.tsx",
    ]);
  });

  it.each([
    "const Root = () => null;\nexport { Root };\n",
    "export const Root = () => null;\n",
    "export function Root() {\n  return null;\n}\n",
    "export async function Root() {\n  return null;\n}\n",
  ])("finds a root declared as Root: %j", (source) => {
    write("components/dialog.tsx", source);

    expect(findComponentNamespaces(directory)).toEqual([
      "components/dialog.tsx",
    ]);
  });

  it("leaves out tests, modules without a root, and other directories", () => {
    write("components/dialog.test.tsx", "export { Dialog as Root };\n");
    write("components/dialog.testing.tsx", "export { Dialog as Root };\n");
    write(
      "components/button.tsx",
      'import * as Dialog from "./dialog";\nexport const Button = () => <Dialog.Root />;\nexport { RootLayout };\n'
    );
    write("lib/dialog.tsx", "export { Dialog as Root };\n");

    expect(findComponentNamespaces(directory)).toEqual([]);
  });
});

describe("partsDeclaredAsExported", () => {
  it("names the parts that carry only their exported name", () => {
    expect(partsDeclaredAsExported({ Root, Title: DialogTitle })).toEqual([
      "Root",
    ]);
  });

  it("accepts hooks, helpers, and exports that are not functions", () => {
    expect(
      partsDeclaredAsExported({ Root: DialogRoot, SIZE: 1, useSettled })
    ).toEqual([]);
  });
});
