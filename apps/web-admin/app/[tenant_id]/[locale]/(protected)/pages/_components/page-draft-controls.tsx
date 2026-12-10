"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Badge } from "@publira/ui-components/badge";
import { Button } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import { Select } from "@publira/ui-components/select";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import {
  createContext,
  use,
  useMemo,
  useOptimistic,
  useRef,
  useState,
} from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import { ClientMessage, useClientMessages } from "#components/client-message";
import type { PageVersionItem } from "#lib/page";

import { buildVersionDiff } from "../_lib/version-diff";
import type {
  PageFormState,
  PageVersionListItem,
  ReadPageVersionAction,
} from "../page-types";
import { MarkdownEditor } from "./markdown-editor";

/**
 * The body the editor starts from, and the number of the load that put it
 * there: the number keys the editor, so each load starts it over.
 */
interface LoadedBody {
  content: string;
  loads: number;
}

/**
 * Where a body was asked for, so a failure to read it is shown there: the
 * editor, or one side of the comparison. Each side has its own, since both of
 * its bodies are needed at once.
 */
type BodyReader = "compareFrom" | "compareTo" | "load";

interface PageDraftContextValue {
  bodies: Readonly<Record<string, string>>;
  compareVersionId: string;
  loadedBody: LoadedBody;
  onCompareVersionChange: (versionId: string) => void;
  onLoadVersion: (versionId: string) => void;
  onSaveStart: () => void;
  onSelectedVersionChange: (versionId: string) => void;
  publishedVersionId: string;
  readErrors: Partial<Record<BodyReader, string>>;
  reading: boolean;
  saving: boolean;
  selectedVersionId: string;
  versions: PageVersionListItem[];
}

const PageDraftContext = createContext<PageDraftContextValue | null>(null);

const usePageDraft = () => {
  const context = use(PageDraftContext);

  if (!context) {
    throw new Error("PageDraft slots must be rendered inside PageDraft.");
  }

  return context;
};

const oneMore = (count: number) => count + 1;
const oneFewer = (count: number) => count - 1;

/** Counts `read` in `setPending` for as long as it has not settled. */
const countWhileReading = async <T,>(
  read: Promise<T>,
  setPending: Dispatch<SetStateAction<number>>
): Promise<T> => {
  setPending(oneMore);

  try {
    return await read;
  } finally {
    setPending(oneFewer);
  }
};

/**
 * What the comparison offers, newest first, each once: the newest version, the
 * versions chosen so far, which stay when the history moves to another page,
 * and the page of the history shown.
 */
const comparableVersions = (
  latestVersion: PageVersionItem | null,
  chosen: Readonly<Record<string, PageVersionListItem>>,
  versions: PageVersionListItem[]
): PageVersionListItem[] => {
  const byId = new Map<string, PageVersionListItem>();

  for (const version of [
    ...(latestVersion ? [latestVersion] : []),
    ...Object.values(chosen),
    ...versions,
  ]) {
    byId.set(version.id, version);
  }

  return [...byId.values()].toSorted(
    (a, b) => b.versionNumber - a.versionNumber
  );
};

/**
 * The body being edited and the two versions being compared. Loading a version
 * writes both, so they sit together above the form and the version list.
 *
 * Only the newest version's body comes with the screen. Any other is read when
 * it is loaded or compared, and kept, since a version's body never changes.
 */
