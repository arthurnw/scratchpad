import Placeholder from "@tiptap/extension-placeholder";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef, useState } from "react";

export interface PersonalNotesEditorProps {
  sessionId: string;
  initialHtml: string;
  onSave: (html: string) => Promise<void>;
  onInsertToChat?: (text: string) => void;
  onCopyText?: (text: string) => Promise<boolean>;
}

export function PersonalNotesEditor({
  sessionId,
  initialHtml,
  onSave,
  onInsertToChat,
  onCopyText,
}: PersonalNotesEditorProps) {
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const timerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<string>(initialHtml);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Placeholder.configure({
        placeholder:
          "Jot down ideas, backlog prompts, or personal tasks… Type # for headings, - for bullets, [] for checkboxes.",
      }),
    ],
    content: initialHtml || "",
    editorProps: {
      attributes: {
        class:
          "sp-personal-notes-editor min-h-[340px] outline-none text-[14px] leading-relaxed text-foreground",
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      if (html === lastSavedRef.current) return;
      setSaveState("saving");
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        lastSavedRef.current = html;
        onSaveRef
          .current(html)
          .then(() => setSaveState("saved"))
          .catch(() => setSaveState("idle"));
      }, 400);
    },
  });

  // Sync content when switching threads / sessions
  useEffect(() => {
    if (!editor) return;
    if (initialHtml !== lastSavedRef.current) {
      lastSavedRef.current = initialHtml;
      editor.commands.setContent(initialHtml || "", { emitUpdate: false });
      setSaveState("idle");
    }
  }, [editor, sessionId, initialHtml]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!editor) return null;

  const extractSelectionOrAll = (): string => {
    const { from, to, empty } = editor.state.selection;
    if (!empty) {
      return editor.state.doc.textBetween(from, to, "\n").trim();
    }
    return editor.getText({ blockSeparator: "\n" }).trim();
  };

  const hasSelection = !editor.state.selection.empty;

  const btnCls = (active: boolean) =>
    `rounded px-2 py-1 text-[11px] font-medium transition-colors ${
      active
        ? "bg-primary/15 text-primary"
        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
    }`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Compact Notion-style formatting bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-4 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            className={btnCls(editor.isActive("heading", { level: 1 }))}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            title="Heading 1 (# )"
          >
            H1
          </button>
          <button
            type="button"
            className={btnCls(editor.isActive("heading", { level: 2 }))}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            title="Heading 2 (## )"
          >
            H2
          </button>
          <button
            type="button"
            className={btnCls(editor.isActive("heading", { level: 3 }))}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            title="Heading 3 (### )"
          >
            H3
          </button>
          <span className="mx-1 h-3.5 w-px bg-border/60" />
          <button
            type="button"
            className={btnCls(editor.isActive("bold"))}
            onClick={() => editor.chain().focus().toggleBold().run()}
            title="Bold (⌘B)"
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className={btnCls(editor.isActive("italic"))}
            onClick={() => editor.chain().focus().toggleItalic().run()}
            title="Italic (⌘I)"
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className={btnCls(editor.isActive("code"))}
            onClick={() => editor.chain().focus().toggleCode().run()}
            title="Inline code"
          >
            {"</>"}
          </button>
          <span className="mx-1 h-3.5 w-px bg-border/60" />
          <button
            type="button"
            className={btnCls(editor.isActive("bulletList"))}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            title="Bulleted list (- )"
          >
            • List
          </button>
          <button
            type="button"
            className={btnCls(editor.isActive("orderedList"))}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            title="Numbered list (1. )"
          >
            1. List
          </button>
          <button
            type="button"
            className={btnCls(editor.isActive("taskList"))}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
            title="Checklist ([] )"
          >
            ☑ Tasks
          </button>
          <button
            type="button"
            className={btnCls(editor.isActive("blockquote"))}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            title="Quote (> )"
          >
            “ Quote
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">
            {saveState === "saving"
              ? "Saving…"
              : saveState === "saved"
                ? "Saved"
                : "Private · hidden from agents"}
          </span>
          {onInsertToChat && (
            <button
              type="button"
              className="rounded border border-border/70 bg-background px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
              onClick={() => {
                const text = extractSelectionOrAll();
                if (text) onInsertToChat(text);
              }}
              title={
                hasSelection
                  ? "Insert selected text into chat composer"
                  : "Insert notes into chat composer"
              }
            >
              {hasSelection ? "Insert selection" : "Insert to chat"}
            </button>
          )}
          {onCopyText && (
            <button
              type="button"
              className="rounded border border-border/70 bg-background px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={() => {
                const text = extractSelectionOrAll();
                if (text) void onCopyText(text);
              }}
              title="Copy plain text"
            >
              Copy
            </button>
          )}
        </div>
      </div>

      {/* Editor surface */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-3xl">
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}
