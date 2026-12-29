// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { InstantInput } from "./instant-input";

const posted = (form: HTMLFormElement, name: string) =>
  new FormData(form).get(name);

const formIn = (container: HTMLElement): HTMLFormElement => {
  const form = container.querySelector("form");

  if (!form) {
    throw new Error("the form is not on screen");
  }

  return form;
};

/** The field an editor types the wall clock into. */
const wallClock = (form: HTMLFormElement): Element => {
  const input = form.querySelector("input[name='publish_at_local']");

  if (!input) {
    throw new Error("the wall clock field is not on screen");
  }

  return input;
};

afterEach(() => {
  cleanup();
});

describe("InstantInput", () => {
  it("posts the wall clock as an instant in the time zone on screen", () => {
    const { container } = render(
      <form>
        <InstantInput name="publish_at" timeZone="America/Los_Angeles" />
      </form>
    );

    const form = formIn(container);

    fireEvent.change(wallClock(form), {
      target: { value: "2099-06-01T10:00" },
    });

    // PDT (UTC-7) in June — 10:00 in Los Angeles is 17:00Z.
    expect(posted(form, "publish_at")).toBe("2099-06-01T17:00:00Z");
  });

  it.each([
    // 02:30 does not exist on the 8th: the clocks go from 02:00 to 03:00.
    [
      "an hour later for a wall clock the clocks skip",
      "2026-03-08T02:30",
      "2026-03-08T07:30:00Z",
    ],
    // 01:30 comes twice on the 1st, at UTC-4 and again at UTC-5.
    [
      "the first of the two a repeated wall clock names",
      "2026-11-01T01:30",
      "2026-11-01T05:30:00Z",
    ],
  ])("posts %s", (_name, value, instant) => {
    const { container } = render(
      <form>
        <InstantInput name="publish_at" timeZone="America/New_York" />
      </form>
    );

    const form = formIn(container);

    fireEvent.change(wallClock(form), { target: { value } });

    expect(posted(form, "publish_at")).toBe(instant);
  });

  it("keeps a stored instant that is the second of a repeated wall clock while it is untouched", () => {
    const { container } = render(
      <form>
        <InstantInput
          initialValue="2026-11-01T06:30:00Z"
          name="publish_at"
          timeZone="America/New_York"
        />
      </form>
    );

    const form = formIn(container);

    expect(posted(form, "publish_at_local")).toBe("2026-11-01T01:30");
    expect(posted(form, "publish_at")).toBe("2026-11-01T06:30:00Z");
  });

  it("opens on the stored instant as a wall clock in that zone", () => {
    const { container } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="America/Los_Angeles"
        />
      </form>
    );

    const form = formIn(container);

    expect(posted(form, "publish_at_local")).toBe("2099-06-01T10:00");
    expect(posted(form, "publish_at")).toBe("2099-06-01T17:00:00Z");
  });

  it("keeps the seconds of a stored instant while its wall clock is untouched", () => {
    const { container } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:30Z"
          name="publish_at"
          timeZone="UTC"
        />
      </form>
    );

    const form = formIn(container);

    expect(posted(form, "publish_at_local")).toBe("2099-06-01T17:00");
    expect(posted(form, "publish_at")).toBe("2099-06-01T17:00:30Z");

    fireEvent.change(wallClock(form), {
      target: { value: "2099-06-01T18:00" },
    });

    expect(posted(form, "publish_at")).toBe("2099-06-01T18:00:00Z");
  });

  it("posts an empty instant for an empty wall clock", () => {
    const { container } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="UTC"
        />
      </form>
    );

    const form = formIn(container);

    fireEvent.change(wallClock(form), { target: { value: "" } });

    expect(posted(form, "publish_at")).toBe("");
  });

  it("closes the wall clock and keeps the stored instant without the tenant zone", () => {
    const { container } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone={null}
        />
      </form>
    );

    const form = formIn(container);

    expect(wallClock(form)).toHaveProperty("value", "");
    expect(wallClock(form)).toHaveProperty("disabled", true);
    expect(posted(form, "publish_at")).toBe("2099-06-01T17:00:00Z");
  });

  // The series form is keyed by the series alone, so the same field sees the
  // zone arrive in a later render of the screen.
  it("opens on the stored instant once the tenant zone can be read again", () => {
    const { container, rerender } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone={null}
        />
      </form>
    );

    rerender(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="America/Los_Angeles"
        />
      </form>
    );

    const form = formIn(container);

    expect(wallClock(form)).toHaveProperty("value", "2099-06-01T10:00");
    expect(wallClock(form)).toHaveProperty("disabled", false);
    expect(posted(form, "publish_at")).toBe("2099-06-01T17:00:00Z");
  });
  it("posts the stored instant untouched after a render brings another zone", () => {
    const { container, rerender } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="America/Los_Angeles"
        />
      </form>
    );

    rerender(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="Asia/Tokyo"
        />
      </form>
    );

    const form = formIn(container);

    // JST (UTC+9) — 17:00Z is 02:00 the next day in Tokyo.
    expect(wallClock(form)).toHaveProperty("value", "2099-06-02T02:00");
    expect(posted(form, "publish_at")).toBe("2099-06-01T17:00:00Z");
  });

  it("opens on the instant a later render brings as the stored one", () => {
    const { container, rerender } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="UTC"
        />
      </form>
    );

    const form = formIn(container);

    fireEvent.change(wallClock(form), {
      target: { value: "2099-06-01T18:00" },
    });

    rerender(
      <form>
        <InstantInput
          initialValue="2099-07-01T09:00:30Z"
          name="publish_at"
          timeZone="UTC"
        />
      </form>
    );

    expect(wallClock(form)).toHaveProperty("value", "2099-07-01T09:00");
    expect(posted(form, "publish_at")).toBe("2099-07-01T09:00:30Z");
  });

  it("keeps a typed wall clock through a render with the same stored instant and zone", () => {
    const { container, rerender } = render(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="UTC"
        />
      </form>
    );

    const form = formIn(container);

    fireEvent.change(wallClock(form), {
      target: { value: "2099-06-01T18:00" },
    });

    rerender(
      <form>
        <InstantInput
          initialValue="2099-06-01T17:00:00Z"
          name="publish_at"
          timeZone="UTC"
        />
      </form>
    );

    expect(wallClock(form)).toHaveProperty("value", "2099-06-01T18:00");
    expect(posted(form, "publish_at")).toBe("2099-06-01T18:00:00Z");
  });
});
