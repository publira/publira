import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteConfirmedRecord } from "./confirmed-deletion";

const { mockWithAdminSessionReauth } = vi.hoisted(() => ({
  mockWithAdminSessionReauth: vi.fn(<Result>(run: () => Promise<Result>) =>
    run()
  ),
}));

vi.mock("#lib/auth-session", () => ({
  withAdminSessionReauth: mockWithAdminSessionReauth,
}));

type Input = Parameters<typeof deleteConfirmedRecord<"series">>[0];

const read = vi.fn<Input["read"]>();
const remove = vi.fn<Input["remove"]>();

const confirmDeletion = (nameConfirmation: string) =>
  deleteConfirmedRecord({
    id: "record-1",
    idMismatchMessage: "Another record.",
    nameMismatchMessage: "Another name.",
    nameConfirmation,
    read,
    remove,
  });

describe("deleteConfirmedRecord", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    read.mockResolvedValue({
      ok: true,
      target: { id: "record-1", name: "Harbor Press" },
    });
    remove.mockResolvedValue({ ok: true });
  });

  it("deletes the record whose name was typed", async () => {
    await expect(confirmDeletion("Harbor Press")).resolves.toBeNull();

    expect(mockWithAdminSessionReauth).toHaveBeenCalledWith(remove);
    expect(remove).toHaveBeenCalledOnce();
  });

  it.each(["", "Harbor Press ", "harbor press"])(
    "refuses %j, which is not the name as it is stored",
    async (typed) => {
      await expect(confirmDeletion(typed)).resolves.toEqual({
        message: "Another name.",
        ok: false,
      });
      expect(remove).not.toHaveBeenCalled();
    }
  );

  it("refuses a record that is not the one the form named", async () => {
    read.mockResolvedValueOnce({
      ok: true,
      target: { id: "record-2", name: "Harbor Press" },
    });

    await expect(confirmDeletion("Harbor Press")).resolves.toEqual({
      message: "Another record.",
      ok: false,
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it("answers why the record could not be read", async () => {
    read.mockResolvedValueOnce({ message: "Already deleted.", ok: false });

    await expect(confirmDeletion("Harbor Press")).resolves.toEqual({
      message: "Already deleted.",
      ok: false,
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it("answers the API's refusal with what still refers to the record", async () => {
    const refusal = {
      message: "A series is filed under it.",
      ok: false,
      reference: "series",
    } as const;

    remove.mockResolvedValueOnce(refusal);

    await expect(confirmDeletion("Harbor Press")).resolves.toEqual(refusal);
  });
});
