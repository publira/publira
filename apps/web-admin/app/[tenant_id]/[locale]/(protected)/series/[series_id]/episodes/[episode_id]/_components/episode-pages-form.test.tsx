// @vitest-environment jsdom

import { setImmediate } from "node:timers/promises";

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  act,
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import {
  EPISODE_PAGES_UPLOAD_MAX_BYTES,
  EPISODE_PAGES_UPLOAD_PATH,
} from "#lib/episode-pages-upload";
import type { EpisodePagesUploadResponse } from "#lib/episode-pages-upload";

import { EpisodePagesForm } from "./episode-pages-form";

const { mockPush, mockRefresh } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

const render = (ui: ReactNode) =>
  renderBase(ui, {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
    ),
  });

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

const upload = { current: Promise.withResolvers<Response>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  upload.current.resolve(Response.json({ message: "", ok: false }));
  upload.current = Promise.withResolvers<Response>();
  vi.unstubAllGlobals();
});

/** Answers every upload with `body`, or leaves it in flight when given none. */
const stubUpload = (body?: EpisodePagesUploadResponse, status = 200) => {
  const fetch = vi.fn((_input: string, _init: RequestInit) =>
    body
      ? Promise.resolve(Response.json(body, { status }))
      : upload.current.promise
  );

  vi.stubGlobal("fetch", fetch);

  return fetch;
};

const renderForm = async () =>
  render(
    await EpisodePagesForm({
      episodeId: "EP001-ID",
      episodeTitle: "Chapter 1",
      seriesId: "SERIES001-ID",
      seriesTitle: "Moonlit Harbor",
    })
  );

/**
 * Next.js keeps recently visited pages mounted inside a hidden `<Activity>`
 * for its router bfcache, so two episode edit pages can sit in the document
 * at the same time.
 */
const renderBothForms = async () => {
  const [first, second] = await Promise.all([
    EpisodePagesForm({
      episodeId: "EP001-ID",
      episodeTitle: "Chapter 1",
      seriesId: "SERIES001-ID",
      seriesTitle: "Moonlit Harbor",
    }),
    EpisodePagesForm({
      episodeId: "EP002-ID",
      episodeTitle: "Chapter 2",
      seriesId: "SERIES001-ID",
      seriesTitle: "Moonlit Harbor",
    }),
  ]);

  render(
    <>
      {first}
      {second}
    </>
  );
};

const fileInput = (): HTMLInputElement =>
  screen.getByLabelText<HTMLInputElement>(/Page images|ZIP file|ePub file/u);

/** The form `input` belongs to, failing the test when it is outside one. */
const formOf = (input: HTMLInputElement): HTMLFormElement => {
  if (!input.form) {
    throw new Error("the file input is not inside a form");
  }

  return input.form;
};