const PageDraft = ({
  children,
  latestVersion,
  pageId,
  publishedVersionId,
  readVersionAction,
  tenantId,
  translationLocale,
  versions,
}: {
  children: ReactNode;
  /** The version the editor starts from, with its body; `null` before the first. */
  latestVersion: PageVersionItem | null;
  pageId: string;
  publishedVersionId: string;
  readVersionAction: ReadPageVersionAction;
  tenantId: string;
  translationLocale: string;
  /** The page of history shown, newest first, as the API lists them. */
  versions: PageVersionListItem[];
}) => {
  const [bodies, setBodies] = useState<Readonly<Record<string, string>>>(() =>
    latestVersion ? { [latestVersion.id]: latestVersion.contentMarkdown } : {}
  );

  const [loadedBody, setLoadedBody] = useState<LoadedBody>(() => ({
    content: latestVersion?.contentMarkdown ?? "",
    loads: 0,
  }));

  const [selectedVersionId, setSelectedVersionId] = useState(
    () => latestVersion?.id ?? ""
  );

  // Nothing is compared until a version is chosen, so opening the screen reads
  // no body but the newest.
  const [compareVersionId, setCompareVersionId] = useState("");
  // The same choice, for a load to read once its body arrives: the value it
  // closed over is the one from when it was asked for.
  const compareVersionRef = useRef("");

  const [chosen, setChosen] = useState<
    Readonly<Record<string, PageVersionListItem>>
  >({});

  const [readErrors, setReadErrors] = useState<
    Partial<Record<BodyReader, string>>
  >({});

  // How many bodies are being read, for the comparison to show it is waiting.
  // The reads stay outside a transition, which would hold back the choice
  // that started them until they answer.
  const [pendingReads, setPendingReads] = useState(0);

  // Each read is numbered per reader, so only the last one asked for counts.
  const requestsRef = useRef<Record<BodyReader, number>>({
    compareFrom: 0,
    compareTo: 0,
    load: 0,
  });

  // Only true inside the save's own transition, so it falls back on its own
  // however the save ends, including the redirect a successful one ends in.
  const [saving, setSaving] = useOptimistic(false);

  const value = useMemo<PageDraftContextValue>(() => {
    // `request` is the read's number among those `reader` made: a failure of
    // one the operator has since replaced is not shown.
    const readBody = async (
      versionId: string,
      reader: BodyReader,
      request: number
    ): Promise<string | undefined> => {
      setReadErrors((previous) => ({ ...previous, [reader]: undefined }));

      if (versionId in bodies) {
        return bodies[versionId];
      }

      const result = await countWhileReading(
        readVersionAction({ pageId, tenantId, translationLocale, versionId }),
        setPendingReads
      );

      if (!result.ok) {
        if (request === requestsRef.current[reader]) {
          setReadErrors((previous) => ({
            ...previous,
            [reader]: result.message,
          }));
        }

        return;
      }

      setBodies((previous) => ({
        ...previous,
        [versionId]: result.contentMarkdown,
      }));

      return result.contentMarkdown;
    };

    // Kept by id, so a version chosen on one page of the history is still
    // named once the history shows another.
    const choose = (versionId: string) => {
      const version = versions.find((entry) => entry.id === versionId);

      if (version) {
        setChosen((previous) => ({ ...previous, [versionId]: version }));
      }
    };

    const nextRequest = (reader: BodyReader) => {
      requestsRef.current[reader] += 1;

      return requestsRef.current[reader];
    };

    // Drops what `reader` is reading and the failure it last showed, once the
    // version it was reading for is no longer the one it shows.
    const resetReader = (reader: BodyReader) => {
      nextRequest(reader);
      setReadErrors((previous) => ({ ...previous, [reader]: undefined }));
    };

    const chooseToCompare = (versionId: string) => {
      compareVersionRef.current = versionId;
      setCompareVersionId(versionId);
    };

    const readForComparison = (
      versionId: string,
      side: "compareFrom" | "compareTo"
    ) => {
      choose(versionId);
      void readBody(versionId, side, nextRequest(side));
    };

    return {
      onCompareVersionChange: (versionId) => {
        chooseToCompare(versionId);
        readForComparison(versionId, "compareTo");
      },
      // Each load is numbered, and the number keys the editor: only the last
      // one asked for reaches it, whichever answers last.
      onLoadVersion: (versionId) => {
        const request = nextRequest("load");
        choose(versionId);

        void (async () => {
          const content = await readBody(versionId, "load", request);

          if (content === undefined || request !== requestsRef.current.load) {
            return;
          }

          // The loaded version becomes Compare from, whose body is now read.
          setLoadedBody({ content, loads: request });
          setSelectedVersionId(versionId);
          resetReader("compareFrom");

          if (compareVersionRef.current === versionId) {
            chooseToCompare("");
            resetReader("compareTo");
          }
        })();
      },
      // A save takes what the editor holds when it starts, so a load still on
      // its way is dropped rather than replacing the content being saved.
      onSaveStart: () => {
        resetReader("load");
        setSaving(true);
      },
      // A version is never compared with itself, so choosing the one on the
      // other side leaves that side to be chosen again.
      onSelectedVersionChange: (versionId) => {
        setSelectedVersionId(versionId);

        if (compareVersionId === versionId) {
          chooseToCompare("");
          resetReader("compareTo");
        }

        readForComparison(versionId, "compareFrom");
      },
      reading: pendingReads > 0,
      versions: comparableVersions(latestVersion, chosen, versions),
      bodies,
      compareVersionId,
      loadedBody,
      publishedVersionId,
      readErrors,
      saving,
      selectedVersionId,
    };
  }, [
    bodies,
    chosen,
    compareVersionId,
    latestVersion,
    loadedBody,
    pageId,
    publishedVersionId,
    readErrors,
    pendingReads,
    readVersionAction,
    saving,
    selectedVersionId,
    setSaving,
    tenantId,
    translationLocale,
    versions,
  ]);

  return <PageDraftContext value={value}>{children}</PageDraftContext>;
};

