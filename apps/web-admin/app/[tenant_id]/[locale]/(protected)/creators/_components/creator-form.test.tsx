// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import type { CreatorListItem } from "../creator-types";
import { CreatorForm } from "./creator-form";

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

const action = () => Promise.resolve(null);

const render = (ui: ReactNode) =>
  renderBase(ui, {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
    ),
  });

const renderForm = async (
  props: Omit<Parameters<typeof CreatorForm>[0], "tenantId">
) => render(await CreatorForm({ ...props, tenantId: "TENANT001" }));

const creator: CreatorListItem = {
  iconImageFileSizeBytes: 0n,
  iconImageUpdatedAt: "",
  iconImageUrl: "",
  id: "creator-1",
  name: "Existing Creator",
  profileText: "Creator profile",
  publicId: "CREATOR001",
};

/**
 * Next.js keeps recently visited pages mounted inside a hidden `<Activity>`
 * for its router bfcache, so the create form and the edit form are in the
 * document at the same time.
 */
const renderBothForms = async () => {
  const [createForm, updateForm] = await Promise.all([
    CreatorForm({ action, mode: "create", tenantId: "TENANT001" }),
    CreatorForm({
      action,
      initialCreator: creator,
      mode: "update",
      tenantId: "TENANT001",
    }),
  ]);

  render(
    <>
      {createForm}
      {updateForm}
    </>
  );
};

const save = { current: Promise.withResolvers<ActionForm.State>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the ids unique when it is mounted twice", async () => {
  await renderBothForms();

  const ids = [...document.querySelectorAll("[id]")].map(
    (element) => element.id
  );

  expect(ids.length).toBeGreaterThan(0);
  expect(ids).toHaveLength(new Set(ids).size);
});

it("points each label at its own input when it is mounted twice", async () => {
  await renderBothForms();

  const names = screen.getAllByLabelText<HTMLInputElement>(/^Name/u);

  expect(names).toHaveLength(2);
  expect(names.map((input) => input.value)).toEqual(["", creator.name]);
});

const iconFileInput = (container: HTMLElement) => {
  const fileInput =
    container.querySelector<HTMLInputElement>('input[type="file"]');

  if (!fileInput) {
    throw new Error("the form has no icon file input");
  }

  return fileInput;
};

/** Picks an icon file and reports its size the way a browser would. */
const pickIcon = (container: HTMLElement, width: number, height: number) => {
  fireEvent.change(iconFileInput(container), {
    target: { files: [new File(["x"], "icon.jpg", { type: "image/jpeg" })] },
  });

  // jsdom decodes nothing, so the frame has no dimensions to derive itself
  // from until the image reports them.
  const framed = screen.getByAltText("The image being framed");
  Object.defineProperty(framed, "naturalWidth", { value: width });
  Object.defineProperty(framed, "naturalHeight", { value: height });
  fireEvent.load(framed);
};

it("frames a picked icon at the centre square the API would have cut", async () => {
  const createObjectURL = vi.fn(() => "blob:picked-file");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

  const { container } = await renderForm({
    action,
    initialCreator: creator,
    mode: "update",
  });

  // Nothing has been decoded yet, so the upload states no rectangle and the
  // API takes the cut from the centre as it always has.
  expect(container.querySelector('input[name="crop"]')).toBeNull();

  pickIcon(container, 600, 400);

  // The centre square of a 600x400 file, which is exactly what an upload
  // carrying no rectangle delivers.
  expect(
    container.querySelector<HTMLInputElement>('input[name="crop"]')?.value
  ).toBe("100,0,400,400");
});

it("previews the framed square rather than the whole picked file", async () => {
  const createObjectURL = vi.fn(() => "blob:picked-file");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

  const { container } = await renderForm({
    action,
    initialCreator: creator,
    mode: "update",
  });

  pickIcon(container, 600, 400);

  const preview = container.querySelector<HTMLImageElement>(
    'img[alt="The selected image, framed as the icon will be cut"]'
  );

  // The file is 400 tall and the square keeps all of that height, so the
  // preview shows it at its own height, shifted left by the part beside it.
  expect(preview?.style.height).toBe("100%");
  expect(preview?.style.left).toBe(`${(-100 / 400) * 100}%`);
});

// A native control its `<fieldset>` closes keeps `disabled` false and matches
// `:disabled` instead, and the removal checkbox is a Base UI one that says so
// with `aria-disabled`.
const isClosed = (element: HTMLElement) =>
  element.matches(":disabled") ||
  element.getAttribute("aria-disabled") === "true";

const submittedControls = () => [
  screen.getByRole("textbox", { name: /Name/u }),
  screen.getByRole("textbox", { name: "Profile" }),
  screen.getByLabelText("Author icon image"),
  screen.getByRole("checkbox", { name: "Remove the current icon image" }),
];