describe("EpisodePagesForm", () => {
  it("starts in pages mode with the file input set for images", async () => {
    const { container } = await renderForm();

    const uploadMode = container.querySelector<HTMLInputElement>(
      'input[name="upload_mode"]'
    );

    const input = fileInput();

    expect(uploadMode?.value).toBe("pages");
    expect(input.name).toBe("pages");
    expect(input.multiple).toBe(true);
    expect(input.accept.split(",")).toEqual(
      expect.arrayContaining([
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
        "image/heic",
        "image/avif",
        "image/jxl",
        ".jxl",
      ])
    );
    expect(
      screen.getByRole("button", { name: "Add page images" })
    ).toBeTruthy();
  });

  it("names the series and the episode the pages go to by their titles", async () => {
    await renderForm();

    expect(screen.getByText("Moonlit Harbor › Chapter 1")).toBeTruthy();
  });

  it("changes the input attributes and the wording when switching between ZIP and ePub", async () => {
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Use a ZIP" }));

    const fileInputAfterZip = fileInput();

    expect(fileInputAfterZip.name).toBe("archive");
    expect(fileInputAfterZip.multiple).toBe(false);
    expect(fileInputAfterZip.accept).toBe(".zip,application/zip");
    expect(screen.getByRole("button", { name: "Add a ZIP" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Use an ePub" }));

    const fileInputAfterEpub = fileInput();

    expect(fileInputAfterEpub.name).toBe("archive");
    expect(fileInputAfterEpub.accept).toBe(".epub,application/epub+zip");
    expect(screen.getByRole("button", { name: "Add an ePub" })).toBeTruthy();
  });

  it("shows the file name after a file is chosen and clears it when the mode changes", async () => {
    await renderForm();
    const input = fileInput();

    fireEvent.change(input, {
      target: {
        files: [
          new File(["a"], "page-1.png", { type: "image/png" }),
          new File(["b"], "page-2.png", { type: "image/png" }),
        ],
      },
    });

    expect(screen.getByText("page-1.png")).toBeTruthy();
    expect(screen.getByText("page-2.png")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Use a ZIP" }));

    expect(screen.queryByText("page-1.png")).toBeNull();
    expect(screen.queryByText("page-2.png")).toBeNull();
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

    const inputs = screen.getAllByLabelText<HTMLInputElement>(/Page images/u);

    expect(inputs).toHaveLength(2);
    expect(inputs.map((input) => input.name)).toEqual(["pages", "pages"]);
  });

  it("posts the form to the upload route and refreshes the screen once the pages are in", async () => {
    const fetch = stubUpload({ message: "Page images added.", ok: true });
    await renderForm();

    const input = fileInput();
    fireEvent.change(input, {
      target: {
        files: [new File(["a"], "page-1.png", { type: "image/png" })],
      },
    });
    expect(screen.getByText("page-1.png")).toBeTruthy();

    fireEvent.submit(formOf(input));

    expect(await screen.findByText("Page images added.")).toBeTruthy();
    expect(fetch).toHaveBeenCalledOnce();
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe(EPISODE_PAGES_UPLOAD_PATH);
    expect(init?.method).toBe("POST");
    const body = init?.body;

    if (!(body instanceof FormData)) {
      throw new TypeError("the upload was not sent as a form");
    }

    expect(body.get("episode_id")).toBe("EP001-ID");
    expect(body.get("series_id")).toBe("SERIES001-ID");
    expect(body.get("upload_mode")).toBe("pages");
    // jsdom posts an empty file whichever one was chosen, so the name it is
    // posted under is all there is to check.
    expect(body.get("pages")).toBeInstanceOf(File);
    expect(mockRefresh).toHaveBeenCalledOnce();
    // The upload empties the file input, and the names listed for it with it.
    expect(screen.queryByText("page-1.png")).toBeNull();
  });

  it("shows the refusal the route answers with and keeps the screen as it is", async () => {
    stubUpload({ message: "Select a ZIP (.zip) file.", ok: false }, 400);
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    expect(await screen.findByText("Select a ZIP (.zip) file.")).toBeTruthy();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows the refusal the API answered with and keeps the screen as it is", async () => {
    stubUpload({ message: "The ePub could not be parsed.", ok: false }, 422);
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    expect(
      await screen.findByText("The ePub could not be parsed.")
    ).toBeTruthy();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("reads the pages again and asks for a check when the route lost the API's answer", async () => {
    stubUpload(
      {
        message: "Could not connect to the server. Please try again later.",
        ok: false,
        outcomeUnknown: true,
      },
      422
    );
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    expect(
      await screen.findByText(
        /some of them may have been added\. Check the registered page images/u
      )
    ).toBeTruthy();
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it("goes to the login page the route names when the session was rejected", async () => {
    stubUpload(
      {
        location: "/login?next=%2Fseries&reason=session_revoked",
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      },
      401
    );
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(
        "/login?next=%2Fseries&reason=session_revoked"
      );
    });
  });

  it("holds an upload started offline and sends it once the browser is back online", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    onTestFinished(() => {
      onLine.mockRestore();
    });
    const fetch = stubUpload({ message: "Page images added.", ok: true });
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    // Held rather than failed: nothing is sent while the browser is offline.
    await waitFor(() => {
      expect(fileInput().matches(":disabled")).toBe(true);
    });
    expect(fetch).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));

    expect(await screen.findByText("Page images added.")).toBeTruthy();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("does not send an upload again once the connection drops under it, and shows what landed", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    onTestFinished(() => {
      onLine.mockRestore();
    });

    const fetch = vi.fn(() => {
      onLine.mockReturnValue(false);

      return Promise.reject(new TypeError("Failed to fetch"));
    });

    vi.stubGlobal("fetch", fetch);
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    expect(
      await screen.findByText(
        /The connection was lost while the pages were being sent/u
      )
    ).toBeTruthy();

    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    // A send held by `untilOnline()` goes out after the event, not during it.
    await act(() => setImmediate());

    expect(fetch).toHaveBeenCalledOnce();
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it("refuses an answer that is not the route's own as a failed upload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response("<html>Bad Gateway</html>", { status: 502 })
        )
      )
    );
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    expect(
      await screen.findByText(
        "Could not add the page images. Please try again later."
      )
    ).toBeTruthy();
  });

  it("states the size limit when a proxy in front refuses the body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response("<html>Request Entity Too Large</html>", {
            status: 413,
          })
        )
      )
    );
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    expect(
      await screen.findByText(/Keep each upload to 128MB or less/u)
    ).toBeTruthy();
  });

  it("refuses files over the upload limit without sending them", async () => {
    const fetch = stubUpload({ message: "Page images added.", ok: true });
    // jsdom submits an empty file in place of the ones a `change` event
    // hands the input, so the oversized file is what the form's entries yield.
    const oversized = new File(["a"], "page-1.png", { type: "image/png" });
    Object.defineProperty(oversized, "size", {
      value: EPISODE_PAGES_UPLOAD_MAX_BYTES + 1,
    });

    const values = vi
      .spyOn(FormData.prototype, "values")
      .mockImplementation(() => [oversized].values());

    onTestFinished(() => {
      values.mockRestore();
    });
    await renderForm();

    fireEvent.submit(formOf(fileInput()));

    expect(
      await screen.findByText(/Keep each upload to 128MB or less/u)
    ).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  // The Action carries the files picked when the form was submitted, so a file
  // picked or dropped while it is in flight would be listed but not uploaded.
  it("closes the file input and ignores a drop while the upload is in flight", async () => {
    stubUpload();
    await renderForm();

    const input = fileInput();
    fireEvent.change(input, {
      target: {
        files: [new File(["a"], "page-1.png", { type: "image/png" })],
      },
    });

    expect(input.matches(":disabled")).toBe(false);

    // jsdom holds a click back: the files set above never reach the list its
    // `required` check reads.
    fireEvent.submit(formOf(input));

    await waitFor(() => {
      expect(input.matches(":disabled")).toBe(true);
    });

    // jsdom has no `DataTransfer`, and its `files` setter takes nothing else,
    // so both stand in here for what a browser does with a drop.
    vi.stubGlobal(
      "DataTransfer",
      class {
        files: File[] = [];
        items = { add: (file: File) => this.files.push(file) };
      }
    );
    Object.defineProperty(input, "files", { value: null, writable: true });

    const dropZone = screen.getByText(
      "Drop images here or select files."
    ).parentElement;

    if (!dropZone) {
      throw new Error("The drop zone is missing.");
    }

    fireEvent.drop(dropZone, {
      dataTransfer: {
        files: [new File(["b"], "page-2.png", { type: "image/png" })],
      },
    });

    expect(screen.queryByText("page-2.png")).toBeNull();
  });
});
