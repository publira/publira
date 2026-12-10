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
});
