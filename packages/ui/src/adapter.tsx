import {
  createContext,
  useContext,
  type ComponentType,
  type ReactNode,
} from "react";
import type {
  AcceptanceStatus,
  AnnotationAnchor,
  ChecklistStatus,
  ChoiceUpdatePatch,
  InputValue,
  ScratchpadBlock,
  ScratchpadDocument,
  ScratchpadPrefs,
  ScratchpadPrefsPatch,
  ScratchpadRevisionSummary,
  ScratchpadUpdateSignal,
  TaskPriority,
  Tone,
} from "@arthurnw/scratchpad-core/schema";

export type ChecklistEditAction =
  | { kind: "add"; title: string; detail?: string; tag?: string }
  | {
      kind: "edit";
      itemId: string;
      title: string;
      detail?: string;
      tag?: string;
    }
  | { kind: "remove"; itemId: string }
  | { kind: "reorder"; itemIds: string[] };

export type TableRowsAction =
  | { kind: "add" }
  | { kind: "remove"; rowIndex: number };

export interface ScratchpadTransport {
  get(sessionId: string): Promise<ScratchpadDocument | null>;
  upsertBlock?(
    sessionId: string,
    input: {
      block: ScratchpadBlock;
      pageId?: string;
      pageTitle?: string;
      afterBlockId?: string;
      position?: "start" | "end";
    },
  ): Promise<ScratchpadDocument>;
  removeBlock?(
    sessionId: string,
    blockId: string,
  ): Promise<ScratchpadDocument | null>;
  reorderBlocks?(
    sessionId: string,
    blockIds: string[],
    pageId?: string,
  ): Promise<ScratchpadDocument>;
  toggleChecklistItem(
    sessionId: string,
    blockId: string,
    itemId: string,
    status: ChecklistStatus,
  ): Promise<ScratchpadDocument>;
  editChecklist(
    sessionId: string,
    blockId: string,
    action: ChecklistEditAction,
  ): Promise<ScratchpadDocument>;
  updateMarkdown(
    sessionId: string,
    blockId: string,
    content: string,
  ): Promise<ScratchpadDocument>;
  updateTableCell(
    sessionId: string,
    blockId: string,
    rowIndex: number,
    colKey: string,
    value: string | number | boolean | null,
  ): Promise<ScratchpadDocument>;
  editTableRows(
    sessionId: string,
    blockId: string,
    action: TableRowsAction,
  ): Promise<ScratchpadDocument>;
  updateDecision(
    sessionId: string,
    blockId: string,
    patch: {
      weights?: Record<string, number>;
      selectedOptionId?: string | null;
    },
  ): Promise<ScratchpadDocument>;
  updateChoice(
    sessionId: string,
    blockId: string,
    questionId: string,
    patch: ChoiceUpdatePatch,
  ): Promise<ScratchpadDocument>;
  updateInputs(
    sessionId: string,
    blockId: string,
    values: Record<string, InputValue>,
  ): Promise<ScratchpadDocument>;
  moveBoardCard(
    sessionId: string,
    blockId: string,
    cardId: string,
    targetColumnId: string,
    targetIndex?: number,
  ): Promise<ScratchpadDocument>;
  updateAcceptanceStatus(
    sessionId: string,
    blockId: string,
    itemId: string,
    status: AcceptanceStatus,
  ): Promise<ScratchpadDocument>;
  selectVariant(
    sessionId: string,
    blockId: string,
    selectedId: string | null,
  ): Promise<ScratchpadDocument>;
  updateHtmlState(
    sessionId: string,
    blockId: string,
    state: Record<string, unknown>,
  ): Promise<ScratchpadDocument>;
  updateLayout(
    sessionId: string,
    layout: string,
    meta?: { summary?: string; before?: string; after?: string },
  ): Promise<ScratchpadDocument>;
  addAnnotation(
    sessionId: string,
    blockId: string,
    body: string,
    anchor?: AnnotationAnchor,
    images?: string[],
  ): Promise<ScratchpadDocument>;
  updateAnnotation?(
    sessionId: string,
    annotationId: string,
    patch: { body?: string; images?: string[] },
  ): Promise<ScratchpadDocument>;
  updateAnnotationReply?(
    sessionId: string,
    annotationId: string,
    replyId: string,
    patch: { body?: string; images?: string[] },
  ): Promise<ScratchpadDocument>;
  resolveAnnotation(
    sessionId: string,
    annotationId: string,
    resolved: boolean,
  ): Promise<ScratchpadDocument>;
  deleteAnnotation(
    sessionId: string,
    annotationId: string,
  ): Promise<ScratchpadDocument>;
  replyAnnotation(
    sessionId: string,
    annotationId: string,
    body: string,
    images?: string[],
  ): Promise<ScratchpadDocument>;
  uploadNoteImage(
    sessionId: string,
    dataUrl: string,
  ): Promise<{ path: string }>;
  clearPendingEdits(sessionId: string): Promise<ScratchpadDocument | null>;
  clear(sessionId: string): Promise<{ ok: true }>;
  loadSnippet(
    sessionId: string,
    path: string,
    from?: number,
    to?: number,
  ): Promise<{ content: string; path: string; startLine: number }>;
  listRevisions(sessionId: string): Promise<ScratchpadRevisionSummary[]>;
  restoreRevision(
    sessionId: string,
    revision: number,
  ): Promise<ScratchpadDocument>;
  addTask(
    sessionId: string,
    input: {
      id?: string;
      title: string;
      detail?: string;
      status?: ChecklistStatus;
      column?: string;
      tag?: string;
      tone?: Tone;
      dueAt?: string;
      files?: string[];
      priority?: TaskPriority;
    },
  ): Promise<ScratchpadDocument>;
  updateTask(
    sessionId: string,
    taskId: string,
    patch: {
      title?: string;
      detail?: string | null;
      status?: ChecklistStatus;
      column?: string | null;
      tag?: string | null;
      tone?: Tone | null;
      dueAt?: string | null;
      files?: string[];
      priority?: TaskPriority | null;
    },
  ): Promise<ScratchpadDocument>;
  removeTask(sessionId: string, taskId: string): Promise<ScratchpadDocument>;
  reorderTasks(
    sessionId: string,
    taskIds: string[],
  ): Promise<ScratchpadDocument>;
  getPrefs(): Promise<ScratchpadPrefs>;
  updatePrefs(patch: ScratchpadPrefsPatch): Promise<ScratchpadPrefs>;
  getPersonalNotes?(
    sessionId: string,
  ): Promise<{ html: string; updatedAt: string | null }>;
  savePersonalNotes?(
    sessionId: string,
    html: string,
  ): Promise<{ html: string; updatedAt: string | null }>;
  subscribe(
    sessionId: string,
    onSignal: (signal: ScratchpadUpdateSignal) => void,
  ): () => void;
  resolveImageUrl(sessionId: string, src: string): string;
  resolveNoteImageUrl(relPath: string): string;
}

