"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { useFieldsetDisabled } from "@publira/ui-components/fieldset";
import { Input } from "@publira/ui-components/input";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ChangeEvent } from "react";
import { useFormStatus } from "react-dom";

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

const noDraftOnServer = () => null;

/**
 * Leaving the page loses what was typed: the browser shows its own prompt,
 * whose wording no page can set.
 */
const warnBeforeUnload = (event: BeforeUnloadEvent) => {
  event.preventDefault();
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
  const { pending } = useFormStatus();
  // The submission closes the fieldset too; only a fieldset closed for the
  // operator, such as a published episode held from editing, stops a draft
  // from being put back into a field they could not save from.
  const closed = useFieldsetDisabled() && !pending;

  const storedDraft = useSyncExternalStore(
    subscribeFormDrafts,
    () => readFormDraft(draftKey),
    noDraftOnServer
  );

  const [typed, setTyped] = useState<string | null>(null);
  const [savedTitle, setSavedTitle] = useState(initialTitle);
  const [kept, setKept] = useState(true);

  const restored =
    typed === null &&
    !closed &&
    storedDraft !== null &&
    storedDraft !== savedTitle;

  const title = typed ?? (restored ? storedDraft : savedTitle);
  const unsaved = title !== savedTitle;
  const unrecoverable = unsaved && !kept;

  ActionForm.useSettled((state) => {
    if (state?.ok) {
      setSavedTitle(title);
      removeFormDraft(draftKey);
    }
  });

  useEffect(() => {
    if (!unrecoverable) {
      return;
    }

    window.addEventListener("beforeunload", warnBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", warnBeforeUnload);
    };
  }, [unrecoverable]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.currentTarget.value;
    setTyped(next);

    if (next === savedTitle) {
      removeFormDraft(draftKey);
      setKept(true);
    } else {
      setKept(writeFormDraft(draftKey, next));
    }
  };

  const handleDiscard = () => {
    removeFormDraft(draftKey);
    setTyped(savedTitle);
    setKept(true);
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

  if (restored) {
    return <ClientMessage message="admin.series.episodes.rename.restored" />;
  }

  if (unrecoverable) {
    return (
      <ClientMessage message="admin.series.episodes.rename.unsaved_not_kept" />
    );
  }

  if (unsaved) {
    return <ClientMessage message="admin.series.episodes.rename.unsaved" />;
  }

  // A language the episode has no title in yet has nothing saved to report.
  return savedTitle ? (
    <ClientMessage message="admin.series.episodes.rename.saved" />
  ) : null;
};