/** The save form, which tells the version list that a save is in flight. */
const PageDraftSaveForm = ({
  action,
  children,
  className,
}: {
  action: (
    prevState: PageFormState,
    formData: FormData
  ) => Promise<PageFormState>;
  children: ReactNode;
  className?: string;
}) => {
  const { onSaveStart } = usePageDraft();

  return (
    <ActionForm.Root
      action={(prevState: PageFormState, formData: FormData) => {
        onSaveStart();

        return action(prevState, formData);
      }}
      className={className}
    >
      {children}
    </ActionForm.Root>
  );
};

/** The body, posted as `content_markdown`. */
const PageDraftEditor = () => {
  const t = useClientMessages();
  const { loadedBody } = usePageDraft();

  return (
    <MarkdownEditor
      aria-label={t("admin.pages.workspace.body")}
      defaultValue={loadedBody.content}
      key={loadedBody.loads}
      name="content_markdown"
    />
  );
};

/**
 * Puts a version's body in the editor; `children` are its wording. Closed while
 * a save is in flight, which has already taken the body the editor held.
 */
const PageDraftVersionLoadButton = ({
  children,
  versionId,
}: {
  children: ReactNode;
  versionId: string;
}) => {
  const { onLoadVersion, saving } = usePageDraft();

  return (
    <Button
      disabled={saving}
      onClick={() => onLoadVersion(versionId)}
      type="button"
      variant="outline"
    >
      {children}
    </Button>
  );
};

/** Why the body a **Load content** asked for could not be read. */
const PageDraftLoadError = () => {
  const { readErrors } = usePageDraft();

  return readErrors.load ? (
    <FormMessage variant="destructive">{readErrors.load}</FormMessage>
  ) : null;
};

/** One version as a choice, named by its number and where it stands. */
const useVersionItems = () => {
  const t = useClientMessages();
  const { publishedVersionId, versions } = usePageDraft();

  // The status is interpolated into another message, so it has to be a string.
  return versions.map((version) => {
    let status = t("admin.pages.workspace.draft");

    if (publishedVersionId === version.id) {
      status = t("admin.pages.workspace.published");
    } else if (version.status === "published") {
      status = t("admin.pages.workspace.past_published");
    }

    return {
      label: t("admin.pages.workspace.version_option", {
        status,
        version: String(version.versionNumber),
      }),
      value: version.id,
    };
  });
};