export interface ScratchpadRenderers {
  Markdown: ComponentType<{ content: string; className?: string }>;
  Diff: ComponentType<{
    patch: string;
    path: string;
    view?: "unified" | "split";
  }>;
  Code: ComponentType<{
    content: string;
    path: string;
    baseLine: number;
    themeMode: "light" | "dark";
    selectedRange?: { start: number; end: number } | null;
    onSelectLines?: (range: { start: number; end: number } | null) => void;
  }>;
  /** Optional dedicated Mermaid diagram renderer (hand-drawn in live UI, pre-rendered SVG in HTML export) */
  Diagram?: ComponentType<{
    blockId: string;
    source: string;
    themeId?: string;
    themeVars?: Record<string, string>;
  }>;
  /** Optional private human-only WYSIWYG notes pad (omitted from static HTML export) */
  PersonalNotes?: ComponentType<{
    sessionId: string;
    initialHtml: string;
    onSave: (html: string) => Promise<void>;
    onInsertToChat?: (text: string) => void;
    onCopyText?: (text: string) => Promise<boolean>;
    onUploadImage?: (dataUrl: string) => Promise<string>;
  }>;
  Icon: ComponentType<{
    name: string;
    fallback?: string;
    className?: string;
  }>;
  codeTheme: { mode: "light" | "dark"; name: string };
}

export interface ScratchpadAdapter {
  transport: ScratchpadTransport;
  renderers: ScratchpadRenderers;
  onInsertToChat?: (text: string) => void;
  onSendToAgent?: (text: string) => Promise<void>;
  onExportHtml?: (
    sessionId: string,
    title: string,
    renderedDiagrams?: Record<string, string>,
    options?: { pageId?: string; blockId?: string },
  ) => Promise<void>;
  onCopyText: (text: string) => Promise<boolean>;
  onToastSuccess: (message: string) => void;
  onToastError: (fallbackMessage: string, error?: unknown) => void;
  onAgentAutoOpen?: () => void;
}

const AdapterContext = createContext<ScratchpadAdapter | null>(null);

export function ScratchpadAdapterProvider({
  adapter,
  children,
}: {
  adapter: ScratchpadAdapter;
  children: ReactNode;
}) {
  return (
    <AdapterContext.Provider value={adapter}>
      {children}
    </AdapterContext.Provider>
  );
}

export function useScratchpadAdapter(): ScratchpadAdapter {
  const ctx = useContext(AdapterContext);
  if (!ctx) {
    throw new Error(
      "useScratchpadAdapter must be used inside <ScratchpadAdapterProvider>",
    );
  }
  return ctx;
}
