/**
 * Success carries no copy: the mark-as-read control unmounts once the item (or
 * the unread set) is read, so a message returned here would never reach the
 * screen.
 */
export type MarkNotificationActionState =
  | { message: string; ok: false }
  | { message: ""; ok: true }
  | null;
