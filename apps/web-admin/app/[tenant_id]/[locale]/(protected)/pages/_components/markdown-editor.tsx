"use client";

import { Toolbar } from "@base-ui/react/toolbar";
import {
  BoldIcon,
  CodeIcon,
  Heading2Icon,
  Heading3Icon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  TextQuoteIcon,
} from "@publira/icons";
import type { IconProps } from "@publira/icons";
import { Button, buttonVariants } from "@publira/ui-components/button";
import { Input } from "@publira/ui-components/input";
import * as Popover from "@publira/ui-components/popover";
import { cn } from "@publira/utils";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { useEffect, useState } from "react";
import type { ComponentType } from "react";
import { useFormStatus } from "react-dom";

import { useClientMessages } from "#components/client-message";

/**
 * Everything the storefront's renderer draws, so a body written as Markdown
 * before this editor existed loads into it without losing a table, a task
 * list, or an image the toolbar has no button for. Underline is left out:
 * Markdown has no syntax for it, so the storefront could never show it.
 */
const EXTENSIONS = [
  StarterKit.configure({
    link: { autolink: true, openOnClick: false },
    underline: false,
  }),
  Image,
  TableKit,
  TaskList,
  TaskItem.configure({ nested: true }),
  Markdown,
];

/**
 * The body as it reads, in the console's own face. Code takes the monospace
 * face from the base styles of `<code>` and `<pre>`.
 */
const CONTENT_CLASS_NAME = cn(
  "min-h-72 px-3 py-2 text-sm leading-7 text-foreground outline-none",
  "[&>*+*]:mt-4",
  "[&_h1]:text-3xl [&_h1]:font-semibold",
  "[&_h2]:text-2xl [&_h2]:font-semibold",
  "[&_h3,&_h4,&_h5,&_h6]:text-xl [&_h3,&_h4,&_h5,&_h6]:font-semibold",
  "[&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6",
  "[&_li[data-checked]]:flex [&_li[data-checked]]:gap-2 [&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:pl-0",
  "[&_blockquote]:border-l-4 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
  "[&_:not(pre)>code]:rounded-control [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[0.95em]",
  "[&_pre]:overflow-x-auto [&_pre]:border [&_pre]:border-border [&_pre]:bg-muted/30 [&_pre]:p-4 [&_pre]:text-xs [&_pre]:leading-6",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4",
  "[&_table]:w-full [&_table]:border-collapse [&_td,&_th]:border [&_td,&_th]:border-border [&_td,&_th]:px-3 [&_td,&_th]:py-2 [&_th]:text-left [&_th]:font-medium",
  "[&_img]:max-w-full"
);

interface Format {
  icon: ComponentType<IconProps>;
  isActive: (editor: Editor) => boolean;
  toggle: (editor: Editor) => void;
}

