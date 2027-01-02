import type { ReadingDirection } from "@publira/comic-viewer";

/** Which of the two neighbouring episodes a control or a key press asks for. */
export type EpisodeNeighborSide = "next" | "previous";

/** What a key press is read by, which a `KeyboardEvent` carries. */
type KeyPress = Pick<
  KeyboardEvent,
  "altKey" | "ctrlKey" | "key" | "metaKey" | "shiftKey"
>;

/**
 * The way <kbd>Page Down</kbd> and <kbd>Page Up</kbd> turn, in either reading
 * direction, or `undefined` for every other key. With a modifier they belong to
 * the browser, which switches tabs on <kbd>Ctrl</kbd>+<kbd>Page Down</kbd>.
 */
export const resolvePageKeySide = ({
  altKey,
  ctrlKey,
  key,
  metaKey,
  shiftKey,
}: KeyPress): EpisodeNeighborSide | undefined => {
  if (altKey || ctrlKey || metaKey || shiftKey) {
    return undefined;
  }

  if (key === "PageDown") {
    return "next";
  }

  return key === "PageUp" ? "previous" : undefined;
};

/**
 * The neighbouring episode a key that turns pages asks for, or `undefined` for
 * every other key.
 *
 * It is the rule the viewer turns pages by, read one step further out: the key
 * that moves the reader forward through the pages is the key that moves them
 * forward through the series, so a right-to-left episode is left by pressing
 * <kbd>ArrowLeft</kbd> past its last page. Answering for a key that reaches no
 * end of the episode is fine — the caller only has an episode to offer at the
 * ends.
 */
export const resolveNeighborSide = (
  press: KeyPress,
  readingDirection: ReadingDirection
): EpisodeNeighborSide | undefined => {
  if (press.key === "ArrowLeft") {
    return readingDirection === "rtl" ? "next" : "previous";
  }

  if (press.key === "ArrowRight") {
    return readingDirection === "rtl" ? "previous" : "next";
  }

  return resolvePageKeySide(press);
};

/** What `@publira/comic-viewer` leaves an arrow key to. */
const CONTROL_SELECTOR = [
  "a[href]",
  "audio[controls]",
  "button",
  '[contenteditable]:not([contenteditable="false"])',
  "input",
  "select",
  "summary",
  "textarea",
  "video[controls]",
  '[role="button"]',
  '[role="checkbox"]',
  '[role="combobox"]',
  '[role="link"]',
  '[role="listbox"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="textbox"]',
].join(", ");

/**
 * Whether a key press should be left alone because the reader is working a
 * control rather than the pages — the comment box the episode ends on, a link
 * in the viewer's own chrome, the page-turn buttons.
 *
 * The viewer applies the same exception to its own keyboard handling, so
 * without this a key typed into the comment form would turn the page, or move
 * the reader to another episode while leaving their draft behind.
 */
export const isControlKeyTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(CONTROL_SELECTOR) !== null;
