// @vitest-environment jsdom

import path from "node:path";

import type { ComponentNamespace } from "@publira/utils/component-namespaces";
import {
  findComponentNamespaces,
  partsDeclaredAsExported,
} from "@publira/utils/component-namespaces";
import { describe, expect, it } from "vitest";

describe("compound component namespaces", () => {
  // A part is renamed only where its module exports it, so React DevTools,
  // error overlays, and stack traces keep naming the component a part belongs
  // to instead of showing `Root` and `Trigger` for every tree in the app.
  it.each(findComponentNamespaces(import.meta.dirname))(
    "%s keeps each part's declared name",
    async (file) => {
      const namespace: ComponentNamespace = await import(
        path.join(import.meta.dirname, file)
      );

      expect(partsDeclaredAsExported(namespace)).toEqual([]);
    }
  );
});