/** The version a comparison starts from. */
const PageDraftDiffFromSelect = () => {
  const { onSelectedVersionChange, selectedVersionId } = usePageDraft();
  const items = useVersionItems();

  return (
    <Select
      items={items}
      onValueChange={onSelectedVersionChange}
      value={selectedVersionId}
    />
  );
};

/** The version a comparison is made against, never the one it starts from. */
const PageDraftDiffToSelect = () => {
  const t = useClientMessages();

  const { compareVersionId, onCompareVersionChange, selectedVersionId } =
    usePageDraft();

  const items = useVersionItems();

  return (
    <Select
      items={items.filter((item) => item.value !== selectedVersionId)}
      onValueChange={onCompareVersionChange}
      placeholder={t("admin.pages.workspace.compare_placeholder")}
      value={compareVersionId || null}
    />
  );
};

const getDiffLineDisplay = (line: {
  type: "added" | "removed" | "unchanged";
}) => {
  if (line.type === "added") {
    return {
      className: "bg-emerald-500/10 text-emerald-700",
      prefix: "+",
    };
  }

  if (line.type === "removed") {
    return {
      className: "bg-rose-500/10 text-rose-700",
      prefix: "-",
    };
  }

  return {
    className: "text-muted-foreground",
    prefix: " ",
  };
};

/** What changed between the two versions chosen, line by line. */
const PageDraftVersionDiff = () => {
  const { bodies, compareVersionId, readErrors, reading, selectedVersionId } =
    usePageDraft();

  const readError = readErrors.compareFrom ?? readErrors.compareTo;

  if (readError) {
    return <FormMessage variant="destructive">{readError}</FormMessage>;
  }

  if (!(selectedVersionId && compareVersionId)) {
    return null;
  }

  const selectedBody = bodies[selectedVersionId];
  const compareBody = bodies[compareVersionId];

  if (selectedBody === undefined || compareBody === undefined) {
    return reading ? <SkeletonLine className="h-24 w-full" /> : null;
  }

  const diffResult = buildVersionDiff(selectedBody, compareBody);

  const counts = new Map<string, number>();

  const diffLineEntries = diffResult.lines.map((line) => {
    const fingerprint = `${line.type}:${line.value}`;
    const count = counts.get(fingerprint) ?? 0;
    counts.set(fingerprint, count + 1);

    return {
      key: `${fingerprint}:${count}`,
      line,
    };
  });

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Badge tone="info">
          <ClientMessage
            message="admin.pages.workspace.diff_added"
            values={{
              count: diffResult.summary.added,
            }}
          />
        </Badge>
        <Badge tone="warning">
          <ClientMessage
            message="admin.pages.workspace.diff_removed"
            values={{
              count: diffResult.summary.removed,
            }}
          />
        </Badge>
        <Badge tone="muted">
          <ClientMessage
            message="admin.pages.workspace.diff_unchanged"
            values={{
              count: diffResult.summary.unchanged,
            }}
          />
        </Badge>
      </div>

      <div className="overflow-hidden border border-border bg-card">
        <div className="max-h-105 overflow-auto text-xs leading-6">
          {diffLineEntries.map(({ key, line }) => {
            const display = getDiffLineDisplay(line);

            return (
              <code
                className={`grid grid-cols-[24px_minmax(0,1fr)] gap-3 px-4 py-1 font-mono ${display.className}`}
                key={key}
              >
                <span>{display.prefix}</span>
                <span className="wrap-break-word whitespace-pre-wrap">
                  {line.value || " "}
                </span>
              </code>
            );
          })}
        </div>
      </div>
    </>
  );
};

export {
  PageDraft as Root,
  PageDraftDiffFromSelect as DiffFromSelect,
  PageDraftDiffToSelect as DiffToSelect,
  PageDraftEditor as Editor,
  PageDraftLoadError as LoadError,
  PageDraftSaveForm as SaveForm,
  PageDraftVersionDiff as VersionDiff,
  PageDraftVersionLoadButton as VersionLoadButton,
};
