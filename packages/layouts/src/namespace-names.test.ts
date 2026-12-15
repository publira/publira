// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import * as ConsoleHeader from "./admin/console-header";
import * as ConsoleLayout from "./admin/console-layout";
import * as ConsolePage from "./admin/console-page";
import * as ConsoleSection from "./admin/console-section";
import * as ConsoleSidebar from "./admin/console-sidebar";
import * as ConsoleUserMenu from "./admin/console-user-menu";
import * as AuthScreen from "./auth-screen";
import * as SiteLayout from "./site-layout";

const namespaces = {
  AuthScreen,
  ConsoleHeader,
  ConsoleLayout,
  ConsolePage,
  ConsoleSection,
  ConsoleSidebar,
  ConsoleUserMenu,
  SiteLayout,
};

describe("compound component namespaces", () => {
  it.each(Object.entries(namespaces))(
    "%s keeps each part's declared name",
    (namespace, parts) => {
      for (const [key, part] of Object.entries(parts)) {
        expect(part, `${namespace}.${key}`).toBeTypeOf("function");
        expect(part.name, `${namespace}.${key}`).not.toBe(key);
      }
    }
  );
});
