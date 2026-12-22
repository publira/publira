// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActorFilterSelect } from "./actor-filter-select";

vi.mock("@publira/ui-components/select", () => ({
  // One native select stands in for the Base UI one, which renders its
  // choice only once its popup has opened.
  Select: ({
    "aria-label": ariaLabel,
    defaultValue,
    items,
    name,
    onValueChange,
  }: {
    "aria-label": string;
    defaultValue?: string;
    items: readonly { label: ReactNode; value: string }[];
    name: string;
    onValueChange: (value: string) => void;
  }) => (
    <select
      aria-label={ariaLabel}
      defaultValue={defaultValue}
      name={name}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));

const OPERATOR_A = "018f0f90-0002-7000-8000-00000000b001";
const OPERATOR_B = "018f0f90-0002-7000-8000-00000000b002";

const operators = [
  { id: OPERATOR_A, label: "Operator A", publicId: "operator_a" },
  { id: OPERATOR_B, label: "Operator B", publicId: "operator_b" },
];

const submitted = (container: HTMLElement) => {
  const form = container.querySelector("form");

  return form ? Object.fromEntries(new FormData(form).entries()) : {};
};

afterEach(() => {
  cleanup();
});

describe("ActorFilterSelect", () => {
  it("submits the chosen operator's public ID beside its key", () => {
    const { container, getByLabelText } = render(
      <form>
        <ActorFilterSelect
          aria-label="Actor"
          allActorsLabel="All actors"
          defaultActorId={OPERATOR_A}
          operators={operators}
        />
      </form>
    );

    expect(submitted(container)).toEqual({
      actor_user_id: OPERATOR_A,
      actor_user_public_id: "operator_a",
    });

    fireEvent.change(getByLabelText("Actor"), {
      target: { value: OPERATOR_B },
    });

    expect(submitted(container)).toEqual({
      actor_user_id: OPERATOR_B,
      actor_user_public_id: "operator_b",
    });
  });

  it("drops the actor filter alone when All actors is chosen", () => {
    const { container, getByLabelText } = render(
      <form>
        <ActorFilterSelect
          aria-label="Actor"
          allActorsLabel="All actors"
          defaultActorId={OPERATOR_A}
          operators={operators}
        />
      </form>
    );

    fireEvent.change(getByLabelText("Actor"), { target: { value: "" } });

    expect(submitted(container)).toEqual({ actor_user_id: "" });
  });

  it("submits no public ID while no operator is chosen", () => {
    const { container } = render(
      <form>
        <ActorFilterSelect
          aria-label="Actor"
          allActorsLabel="All actors"
          defaultActorId=""
          operators={operators}
        />
      </form>
    );

    expect(submitted(container)).toEqual({ actor_user_id: "" });
  });
});
