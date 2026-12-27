import { validationErrorMessage } from "@publira/utils/field-errors";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { refusedField, refusedForm } from "./refused-form";

const fields = {
  endsAt: { kind: "value", name: "ends_at" },
  id: { kind: "value", name: "record_id" },
  title: "value",
} as const;

const schema = z.object({
  endsAt: z.string().min(1, "Enter an end."),
  id: z.string().min(1, "The record is missing."),
  title: z.string().min(1, "Enter a title."),
});

const refuse = <T>(refused: z.ZodType<T>, input: Record<string, string>) => {
  const parsed = refused.safeParse(input);

  if (parsed.success) {
    throw new Error("expected the schema to refuse this input");
  }

  return refusedForm(parsed.error, fields, { hidden: ["id"], locale: "en" });
};

describe("refusedForm", () => {
  it("puts each message under the name the form posts the field by", () => {
    expect(refuse(schema, { endsAt: "", id: "1", title: "" })).toEqual({
      fieldErrors: { ends_at: "Enter an end.", title: "Enter a title." },
      message: validationErrorMessage("en"),
      ok: false,
    });
  });

  it("says what is wrong with a hidden field in the form's message", () => {
    expect(refuse(schema, { endsAt: "1", id: "", title: "" }).message).toBe(
      "The record is missing."
    );
  });

  it("says a rule no single field broke in the form's message", () => {
    const result = refuse(
      schema.refine(() => false, "Fill in one or the other."),
      { endsAt: "1", id: "1", title: "1" }
    );

    expect(result).toEqual({
      fieldErrors: {},
      message: "Fill in one or the other.",
      ok: false,
    });
  });
});

describe("refusedField", () => {
  it("answers for the one field", () => {
    expect(refusedField("ends_at", "Enter a later end.", "en")).toEqual({
      fieldErrors: { ends_at: "Enter a later end." },
      message: validationErrorMessage("en"),
      ok: false,
    });
  });
});