const FORMATS = {
  bold: {
    icon: BoldIcon,
    isActive: (editor) => editor.isActive("bold"),
    toggle: (editor) => editor.chain().focus().toggleBold().run(),
  },
  bulletList: {
    icon: ListIcon,
    isActive: (editor) => editor.isActive("bulletList"),
    toggle: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  code: {
    icon: CodeIcon,
    isActive: (editor) => editor.isActive("code"),
    toggle: (editor) => editor.chain().focus().toggleCode().run(),
  },
  codeBlock: {
    icon: SquareCodeIcon,
    isActive: (editor) => editor.isActive("codeBlock"),
    toggle: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
  heading: {
    icon: Heading2Icon,
    isActive: (editor) => editor.isActive("heading", { level: 2 }),
    toggle: (editor) =>
      editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  italic: {
    icon: ItalicIcon,
    isActive: (editor) => editor.isActive("italic"),
    toggle: (editor) => editor.chain().focus().toggleItalic().run(),
  },
  orderedList: {
    icon: ListOrderedIcon,
    isActive: (editor) => editor.isActive("orderedList"),
    toggle: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  quote: {
    icon: TextQuoteIcon,
    isActive: (editor) => editor.isActive("blockquote"),
    toggle: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  strikethrough: {
    icon: StrikethroughIcon,
    isActive: (editor) => editor.isActive("strike"),
    toggle: (editor) => editor.chain().focus().toggleStrike().run(),
  },
  subheading: {
    icon: Heading3Icon,
    isActive: (editor) => editor.isActive("heading", { level: 3 }),
    toggle: (editor) =>
      editor.chain().focus().toggleHeading({ level: 3 }).run(),
  },
} as const satisfies Record<string, Format>;

const TOOLBAR_BUTTON_CLASS_NAME = cn(
  buttonVariants({ size: "icon", variant: "ghost" }),
  "aria-pressed:bg-muted"
);

/** Turns one format on or off at the caret, and shows whether it is on. */
const FormatButton = ({
  "aria-label": label,
  disabled,
  editor,
  format,
}: {
  "aria-label": string;
  disabled: boolean;
  editor: Editor | null;
  format: keyof typeof FORMATS;
}) => {
  const { icon: Icon, isActive, toggle } = FORMATS[format];

  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => (current ? isActive(current) : false),
  });

  return (
    <Toolbar.Button
      aria-label={label}
      aria-pressed={active ?? false}
      className={TOOLBAR_BUTTON_CLASS_NAME}
      disabled={disabled}
      onClick={() => {
        if (editor) {
          toggle(editor);
        }
      }}
      title={label}
    >
      <Icon aria-hidden="true" className="size-4" />
    </Toolbar.Button>
  );
};

/**
 * Edits the link the caret is in, or makes one of the selection. With nothing
 * selected, the address goes in as the link's own text.
 */
const LinkControl = ({
  active,
  disabled,
  editor,
}: {
  active: boolean;
  disabled: boolean;
  editor: Editor | null;
}) => {
  const t = useClientMessages();
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState("");

  const apply = () => {
    setOpen(false);

    if (!editor) {
      return;
    }

    const value = href.trim();
    const chain = editor.chain().focus().extendMarkRange("link");

    if (!value) {
      chain.unsetLink().run();
    } else if (editor.state.selection.empty && !active) {
      chain
        .insertContent({
          marks: [{ attrs: { href: value }, type: "link" }],
          text: value,
          type: "text",
        })
        .run();
    } else {
      chain.setLink({ href: value }).run();
    }
  };

  const remove = () => {
    setOpen(false);
    editor?.chain().focus().extendMarkRange("link").unsetLink().run();
  };

  return (
    <Popover.Root
      onOpenChange={(next) => {
        if (next) {
          setHref(editor?.getAttributes("link").href ?? "");
        }

        setOpen(next);
      }}
      open={open}
    >
      <Toolbar.Button
        aria-label={t("admin.pages.editor.link")}
        aria-pressed={active}
        className={TOOLBAR_BUTTON_CLASS_NAME}
        disabled={disabled}
        render={<Popover.Trigger />}
      >
        <LinkIcon aria-hidden="true" className="size-4" />
      </Toolbar.Button>
      <Popover.Content align="start" className="grid w-72 gap-2 p-3">
        <Input
          aria-label={t("admin.pages.editor.link_url")}
          onChange={(event) => setHref(event.target.value)}
          // The popup is portalled outside the page's form, so Enter would
          // submit nothing; it applies the link instead. An Enter that
          // confirms an IME candidate is still composing the address.
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              apply();
            }
          }}
          placeholder="https://"
          type="url"
          value={href}
        />
        <div className="flex justify-end gap-2">
          {active ? (
            <Button onClick={remove} size="sm" type="button" variant="ghost">
              {t("admin.pages.editor.link_remove")}
            </Button>
          ) : null}
          <Button onClick={apply} size="sm" type="button">
            {t("admin.pages.editor.link_apply")}
          </Button>
        </div>
      </Popover.Content>
    </Popover.Root>
  );
};

