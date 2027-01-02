"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import * as Field from "@publira/ui-components/field";
import { useFieldsetDisabled } from "@publira/ui-components/fieldset";
import { Input } from "@publira/ui-components/input";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ChangeEvent } from "react";
import { useFormStatus } from "react-dom";
import { z } from "zod";

import { ClientMessage } from "#components/client-message";
import {
  readFormDraft,
  removeFormDraft,
  subscribeFormDrafts,
  writeFormDraft,
} from "#lib/form-draft";

interface EpisodeTitleFieldProps {
  /** Where this operator's unsaved title for this episode and language is kept. */
  draftKey: string;
  /**
   * The title the episode holds. Seeded once per mount: the page keys the form
   * by it, so a saved change remounts the field.
   */
  initialTitle: string;
}

/**
 * A kept title, with the saved title it was typed over. Once the episode holds
 * another title — this operator's own update, which ends in a redirect rather
 * than an answer the field hears, or someone else's — the draft is dropped
 * rather than restored over a title it never saw.
 */
const titleDraftSchema = z.object({ base: z.string(), title: z.string() });

type TitleDraft = z.output<typeof titleDraftSchema>;

/** The draft stored under a key, or `null` for none or one this field cannot read. */
const parseTitleDraft = (stored: string | null): TitleDraft | null => {
  if (stored === null) {
    return null;
  }

  try {
    const parsed = titleDraftSchema.safeParse(JSON.parse(stored));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/**
 * Whether `value` is what `savedTitle` already is: the update trims the title,
 * so whitespace around the saved one is no change to keep.
 */
const isSavedAs = (value: string, savedTitle: string) =>
  value.trim() === savedTitle;

/** Whether `draft` was typed over another title than `savedTitle`, or keeps nothing. */
const isStaleDraft = (draft: TitleDraft, savedTitle: string) =>
  draft.base !== savedTitle || isSavedAs(draft.title, savedTitle);

const noDraftOnServer = () => null;

/**
 * Leaving the page loses what was typed: the browser shows its own prompt,
 * whose wording no page can set.
 */
const warnBeforeUnload = (event: BeforeUnloadEvent) => {
  event.preventDefault();
};

/**
 * The route a click would take this tab to inside the console, or `null` for a
 * click that leaves it alone or leaves the console, which `beforeunload`
 * already covers.
 */
const routeTakenBy = (event: MouseEvent): string | null => {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null;
  }

  const anchor =
    event.target instanceof Element ? event.target.closest("a[href]") : null;

  if (
    !(anchor instanceof HTMLAnchorElement) ||
    anchor.hasAttribute("download") ||
    (anchor.target !== "" && anchor.target !== "_self")
  ) {
    return null;
  }

  const url = new URL(anchor.href);

  return url.origin === window.location.origin
    ? `${url.pathname}${url.search}${url.hash}`
    : null;
};

/**
 * The title input of an episode, keeping what the operator types in the
 * browser until it is saved or discarded, so a reload or a closed tab does not
 * lose it. A kept title is put back into the field on the next visit and is
 * only ever saved by the operator submitting the form.
 */
export const EpisodeTitleField = ({
  draftKey,
  initialTitle,
}: EpisodeTitleFieldProps) => {
  const router = useRouter();
  const { pending } = useFormStatus();
  // The submission closes the fieldset too; only a fieldset closed for the
  // operator, such as a published episode held from editing, stops a draft
  // from being put back into a field they could not save from.
  const closed = useFieldsetDisabled() && !pending;

  const draft = parseTitleDraft(
    useSyncExternalStore(
      subscribeFormDrafts,
      () => readFormDraft(draftKey),
      noDraftOnServer
    )
  );

  const [typed, setTyped] = useState<string | null>(null);
  const [savedTitle, setSavedTitle] = useState(initialTitle);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);

  const isSaved = (value: string) => isSavedAs(value, savedTitle);
  const stale = draft !== null && isStaleDraft(draft, savedTitle);

  const restored = typed === null && !closed && draft !== null && !stale;

  const title = typed ?? (restored ? draft.title : savedTitle);
  const unsaved = !isSaved(title);

  // Read back from the store rather than from the last write, since another
  // tab on the same episode can replace or discard the draft meanwhile.
  const kept = draft !== null && !stale && draft.title === title;
  const unrecoverable = unsaved && !kept;

  ActionForm.useSettled((state) => {
    if (state?.ok) {
      setSavedTitle(title.trim());
      removeFormDraft(draftKey);
    }
  });

  // Only what the field finds when it mounts — such as the draft its own
  // update left before redirecting — is known to be behind the episode. A
  // draft another tab writes later is stale here only because this tab's
  // saved title is the older one, so it is left alone.
  useEffect(() => {
    const found = parseTitleDraft(readFormDraft(draftKey));

    if (found !== null && isStaleDraft(found, initialTitle)) {
      removeFormDraft(draftKey);
    }
  }, [draftKey, initialTitle]);

  // `beforeunload` covers a reload, a closed tab, and a link out of the
  // console; a link to another of its routes, such as another language's tab,
  // navigates without one, so it is held until the operator chooses.
  useEffect(() => {
    if (!unrecoverable) {
      return;
    }

    const holdNavigation = (event: MouseEvent) => {
      const route = routeTakenBy(event);

      if (route !== null) {
        event.preventDefault();
        setLeavingTo(route);
      }
    };

    window.addEventListener("beforeunload", warnBeforeUnload);
    document.addEventListener("click", holdNavigation, { capture: true });

    return () => {
      window.removeEventListener("beforeunload", warnBeforeUnload);
      document.removeEventListener("click", holdNavigation, { capture: true });
    };
  }, [unrecoverable]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.currentTarget.value;
    setTyped(next);

    if (isSaved(next)) {
      removeFormDraft(draftKey);
    } else {
      writeFormDraft(
        draftKey,
        JSON.stringify({ base: savedTitle, title: next } satisfies TitleDraft)
      );
    }
  };

  const handleLeave = () => {
    if (leavingTo !== null) {
      router.push(leavingTo);
    }
  };

  const handleLeavingOpenChange = (open: boolean) => {
    if (!open) {
      setLeavingTo(null);
    }
  };

  const handleDiscard = () => {
    removeFormDraft(draftKey);
    setTyped(savedTitle);
  };

  return (
    <>
      <Input
        name="title"
        onChange={handleChange}
        required
        type="text"
        value={title}
      />
      <Field.Description>
        <ClientMessage message="admin.series.episodes.form.title_description" />
      </Field.Description>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <Field.Description aria-live="polite">
          <EpisodeTitleState
            pending={pending}
            restored={restored}
            savedTitle={savedTitle}
            unrecoverable={unrecoverable}
            unsaved={unsaved}
          />
        </Field.Description>
        {unsaved && !pending ? (
          <Button
            onClick={handleDiscard}
            size="sm"
            type="button"
            variant="ghost"
          >
            <ClientMessage message="admin.series.episodes.rename.discard" />
          </Button>
        ) : null}
      </div>
      <Dialog.Root
        onOpenChange={handleLeavingOpenChange}
        open={leavingTo !== null}
      >
        <Dialog.Portal>
          <Dialog.Backdrop />
          <Dialog.Viewport>
            <Dialog.Popup>
              <Dialog.Header>
                <Dialog.Title>
                  <ClientMessage message="admin.series.episodes.rename.leave_title" />
                </Dialog.Title>
                <Dialog.Description className="text-sm text-muted-foreground">
                  <ClientMessage message="admin.series.episodes.rename.leave_description" />
                </Dialog.Description>
              </Dialog.Header>
              <Dialog.Footer>
                <Dialog.Close
                  render={
                    <Button type="button" variant="outline">
                      <ClientMessage message="admin.common.cancel" />
                    </Button>
                  }
                />
                <Dialog.Close
                  onClick={handleLeave}
                  render={
                    <Button type="button" variant="destructive">
                      <ClientMessage message="admin.series.episodes.rename.leave_confirm" />
                    </Button>
                  }
                />
              </Dialog.Footer>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
};

const EpisodeTitleState = ({
  pending,
  restored,
  savedTitle,
  unrecoverable,
  unsaved,
}: {
  pending: boolean;
  restored: boolean;
  savedTitle: string;
  unrecoverable: boolean;
  unsaved: boolean;
}) => {
  if (pending) {
    return <ClientMessage message="admin.series.episodes.updating" />;
  }

  if (unrecoverable) {
    return (
      <ClientMessage message="admin.series.episodes.rename.unsaved_not_kept" />
    );
  }

  if (restored && unsaved) {
    return <ClientMessage message="admin.series.episodes.rename.restored" />;
  }

  if (unsaved) {
    return <ClientMessage message="admin.series.episodes.rename.unsaved" />;
  }

  // A language the episode has no title in yet has nothing saved to report.
  return savedTitle ? (
    <ClientMessage message="admin.series.episodes.rename.saved" />
  ) : null;
};
