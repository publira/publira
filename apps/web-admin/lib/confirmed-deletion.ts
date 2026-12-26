import { withAdminSessionReauth } from "#lib/auth-session";

/** The stored record a deletion names, as the deletion reads it again. */
interface DeletionTarget {
  id: string;
  /** What the operator has to have typed to delete the record. */
  name: string;
}

interface DeletionRefusal<Reference extends string> {
  message: string;
  ok: false;
  /** What still refers to the record, when the API's refusal names it. */
  reference?: Reference;
}

interface ConfirmedDeletionInput<Reference extends string> {
  /** The id the form was submitted with. */
  id: string;
  /** What to answer when `id` is not the id of the record that was read. */
  idMismatchMessage: string;
  nameConfirmation: string;
  /** What to answer when `nameConfirmation` is not the record's name. */
  nameMismatchMessage: string;
  /** Reads the record as it is stored now, or answers why it cannot be. */
  read: () => Promise<
    { ok: false; message: string } | { ok: true; target: DeletionTarget }
  >;
  remove: () => Promise<DeletionRefusal<Reference> | { ok: true }>;
}

/**
 * Deletes a record once the name typed to confirm it is the name it has now,
 * and answers `null`, or the refusal to show in the dialog. The dialog
 * compares the name too, but with the one the screen was rendered with, which
 * a rename since then has replaced.
 *
 * The Action checks the tenant with `verifyAdminSession` before it calls this,
 * because `read` may answer for any tenant.
 */
export const deleteConfirmedRecord = async <Reference extends string>({
  id,
  idMismatchMessage,
  nameConfirmation,
  nameMismatchMessage,
  read,
  remove,
}: ConfirmedDeletionInput<Reference>): Promise<DeletionRefusal<Reference> | null> => {
  const result = await read();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  if (result.target.id !== id) {
    return { message: idMismatchMessage, ok: false };
  }

  // Compared as it was typed, as the dialog compares it.
  if (nameConfirmation !== result.target.name) {
    return { message: nameMismatchMessage, ok: false };
  }

  const removal = await withAdminSessionReauth(remove);

  return removal.ok
    ? null
    : {
        message: removal.message,
        ok: false,
        reference: removal.reference,
      };
};
