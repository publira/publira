// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import * as ActionForm from "./action-form";
import * as AutoRefresh from "./auto-refresh";
import * as Card from "./card";
import * as Chart from "./chart";
import * as Combobox from "./combobox";
import * as ConfirmDialog from "./confirm-dialog";
import * as Dialog from "./dialog";
import * as Drawer from "./drawer";
import * as EmptyState from "./empty-state";
import * as Field from "./field";
import * as FigureLine from "./figure-line";
import * as Identifier from "./identifier";
import * as LocaleSwitcher from "./locale-switcher";
import * as MultiCombobox from "./multi-combobox";
import * as PasswordInput from "./password-input";
import * as Popover from "./popover";
import * as ProviderChoice from "./provider-choice";
import * as ProviderCredential from "./provider-credential";
import * as ProviderEnabled from "./provider-enabled";
import * as SectionError from "./section-error";
import * as SectionErrorCatch from "./section-error-fallback";
import * as Table from "./table";
import * as Tabs from "./tabs";
import * as Toast from "./toast";

const namespaces = {
  ActionForm,
  AutoRefresh,
  Card,
  Chart,
  Combobox,
  ConfirmDialog,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  FigureLine,
  Identifier,
  LocaleSwitcher,
  MultiCombobox,
  PasswordInput,
  Popover,
  ProviderChoice,
  ProviderCredential,
  ProviderEnabled,
  SectionError,
  SectionErrorCatch,
  Table,
  Tabs,
  Toast,
};

// `Figure` is the part's full name as well as its key.
const fullNameKeys = new Set(["FigureLine.Figure"]);

const isFunction = (part: unknown): part is (...args: never[]) => void =>
  typeof part === "function";

describe("compound component namespaces", () => {
  it.each(Object.entries(namespaces))(
    "%s keeps each part's declared name",
    (namespace, parts) => {
      for (const [key, part] of Object.entries(parts)) {
        if (isFunction(part) && !fullNameKeys.has(`${namespace}.${key}`)) {
          expect(part.name, `${namespace}.${key}`).not.toBe(key);
        }
      }
    }
  );
});