// The Action carries what the fields held when the form was submitted, so a
// change made while it is in flight would sit in the form unsaved.
it("closes every field while the save is in flight", async () => {
  await renderForm({
    action: () => save.current.promise,
    initialCreator: {
      ...creator,
      iconImageUpdatedAt: "2030-01-01T00:00:00Z",
      iconImageUrl: "https://cdn.example.com/creators/CREATOR001/icon.webp",
    },
    mode: "update",
  });

  for (const control of submittedControls()) {
    expect(isClosed(control)).toBe(false);
  }

  fireEvent.click(screen.getByRole("button", { name: "Update author" }));

  await waitFor(() => {
    for (const control of submittedControls()) {
      expect(isClosed(control)).toBe(true);
    }
  });
});

it("posts the icon under the field its Action reads", async () => {
  const { container } = await renderForm({ action, mode: "create" });
  const { form } = iconFileInput(container);

  if (!form) {
    throw new Error("the icon file input belongs to no form");
  }

  // jsdom posts an empty file whichever one was chosen, so the name it is
  // posted under is all there is to check.
  expect(new FormData(form).get("icon_image")).toBeInstanceOf(File);
});

it("posts the removal of the saved icon while its box is ticked", async () => {
  await renderForm({
    action,
    initialCreator: {
      ...creator,
      iconImageUpdatedAt: "2030-01-01T00:00:00Z",
      iconImageUrl: "https://cdn.example.com/creators/CREATOR001/icon.webp",
    },
    mode: "update",
  });

  const { form } = screen.getByRole<HTMLButtonElement>("button", {
    name: "Update author",
  });

  if (!form) {
    throw new Error("the update button belongs to no form");
  }

  expect(new FormData(form).get("clear_icon_image")).toBe("0");

  fireEvent.click(
    screen.getByRole("checkbox", { name: "Remove the current icon image" })
  );

  expect(new FormData(form).get("clear_icon_image")).toBe("1");
});

const creatorWithIcon: CreatorListItem = {
  ...creator,
  iconImageUpdatedAt: "2030-01-01T00:00:00Z",
  iconImageUrl: "https://cdn.example.com/creators/CREATOR001/icon.webp",
};

const updateForm = () => {
  const { form } = screen.getByRole<HTMLButtonElement>("button", {
    name: "Update author",
  });

  if (!form) {
    throw new Error("the update button belongs to no form");
  }

  return form;
};

const removalBox = () =>
  screen.getByRole("checkbox", { name: "Remove the current icon image" });

const framedPreview = () =>
  screen.queryByAltText("The selected image, framed as the icon will be cut");

// `UpdateCreator` refuses a new icon sent together with the removal, so the
// form never holds both.
it("unticks the removal when a file is picked after it", async () => {
  // The saved icon goes through next/image, which needs `URL` itself, so only
  // the object URL methods are replaced.
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picked-file");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue();

  const { container } = await renderForm({
    action,
    initialCreator: creatorWithIcon,
    mode: "update",
  });

  fireEvent.click(removalBox());
  expect(new FormData(updateForm()).get("clear_icon_image")).toBe("1");

  pickIcon(container, 600, 400);
  // The frame opens over the form as a picked file's does; closing it keeps
  // the frame it starts at.
  fireEvent.keyDown(document, { key: "Escape" });

  expect(removalBox().getAttribute("aria-checked")).toBe("false");
  expect(new FormData(updateForm()).get("clear_icon_image")).toBe("0");
  expect(framedPreview()).not.toBeNull();
});

it("discards a picked file when the removal is ticked after it", async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picked-file");
  const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockReturnValue();

  const { container } = await renderForm({
    action,
    initialCreator: creatorWithIcon,
    mode: "update",
  });

  pickIcon(container, 600, 400);

  // jsdom keeps the files `fireEvent` hands an input apart from its value, so
  // the input is given the browser's rule: emptying the value empties the list.
  const fileInput = iconFileInput(container);
  Object.defineProperty(fileInput, "value", {
    configurable: true,
    get: () => (fileInput.files?.length ? "C:\\fakepath\\icon.jpg" : ""),
    set: (value: string) => {
      if (value === "") {
        Object.defineProperty(fileInput, "files", { value: [] });
      }
    },
  });

  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(removalBox());

  expect(new FormData(updateForm()).get("clear_icon_image")).toBe("1");
  expect(fileInput.files).toHaveLength(0);
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:picked-file");
  expect(framedPreview()).toBeNull();
  expect(container.querySelector('input[name="crop"]')).toBeNull();
});