const FormatToolbar = ({
  disabled,
  editor,
}: {
  disabled: boolean;
  editor: Editor | null;
}) => {
  const t = useClientMessages();

  const isLink = useEditorState({
    editor,
    selector: ({ editor: current }) => current?.isActive("link") ?? false,
  });

  return (
    <Toolbar.Root
      aria-label={t("admin.pages.editor.toolbar")}
      className="flex flex-wrap items-center gap-1 border-b border-border p-1"
    >
      <Toolbar.Group className="flex items-center gap-1">
        <FormatButton
          aria-label={t("admin.pages.editor.heading")}
          disabled={disabled}
          editor={editor}
          format="heading"
        />
        <FormatButton
          aria-label={t("admin.pages.editor.subheading")}
          disabled={disabled}
          editor={editor}
          format="subheading"
        />
      </Toolbar.Group>
      <Toolbar.Separator className="mx-1 h-5 w-px bg-border" />
      <Toolbar.Group className="flex items-center gap-1">
        <FormatButton
          aria-label={t("admin.pages.editor.bold")}
          disabled={disabled}
          editor={editor}
          format="bold"
        />
        <FormatButton
          aria-label={t("admin.pages.editor.italic")}
          disabled={disabled}
          editor={editor}
          format="italic"
        />
        <FormatButton
          aria-label={t("admin.pages.editor.strikethrough")}
          disabled={disabled}
          editor={editor}
          format="strikethrough"
        />
        <FormatButton
          aria-label={t("admin.pages.editor.code")}
          disabled={disabled}
          editor={editor}
          format="code"
        />
        <LinkControl
          active={isLink ?? false}
          disabled={disabled}
          editor={editor}
        />
      </Toolbar.Group>
      <Toolbar.Separator className="mx-1 h-5 w-px bg-border" />
      <Toolbar.Group className="flex items-center gap-1">
        <FormatButton
          aria-label={t("admin.pages.editor.bullet_list")}
          disabled={disabled}
          editor={editor}
          format="bulletList"
        />
        <FormatButton
          aria-label={t("admin.pages.editor.ordered_list")}
          disabled={disabled}
          editor={editor}
          format="orderedList"
        />
        <FormatButton
          aria-label={t("admin.pages.editor.quote")}
          disabled={disabled}
          editor={editor}
          format="quote"
        />
        <FormatButton
          aria-label={t("admin.pages.editor.code_block")}
          disabled={disabled}
          editor={editor}
          format="codeBlock"
        />
      </Toolbar.Group>
    </Toolbar.Root>
  );
};

interface MarkdownEditorProps {
  "aria-label": string;
  /** Read once: remount the editor with a new `key` to start it over. */
  defaultValue: string;
  /** The form field the body is posted as, in Markdown. */
  name: string;
}

/**
 * A rich text editor over a Markdown body. The writer sees headings and lists
 * rather than their syntax, and the form still posts Markdown, which is what
 * the API stores and the storefront renders.
 *
 * The posted value is `defaultValue` itself until the writer changes
 * something, so a save that only touches other fields does not post the body
 * back reformatted as a change.
 *
 * It closes while its form is submitting, as the fieldset around it closes
 * every native control: the submission has already taken the body, and an edit
 * made during it would sit in the editor unsaved.
 */
export const MarkdownEditor = ({
  "aria-label": ariaLabel,
  defaultValue,
  name,
}: MarkdownEditorProps) => {
  const { pending } = useFormStatus();
  const [markdown, setMarkdown] = useState(defaultValue);

  const editor = useEditor({
    content: defaultValue,
    contentType: "markdown",
    editorProps: {
      attributes: {
        "aria-label": ariaLabel,
        "aria-multiline": "true",
        class: CONTENT_CLASS_NAME,
        role: "textbox",
      },
    },
    extensions: EXTENSIONS,
    immediatelyRender: false,
    // The editor keeps an empty paragraph after a closing heading, table, or
    // code block for the caret to land in, and it carries nothing to the page.
    onUpdate: ({ editor: current }) =>
      setMarkdown(current.getMarkdown().trimEnd()),
  });

  // ProseMirror owns its `contenteditable`, so a disabled fieldset does not
  // reach it. The update is not emitted, which would reformat the posted body.
  useEffect(() => {
    editor?.setEditable(!pending, false);
  }, [editor, pending]);

  return (
    <div className="rounded-control border border-input bg-card focus-within:ring-2 focus-within:ring-ring">
      <FormatToolbar disabled={!editor || pending} editor={editor} />
      <EditorContent className="min-h-72" editor={editor} />
      <input name={name} type="hidden" value={markdown} />
    </div>
  );
};
