import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  useScratchpadAdapter,
  type ChecklistEditAction,
  type TableRowsAction,
} from "./adapter.tsx";
import { Button, Icon } from "./primitives.tsx";
import {
  blockLabel,
  countPendingUserUpdates,
  formatAnchorLabel,
  formatAnnotationsForChat,
  formatSingleEditForChat,
  getPageOpenActionCounts,
} from "@arthurnw/scratchpad-core/format";
import {
  DEFAULT_PREFS,
  findSlideForBlockId,
  forEachBlock,
  type AcceptanceStatus,
  type AnnotationAnchor,
  type ChecklistStatus,
  type ChoiceUpdatePatch,
  type InputValue,
  type PageSplitThreshold,
  type ScratchpadAnnotation,
  type ScratchpadBlock,
  type ScratchpadDocument,
  type ScratchpadPage,
  type ScratchpadPrefsPatch,
  type SlideChildBlock,
} from "@arthurnw/scratchpad-core/schema";
import { AnnotationThread } from "./AnnotationThread.tsx";
import { AnnotationUiProvider, anchorKey } from "./AnchorNotePin.tsx";
import { BlockMenuButton } from "./BlockMenuButton.tsx";
import { BlockShell, type AnnotationDisplayMode } from "./BlockShell.tsx";
import {
  USER_CREATABLE_BLOCKS,
  createStarterBlock,
  type UserCreatableBlockType,
} from "./blockTemplates.ts";
import {
  BlockInsertDivider,
  DropIndicatorLine,
} from "./BlockInsertDivider.tsx";
import {
  computeCanvasDropSlot as computeBandDropSlot,
  groupBlocksIntoBands,
  type CanvasDropSlot,
} from "./canvasBands.ts";
import { attachTiltedDragGhost } from "./dragGhost.ts";
import {
  STATUS_IDS,
  projectBlockWithTasks,
} from "./taskProjection.ts";
import {
  EMPTY_FORMATS,
  applyWysiwygFormat,
  isFormatSupported,
  readActiveFormats,
  type ActiveFormatState,
} from "./wysiwyg.ts";
import {
  FloatingNoteComposer,
  type FloatingComposeRequest,
} from "./FloatingNoteComposer.tsx";
import {
  HtmlLayoutRenderer,
  extractReferencedBlockIds,
} from "./HtmlLayoutRenderer.tsx";
import { NotesSidebar } from "./NotesSidebar.tsx";
import { RectAnnotationsLayer } from "./RectAnnotationsLayer.tsx";
import {
  AreaAnnotationBanner,
  AreaDragOverlay,
  BoxSelectSvg,
  computeRectBadgeLabels,
  getActiveDraftRect,
  useAreaAnnotation,
} from "./AreaAnnotation.tsx";
import { AcceptanceBlock } from "./blocks/AcceptanceBlock.tsx";
import { BoardBlock } from "./blocks/BoardBlock.tsx";
import { ChartBlock } from "./blocks/ChartBlock.tsx";
import { ChecklistBlock } from "./blocks/ChecklistBlock.tsx";
import { ChoicesBlock } from "./blocks/ChoicesBlock.tsx";
import { CodeBlock } from "./blocks/CodeBlock.tsx";
import { CodeTourBlock } from "./blocks/CodeTourBlock.tsx";
import { CompareBlock } from "./blocks/CompareBlock.tsx";
import { DecisionBlock } from "./blocks/DecisionBlock.tsx";
import { DiagramBlock } from "./blocks/DiagramBlock.tsx";
import { DiffBlock } from "./blocks/DiffBlock.tsx";
import {
  HtmlBlock,
  downloadStandaloneHtmlBlock,
} from "./blocks/HtmlBlock.tsx";
import { ImageBlock } from "./blocks/ImageBlock.tsx";
import { InputsBlock } from "./blocks/InputsBlock.tsx";
import { MarkdownBlock } from "./blocks/MarkdownBlock.tsx";
import { MetricsBlock } from "./blocks/MetricsBlock.tsx";
import { SlideshowBlock } from "./blocks/SlideshowBlock.tsx";
import { TableBlock } from "./blocks/TableBlock.tsx";
import { TimelineBlock } from "./blocks/TimelineBlock.tsx";
import { VariantsBlock } from "./blocks/VariantsBlock.tsx";
import {
  BODY_FONTS,
  DEFAULT_FONT_PREFS,
  FONT_PAIRINGS,
  HEADING_FONTS,
  MONO_FONTS,
  ensureAllFontsLoaded,
  ensurePrefsFontsLoaded,
  fontPrefsSummary,
  fontStyleVars,
  type ScratchpadFontPrefs,
} from "./fonts.ts";
import {
  SCRATCHPAD_THEMES,
  SCRATCHPAD_THEME_ORDER,
  themeStyleVars,
  type ScratchpadThemeId,
} from "./themes.ts";

const ANNOTATION_MODE_ORDER: AnnotationDisplayMode[] = [
  "sidebar",
  "inline",
  "popover",
];

const ANNOTATION_MODE_LABELS: Record<AnnotationDisplayMode, string> = {
  sidebar: "Side rail",
  inline: "Inline",
  popover: "Popover",
};

function PencilSvg({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function HighlighterSvg({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="m9 11-6 6v3h9l3-3" />
      <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
    </svg>
  );
}

interface ScratchpadViewProps {
  threadId: string;
  /** Optional host-provided controls rendered in the header rail (e.g. standalone session picker). */
  headerActions?: React.ReactNode;
}

export function ScratchpadView({ threadId, headerActions }: ScratchpadViewProps) {
  const {
    transport,
    renderers,
    onInsertToChat,
    onSendToAgent,
    onExportHtml,
    onCopyText,
    onToastSuccess,
    onToastError,
    onAgentAutoOpen,
  } = useScratchpadAdapter();

  const [themeId, setThemeId] = useState<ScratchpadThemeId>(DEFAULT_PREFS.theme);
  const [fontPrefs, setFontPrefs] = useState<ScratchpadFontPrefs>(
    DEFAULT_FONT_PREFS,
  );
  const [settingsView, setSettingsView] = useState<"main" | "fonts" | "help">("main");
  const savedScrollTopRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number; ts: number } | null>(
    null,
  );
  const [annotationMode, setAnnotationMode] = useState<AnnotationDisplayMode>(
    DEFAULT_PREFS.annotationMode,
  );
  const [autoNotify, setAutoNotify] = useState<boolean>(DEFAULT_PREFS.autoNotify);
  const [proactiveAgent, setProactiveAgent] = useState<boolean>(
    DEFAULT_PREFS.proactiveAgent,
  );
  const [pageSplitThreshold, setPageSplitThreshold] =
    useState<PageSplitThreshold>(DEFAULT_PREFS.pageSplitThreshold);
  const [railWidth, setRailWidth] = useState<number>(DEFAULT_PREFS.railWidth);
  const [activeTab, setActiveTab] = useState<string>("__canvas__");
  const [personalNotesHtml, setPersonalNotesHtml] = useState<string>("");
  const [editMode, setEditMode] = useState(false);
  const [activeFormats, setActiveFormats] =
    useState<ActiveFormatState>(EMPTY_FORMATS);
  const [presentMode, setPresentMode] = useState(false);
  const [slideJump, setSlideJump] = useState<{
    slideshowId: string;
    slideId: string;
    nonce: number;
  } | null>(null);
  const [recentlyUpdatedIds, setRecentlyUpdatedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const prevBlocksJsonRef = useRef<Map<string, string>>(new Map());
  const [sourceEditorOpen, setSourceEditorOpen] = useState(false);
  const [sourceDraft, setSourceDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<
    Array<{
      revision: number;
      title: string;
      blockCount: number;
      updatedAt: string;
    }>
  >([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false,
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(
    DEFAULT_PREFS.sidebarOpen,
  );

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = (width: number) => {
      if (width > 0) setIsCompact(width < 640);
    };
    update(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        update(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const [addBlockOpen, setAddBlockOpen] = useState(false);
  const addBlockRef = useRef<HTMLDivElement>(null);
  const [openInsertSlot, setOpenInsertSlot] = useState<string | null>(null);
  const [draggingBlockId, setDraggingBlockId] = useState<string | null>(null);
  const [dropSlot, setDropSlot] = useState<CanvasDropSlot | null>(null);
  const [justCreatedBlockId, setJustCreatedBlockId] = useState<string | null>(
    null,
  );

  const [doc, setDoc] = useState<ScratchpadDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [showResolved, setShowResolved] = useState(false);
  const [composeReq, setComposeReq] = useState<FloatingComposeRequest | null>(
    null,
  );
  const [sending, setSending] = useState(false);
  const [noteJumpIndex, setNoteJumpIndex] = useState(0);
  const [hoveredAnnotationIds, setHoveredAnnotationIds] = useState<string[]>(
    [],
  );
  const [focusedAnnotationIds, setFocusedAnnotationIds] = useState<string[]>(
    [],
  );
  const [anchorPopover, setAnchorPopover] = useState<{
    blockId: string;
    anchor: AnnotationAnchor;
    left: number;
    top: number;
  } | null>(null);
  const anchorPopoverRef = useRef<HTMLDivElement>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const canvasContentRef = useRef<HTMLDivElement>(null);
  const fullBleedWrapRef = useRef<HTMLDivElement>(null);

  const {
    areaAnnotateMode,
    dragBox,
    setDragBox,
    toggleAreaAnnotateMode,
    exitAreaAnnotateMode,
    finishAreaDrag,
  } = useAreaAnnotation({
    canvasContentRef,
    fullBleedWrapRef,
    onOpenComposer: (blockId, anchor, point, captureSnapshot) =>
      openComposer(blockId, anchor, point, captureSnapshot),
    onExitOtherModes: () => {
      setEditMode(false);
      setPresentMode(false);
    },
  });
  const railSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!anchorPopover) return;
    const onPointerDown = (e: MouseEvent) => {
      if (anchorPopoverRef.current?.contains(e.target as Node)) return;
      setAnchorPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAnchorPopover(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [anchorPopover]);

  // Load per-machine preferences directly from prefs.json via adapter
  useEffect(() => {
    let cancelled = false;
    transport
      .getPrefs()
      .then((prefs) => {
        if (cancelled) return;
        setThemeId(prefs.theme);
        setAnnotationMode(prefs.annotationMode);
        setSidebarOpen(prefs.sidebarOpen);
        setAutoNotify(prefs.autoNotify);
        setProactiveAgent(prefs.proactiveAgent);
        setPageSplitThreshold(prefs.pageSplitThreshold);
        setRailWidth(prefs.railWidth);
        setFontPrefs({
          heading: HEADING_FONTS.some((f) => f.id === prefs.fonts.heading)
            ? (prefs.fonts.heading as ScratchpadFontPrefs["heading"])
            : DEFAULT_FONT_PREFS.heading,
          body: BODY_FONTS.some((f) => f.id === prefs.fonts.body)
            ? (prefs.fonts.body as ScratchpadFontPrefs["body"])
            : DEFAULT_FONT_PREFS.body,
          mono: MONO_FONTS.some((f) => f.id === prefs.fonts.mono)
            ? (prefs.fonts.mono as ScratchpadFontPrefs["mono"])
            : DEFAULT_FONT_PREFS.mono,
          scale: prefs.fonts.scale,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [transport]);

  function persistPrefs(patch: ScratchpadPrefsPatch) {
    void transport.updatePrefs(patch).catch(() => undefined);
  }

  function updateSidebarOpen(next: boolean | ((cur: boolean) => boolean)) {
    setSidebarOpen((cur) => {
      const resolved = typeof next === "function" ? next(cur) : next;
      if (resolved !== cur) {
        persistPrefs({ sidebarOpen: resolved });
      }
      return resolved;
    });
  }

  useEffect(() => {
    ensurePrefsFontsLoaded(fontPrefs);
  }, [fontPrefs]);

  useEffect(() => {
    if (settingsOpen && settingsView === "fonts") {
      ensureAllFontsLoaded();
    }
  }, [settingsOpen, settingsView]);

  // Preserve scroll position across Edit mode toggles
  useLayoutEffect(() => {
    if (savedScrollTopRef.current !== null && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = savedScrollTopRef.current;
      savedScrollTopRef.current = null;
    }
  }, [editMode]);

  // Track active WYSIWYG formatting state at the current caret/selection
  useEffect(() => {
    if (!editMode) {
      setActiveFormats(EMPTY_FORMATS);
      return;
    }
    const sync = () => setActiveFormats(readActiveFormats());
    sync();
    document.addEventListener("selectionchange", sync);
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("mouseup", sync);
    return () => {
      document.removeEventListener("selectionchange", sync);
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("mouseup", sync);
    };
  }, [editMode]);

  function toggleEditMode() {
    if (scrollContainerRef.current) {
      savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }
    exitAreaAnnotateMode();
    setEditMode((v) => !v);
  }

  function updateFontPrefs(next: ScratchpadFontPrefs) {
    setFontPrefs(next);
    persistPrefs({ fonts: next });
  }

  useEffect(() => {
    if (!settingsOpen) {
      setSettingsView("main");
      return;
    }
    function onPointerDown(e: MouseEvent) {
      if (
        settingsRef.current &&
        !settingsRef.current.contains(e.target as Node)
      ) {
        setSettingsOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSettingsOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (!addBlockOpen) return;
    function onPointerDown(e: MouseEvent) {
      if (
        addBlockRef.current &&
        !addBlockRef.current.contains(e.target as Node)
      ) {
        setAddBlockOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setAddBlockOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [addBlockOpen]);

  useEffect(() => {
    if (!openInsertSlot) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenInsertSlot(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openInsertSlot]);

  useEffect(() => {
    if (!justCreatedBlockId) return;
    const el = document.querySelector<HTMLElement>(
      `[data-scratchpad-block="${CSS.escape(justCreatedBlockId)}"]`,
    );
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const timer = setTimeout(() => setJustCreatedBlockId(null), 600);
    return () => clearTimeout(timer);
  }, [justCreatedBlockId]);

  function selectTheme(next: ScratchpadThemeId) {
    setThemeId(next);
    persistPrefs({ theme: next });
  }

  function selectAnnotationMode(next: AnnotationDisplayMode) {
    setAnnotationMode(next);
    persistPrefs({ annotationMode: next });
    if (next === "sidebar") updateSidebarOpen(true);
  }

  function toggleAutoNotify() {
    setAutoNotify((cur) => {
      const next = !cur;
      persistPrefs({ autoNotify: next });
      return next;
    });
  }

  function toggleProactiveAgent() {
    setProactiveAgent((cur) => {
      const next = !cur;
      persistPrefs({ proactiveAgent: next });
      return next;
    });
  }

  function selectPageSplitThreshold(next: PageSplitThreshold) {
    setPageSplitThreshold(next);
    persistPrefs({ pageSplitThreshold: next });
  }

  // Load private human-only notes for this thread
  useEffect(() => {
    let cancelled = false;
    setActiveTab("__canvas__");
    if (!transport.getPersonalNotes) {
      setPersonalNotesHtml("");
      return;
    }
    transport
      .getPersonalNotes(threadId)
      .then((res) => {
        if (!cancelled) setPersonalNotesHtml(res.html ?? "");
      })
      .catch(() => {
        if (!cancelled) setPersonalNotesHtml("");
      });
    return () => {
      cancelled = true;
    };
  }, [threadId, transport]);

  async function handleSavePersonalNotes(html: string) {
    setPersonalNotesHtml(html);
    if (!transport.savePersonalNotes) return;
    await transport.savePersonalNotes(threadId, html);
  }

  async function maybeAutoNotifyEdit(nextDoc: ScratchpadDocument) {
    if (!autoNotify || !onSendToAgent) return;
    const latest = nextDoc.pendingEdits?.[nextDoc.pendingEdits.length - 1];
    if (!latest) return;
    try {
      const text = formatSingleEditForChat(nextDoc.title, latest);
      await onSendToAgent(text);
      const cleared = await transport.clearPendingEdits(threadId);
      if (cleared) setDoc(cleared);
      onToastSuccess("Notified agent of edit");
    } catch (error) {
      onToastError("Edit saved, but could not notify agent", error);
    }
  }

  const load = useCallback(async (fromAgentSignal = false) => {
    try {
      const next = await transport.get(threadId);
      if (fromAgentSignal && next) {
        const prevMap = prevBlocksJsonRef.current;
        const changed = new Set<string>();
        for (const b of next.blocks) {
          const serialized = JSON.stringify(b);
          if (prevMap.get(b.id) !== serialized) {
            changed.add(b.id);
          }
        }
        if (changed.size > 0) {
          setRecentlyUpdatedIds(changed);
          setTimeout(() => {
            setRecentlyUpdatedIds(new Set());
          }, 2200);
        }
      }
      if (next) {
        prevBlocksJsonRef.current = new Map(
          next.blocks.map((b) => [b.id, JSON.stringify(b)]),
        );
      } else {
        prevBlocksJsonRef.current = new Map();
      }
      setDoc(next);
    } catch (error) {
      onToastError("Could not load scratchpad", error);
    } finally {
      setLoading(false);
    }
  }, [transport, threadId, onToastError]);

  useEffect(() => {
    setLoading(true);
    setComposeReq(null);
    void load();
  }, [load]);

  useEffect(() => {
    return transport.subscribe(threadId, (signal) => {
      if (signal.threadId !== threadId) return;
      void load(signal.source === "agent");
      if (signal.source === "agent" && signal.autoOpen) {
        onAgentAutoOpen?.();
      }
    });
  }, [transport, threadId, load, onAgentAutoOpen]);

  async function handleToggleChecklist(
    block: ScratchpadBlock,
    itemId: string,
    status: ChecklistStatus,
  ) {
    try {
      const next =
        block.type === "checklist" && block.source === "tasks"
          ? await transport.updateTask(threadId, itemId, { status })
          : await transport.toggleChecklistItem(
              threadId,
              block.id,
              itemId,
              status,
            );
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update item", error);
    }
  }

  async function handleEditChecklist(
    block: ScratchpadBlock,
    action: ChecklistEditAction,
  ) {
    try {
      let next: ScratchpadDocument;
      if (block.type === "checklist" && block.source === "tasks") {
        if (action.kind === "add") {
          next = await transport.addTask(threadId, {
            title: action.title,
            detail: action.detail,
            tag: action.tag,
          });
        } else if (action.kind === "remove") {
          next = await transport.removeTask(threadId, action.itemId);
        } else if (action.kind === "reorder") {
          next = await transport.reorderTasks(threadId, action.itemIds);
        } else {
          next = await transport.updateTask(threadId, action.itemId, {
            title: action.title,
            detail: action.detail ?? null,
            tag: action.tag ?? null,
          });
        }
      } else {
        next = await transport.editChecklist(threadId, block.id, action);
      }
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not edit checklist", error);
    }
  }

  async function handleUpdateMarkdown(blockId: string, content: string) {
    try {
      const next = await transport.updateMarkdown(threadId, blockId, content);
      setDoc(next);
      onToastSuccess("Saved markdown");
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not save markdown", error);
    }
  }

  async function handleUpdateTableCell(
    blockId: string,
    rowIndex: number,
    colKey: string,
    value: string | number | boolean | null,
  ) {
    try {
      const next = await transport.updateTableCell(
        threadId,
        blockId,
        rowIndex,
        colKey,
        value,
      );
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update cell", error);
    }
  }

  async function handleEditTableRows(
    blockId: string,
    action: TableRowsAction,
  ) {
    try {
      const next = await transport.editTableRows(threadId, blockId, action);
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update table rows", error);
    }
  }

  async function handleInsertBlock(
    type: UserCreatableBlockType,
    opts?: {
      pageId?: string;
      afterBlockId?: string;
      position?: "start" | "end";
    },
  ) {
    if (!transport.upsertBlock) return;
    try {
      const block = createStarterBlock(type);
      const next = await transport.upsertBlock(threadId, {
        block,
        ...(opts?.pageId ? { pageId: opts.pageId } : {}),
        ...(opts?.afterBlockId ? { afterBlockId: opts.afterBlockId } : {}),
        ...(opts?.position ? { position: opts.position } : {}),
      });
      setDoc(next);
      setAddBlockOpen(false);
      setOpenInsertSlot(null);
      setPresentMode(false);
      exitAreaAnnotateMode();
      setEditMode(true);
      setJustCreatedBlockId(block.id);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not add block", error);
    }
  }

  async function handleReorderBlocks(
    blockIds: string[],
    pageId?: string,
  ) {
    if (!transport.reorderBlocks) return;
    try {
      const next = await transport.reorderBlocks(threadId, blockIds, pageId);
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not reorder blocks", error);
    }
  }

  async function handleUpdateBlock(block: ScratchpadBlock) {
    if (!transport.upsertBlock) return;
    try {
      const next = await transport.upsertBlock(threadId, { block });
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update block", error);
    }
  }

  async function handleRemoveBlock(blockId: string) {
    if (!transport.removeBlock) return;
    try {
      const next = await transport.removeBlock(threadId, blockId);
      setDoc(next);
      onToastSuccess("Removed block");
      if (next) void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not remove block", error);
    }
  }

  async function openHistory() {
    try {
      const list = await transport.listRevisions(threadId);
      setRevisions(list);
      setHistoryOpen(true);
    } catch (error) {
      onToastError("Could not load history", error);
    }
  }

  async function handleRestoreRevision(revision: number) {
    try {
      const next = await transport.restoreRevision(threadId, revision);
      setDoc(next);
      setHistoryOpen(false);
      onToastSuccess(`Restored revision #${revision}`);
    } catch (error) {
      onToastError("Could not restore revision", error);
    }
  }

  useEffect(() => {
    function isEditableTarget(target: EventTarget | null): boolean {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return Boolean(
        el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable ||
          el.closest("[contenteditable='true']"),
      );
    }

    function onKeyDown(e: KeyboardEvent) {
      // Escape exits reading mode or edit mode even if no popover is open
      if (e.key === "Escape") {
        if (dragBox) {
          e.preventDefault();
          setDragBox(null);
          return;
        }
        if (areaAnnotateMode) {
          e.preventDefault();
          exitAreaAnnotateMode();
          return;
        }
        if (presentMode) {
          e.preventDefault();
          setPresentMode(false);
          return;
        }
        if (editMode && !isEditableTarget(e.target)) {
          e.preventDefault();
          setEditMode(false);
          return;
        }
        return;
      }

      if (isEditableTarget(e.target)) return;

      // Cmd/Ctrl+Z: restore previous revision
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        if (!doc || doc.revision <= 1) return;
        e.preventDefault();
        void transport
          .listRevisions(threadId)
          .then((list) => {
            const prev = list.find((r) => r.revision < doc.revision);
            if (prev) return handleRestoreRevision(prev.revision);
          })
          .catch(() => undefined);
        return;
      }

      // Ignore modified keys for single-key shortcuts
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key;
      if (key === "?") {
        e.preventDefault();
        setSettingsOpen((open) => {
          if (open && settingsView === "help") return false;
          setSettingsView("help");
          return true;
        });
        return;
      }

      if (!doc) return;

      // Arrow keys step through pages in multi-page Present Mode
      if (presentMode && doc.pages && doc.pages.length > 1) {
        if (key === "ArrowRight" || key === "PageDown") {
          e.preventDefault();
          const idx = doc.pages.findIndex((p) => p.id === activeTab);
          const cur = idx >= 0 ? idx : 0;
          const next = Math.min(doc.pages.length - 1, cur + 1);
          setActiveTab(doc.pages[next].id);
          return;
        }
        if (key === "ArrowLeft" || key === "PageUp") {
          e.preventDefault();
          const idx = doc.pages.findIndex((p) => p.id === activeTab);
          const cur = idx >= 0 ? idx : 0;
          const prev = Math.max(0, cur - 1);
          setActiveTab(doc.pages[prev].id);
          return;
        }
      }

      const lower = key.toLowerCase();
      if (lower === "a") {
        e.preventDefault();
        toggleAreaAnnotateMode();
      } else if (lower === "e") {
        e.preventDefault();
        setPresentMode(false);
        toggleEditMode();
      } else if (lower === "p") {
        e.preventDefault();
        setEditMode(false);
        exitAreaAnnotateMode();
        setPresentMode((v) => !v);
      } else if (lower === "b") {
        if (annotationMode === "sidebar") {
          e.preventDefault();
          updateSidebarOpen((v) => !v);
        }
      } else if (lower === "n") {
        if (renderers.PersonalNotes) {
          e.preventDefault();
          setActiveTab((cur) =>
            cur === "__my_notes__"
              ? doc.pages && doc.pages.length >= 2
                ? doc.pages[0].id
                : "__canvas__"
              : "__my_notes__",
          );
        }
      } else if (lower === "c") {
        e.preventDefault();
        openComposer("__canvas__", { kind: "block" });
      } else if (lower === "h") {
        e.preventDefault();
        void openHistory();
      } else if (/^[1-9]$/.test(key) && doc.pages && doc.pages.length >= 2) {
        const page = doc.pages[Number(key) - 1];
        if (page) {
          e.preventDefault();
          setActiveTab(page.id);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    doc,
    threadId,
    transport,
    presentMode,
    editMode,
    areaAnnotateMode,
    dragBox,
    annotationMode,
    settingsView,
    renderers.PersonalNotes,
  ]);

  async function handleUpdateLayout(
    layout: string,
    meta?: { summary?: string; before?: string; after?: string },
  ) {
    try {
      const next = await transport.updateLayout(threadId, layout, meta);
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not save layout edit", error);
    }
  }

  async function handleUpdateDecision(
    blockId: string,
    patch: {
      weights?: Record<string, number>;
      selectedOptionId?: string | null;
    },
  ) {
    try {
      const next = await transport.updateDecision(threadId, blockId, patch);
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update decision", error);
    }
  }

  async function handleUpdateChoice(
    blockId: string,
    questionId: string,
    patch: ChoiceUpdatePatch,
  ) {
    try {
      const next = await transport.updateChoice(
        threadId,
        blockId,
        questionId,
        patch,
      );
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update choice", error);
    }
  }

  async function handleUpdateInputs(
    blockId: string,
    values: Record<string, InputValue>,
  ) {
    try {
      const next = await transport.updateInputs(threadId, blockId, values);
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update inputs", error);
    }
  }

  async function handleMoveBoardCard(
    block: ScratchpadBlock,
    cardId: string,
    targetColumnId: string,
    targetIndex?: number,
  ) {
    try {
      let next: ScratchpadDocument;
      if (block.type === "board" && block.source === "tasks") {
        if (STATUS_IDS.has(targetColumnId)) {
          next = await transport.updateTask(threadId, cardId, {
            status: targetColumnId as ChecklistStatus,
            column: null,
          });
        } else {
          next = await transport.updateTask(threadId, cardId, {
            column: targetColumnId,
          });
        }
      } else {
        next = await transport.moveBoardCard(
          threadId,
          block.id,
          cardId,
          targetColumnId,
          targetIndex,
        );
      }
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not move board card", error);
    }
  }

  async function handleUpdateAcceptance(
    blockId: string,
    itemId: string,
    status: AcceptanceStatus,
  ) {
    try {
      const next = await transport.updateAcceptanceStatus(
        threadId,
        blockId,
        itemId,
        status,
      );
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not update criterion", error);
    }
  }

  async function handleSelectVariant(
    blockId: string,
    selectedId: string | null,
  ) {
    try {
      const next = await transport.selectVariant(threadId, blockId, selectedId);
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not select variant", error);
    }
  }

  async function handleUpdateHtmlState(
    blockId: string,
    state: Record<string, unknown>,
  ) {
    try {
      const next = await transport.updateHtmlState(threadId, blockId, state);
      setDoc(next);
      void maybeAutoNotifyEdit(next);
    } catch (error) {
      onToastError("Could not save widget state", error);
    }
  }

  async function handleAddAnnotation(
    blockId: string,
    body: string,
    anchor?: AnnotationAnchor,
    images?: string[],
  ) {
    try {
      const next = await transport.addAnnotation(
        threadId,
        blockId,
        body,
        anchor,
        images,
      );
      setDoc(next);
      if (annotationMode === "sidebar") {
        updateSidebarOpen(true);
      }
    } catch (error) {
      onToastError("Could not save note", error);
    }
  }

  async function handleResolveAnnotation(
    annotationId: string,
    resolved: boolean,
  ) {
    try {
      const next = await transport.resolveAnnotation(
        threadId,
        annotationId,
        resolved,
      );
      setDoc(next);
    } catch (error) {
      onToastError("Could not update note", error);
    }
  }

  async function handleEditAnnotation(
    annotationId: string,
    body: string,
    images?: string[],
  ) {
    if (!transport.updateAnnotation) return;
    try {
      const next = await transport.updateAnnotation(threadId, annotationId, {
        body,
        images,
      });
      setDoc(next);
    } catch (error) {
      onToastError("Could not update note", error);
    }
  }

  async function handleEditAnnotationReply(
    annotationId: string,
    replyId: string,
    body: string,
    images?: string[],
  ) {
    if (!transport.updateAnnotationReply) return;
    try {
      const next = await transport.updateAnnotationReply(
        threadId,
        annotationId,
        replyId,
        { body, images },
      );
      setDoc(next);
    } catch (error) {
      onToastError("Could not update reply", error);
    }
  }

  async function handleDeleteAnnotation(annotationId: string) {
    try {
      const next = await transport.deleteAnnotation(threadId, annotationId);
      setDoc(next);
    } catch (error) {
      onToastError("Could not delete note", error);
    }
  }

  async function handleReplyAnnotation(
    annotationId: string,
    body: string,
    images?: string[],
  ) {
    try {
      const next = await transport.replyAnnotation(
        threadId,
        annotationId,
        body,
        images,
      );
      setDoc(next);
    } catch (error) {
      onToastError("Could not post reply", error);
    }
  }

  async function handleClear() {
    try {
      await transport.clear(threadId);
      setDoc(null);
      onToastSuccess("Cleared scratchpad");
    } catch (error) {
      onToastError("Could not clear scratchpad", error);
    }
  }

  function handleInsertToComposer(text?: string) {
    if (!doc) return;
    const payload = text ?? formatAnnotationsForChat(doc, true);
    if (onInsertToChat) {
      onInsertToChat(payload);
      onToastSuccess("Inserted into composer");
    } else {
      void onCopyText(payload).then((ok) => {
        if (ok) onToastSuccess("Copied updates to clipboard");
      });
    }
  }

  async function handleSendToAgent() {
    if (!doc) return;
    setSending(true);
    try {
      const payload = formatAnnotationsForChat(doc, true);
      if (onSendToAgent) {
        await onSendToAgent(payload);
        const cleared = await transport.clearPendingEdits(threadId);
        if (cleared) setDoc(cleared);
        onToastSuccess("Sent to agent");
      } else {
        const ok = await onCopyText(payload);
        if (ok) onToastSuccess("Copied updates to clipboard");
      }
    } catch (error) {
      onToastError("Could not send notes", error);
    } finally {
      setSending(false);
    }
  }

  function focusAnnotations(ids: string[], selectorAttr: string) {
    if (ids.length === 0) return;
    setFocusedAnnotationIds(ids);
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    focusTimerRef.current = setTimeout(() => {
      setFocusedAnnotationIds([]);
    }, 1800);
    const firstEl = document.querySelector(
      `[${selectorAttr}="${CSS.escape(ids[0])}"]`,
    );
    firstEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function handlePinClick(
    blockId: string,
    anchor: AnnotationAnchor,
    notes: ScratchpadDocument["annotations"],
    anchorEl: HTMLElement,
  ) {
    const ids = notes.map((n) => n.id);
    if (annotationMode === "sidebar" && sidebarOpen && ids.length > 0) {
      focusAnnotations(ids, "data-sidebar-note-id");
      return;
    }
    if (annotationMode === "inline" && ids.length > 0) {
      focusAnnotations(ids, "data-inline-note-id");
      return;
    }

    const targetKey = anchorKey(anchor);
    if (
      anchorPopover &&
      anchorPopover.blockId === blockId &&
      anchorKey(anchorPopover.anchor) === targetKey
    ) {
      setAnchorPopover(null);
      return;
    }

    const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    const width = Math.min(340, vw - 24);
    const rect = anchorEl.getBoundingClientRect();
    const left = Math.max(12, Math.min(vw - width - 12, rect.right - width));
    const preferredTop = rect.bottom + 6;
    const top =
      preferredTop + 260 > vh && rect.top > 280
        ? Math.max(12, rect.top - 260)
        : Math.max(12, preferredTop);
    setAnchorPopover({ blockId, anchor, left, top });
  }

  function handleJumpToBlock(blockId: string, anchor?: AnnotationAnchor) {
    const root = scrollContainerRef.current;
    if (!root) return;
    if (blockId === "__canvas__") {
      root.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    let scrollTargetBlockId = blockId;
    if (doc) {
      const slideLoc = findSlideForBlockId(doc.blocks, blockId);
      if (slideLoc) {
        setSlideJump({
          slideshowId: slideLoc.slideshowId,
          slideId: slideLoc.slideId,
          nonce: Date.now(),
        });
        scrollTargetBlockId = slideLoc.slideshowId;
      } else {
        const target = doc.blocks.find((b) => b.id === blockId);
        if (target?.type === "slideshow" && anchor?.kind === "item") {
          setSlideJump({
            slideshowId: target.id,
            slideId: anchor.itemId,
            nonce: Date.now(),
          });
        }
      }

      if (doc.pages && doc.pages.length > 1) {
        const ownerPage = doc.pages.find((p) =>
          p.blockIds.includes(scrollTargetBlockId),
        );
        if (ownerPage && activeTab !== ownerPage.id) {
          setActiveTab(ownerPage.id);
        }
      }
    }

    const doScroll = () => {
      const slideChildEl = root.querySelector(
        `[data-scratchpad-slide-block="${CSS.escape(blockId)}"]`,
      );
      const blockEl =
        slideChildEl ??
        root.querySelector(
          `[data-scratchpad-block="${CSS.escape(scrollTargetBlockId)}"]`,
        );
      const aKey = anchor ? anchorKey(anchor) : "block";
      const targetEl =
        aKey !== "block" && blockEl
          ? blockEl.querySelector(
              `[data-scratchpad-anchor="${CSS.escape(aKey)}"]`,
            ) ?? blockEl
          : blockEl;
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        targetEl.classList.add("ring-2", "ring-primary");
        setTimeout(() => {
          targetEl.classList.remove("ring-2", "ring-primary");
        }, 1200);
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(doScroll));
  }

  const activeTheme = SCRATCHPAD_THEMES[themeId];
  const rootStyle = {
    ...themeStyleVars(themeId),
    ...fontStyleVars(fontPrefs),
  };

  if (loading && !doc) {
    return (
      <div
        data-scratchpad-root={themeId}
        style={rootStyle}
        className="flex h-full items-center justify-center bg-background p-6 text-xs text-muted-foreground"
      >
        Loading scratchpad…
      </div>
    );
  }

  const PersonalNotesComp = renderers.PersonalNotes;
  const hasPersonalNotesContent =
    personalNotesHtml.replace(/<[^>]+>/g, "").trim().length > 0;

  if (!doc || (doc.blocks.length === 0 && !doc.layout)) {
    return (
      <div
        data-scratchpad-root={themeId}
        style={rootStyle}
        className="flex h-full flex-col overflow-hidden bg-background text-foreground"
      >
        {PersonalNotesComp && (
          <div className="flex shrink-0 items-center justify-between border-b border-border bg-card/70 px-4 py-1.5 text-xs">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab("__canvas__")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  activeTab !== "__my_notes__"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Canvas
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("__my_notes__")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  activeTab === "__my_notes__"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>Notes</span>
                {hasPersonalNotesContent && (
                  <span className="size-1.5 rounded-full bg-primary" />
                )}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-muted-foreground">
                {activeTab === "__my_notes__"
                  ? "Private · hidden from agents"
                  : "Shared with agent"}
              </span>
              {headerActions}
            </div>
          </div>
        )}
        {activeTab === "__my_notes__" && PersonalNotesComp ? (
          <div className="min-h-0 flex-1 overflow-hidden">
            <PersonalNotesComp
              sessionId={threadId}
              initialHtml={personalNotesHtml}
              onSave={handleSavePersonalNotes}
              onInsertToChat={onInsertToChat}
              onCopyText={onCopyText}
              onUploadImage={async (dataUrl) => {
                const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
                return transport.resolveNoteImageUrl(uploaded.path);
              }}
            />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <Icon
              name="NotebookPen"
              className="size-7 text-muted-foreground/60"
            />
            <div className="text-sm font-medium text-foreground">
              Scratchpad is empty
            </div>
            <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
              Ask the agent to draw a plan, mockup, checklist, table, chart,
              diagram, or diff here — or switch to{" "}
              <button
                type="button"
                onClick={() => setActiveTab("__my_notes__")}
                className="font-medium text-primary underline-offset-2 hover:underline"
              >
                Notes
              </button>{" "}
              for your private scratchpad.
            </p>
            {transport.upsertBlock && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                {USER_CREATABLE_BLOCKS.map((tpl) => (
                  <Button
                    key={tpl.type}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 px-2.5 text-xs"
                    onClick={() => void handleInsertBlock(tpl.type)}
                  >
                    <Icon
                      name={tpl.icon}
                      fallback={tpl.iconFallback}
                      className="size-3.5 text-muted-foreground"
                    />
                    <span>New {tpl.label.toLowerCase()}</span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const pages: ScratchpadPage[] = doc.pages ?? [];
  const hasMultiplePages = pages.length >= 2;
  const isMyNotesTab = activeTab === "__my_notes__" && Boolean(PersonalNotesComp);
  const activePage: ScratchpadPage | null =
    !isMyNotesTab && hasMultiplePages
      ? (pages.find((p) => p.id === activeTab) ?? pages[0])
      : null;

  const unresolvedCount = doc.annotations.filter((a) => !a.resolved).length;
  const resolvedCount = doc.annotations.length - unresolvedCount;
  const pendingEditCount = (doc.pendingEdits ?? []).length;
  const totalPendingCount = countPendingUserUpdates(doc);
  const blockIds = new Set(doc.blocks.map((b) => b.id));
  const canvasAnnotations = doc.annotations.filter(
    (a) => a.blockId === "__canvas__",
  );
  const orphanedAnnotations = doc.annotations.filter(
    (a) => a.blockId !== "__canvas__" && !blockIds.has(a.blockId),
  );
  const hasVisibleOrphans = orphanedAnnotations.some(
    (a) => showResolved || !a.resolved,
  );

  const blocksById = new Map<string, ScratchpadBlock>();
  forEachBlock(doc.blocks, (b) => {
    blocksById.set(b.id, b);
  });
  const topBlocksById = new Map(doc.blocks.map((b) => [b.id, b]));
  const visibleBlocks: ScratchpadBlock[] = activePage
    ? activePage.blockIds
        .map((id) => topBlocksById.get(id))
        .filter((b): b is ScratchpadBlock => Boolean(b))
    : doc.blocks;
  const activeLayout: string | undefined = activePage
    ? activePage.layout
    : doc.layout;

  const isFullBleedHtml =
    !isMyNotesTab &&
    !activeLayout &&
    visibleBlocks.length === 1 &&
    visibleBlocks[0].type === "html" &&
    Boolean(visibleBlocks[0].fullBleed);

  const referencedInLayout = activeLayout
    ? extractReferencedBlockIds(activeLayout)
    : null;
  const unplacedBlocks = referencedInLayout
    ? visibleBlocks.filter((b) => !referencedInLayout.has(b.id))
    : [];

  function openComposer(
    blockId: string,
    anchor: AnnotationAnchor,
    point?: { x: number; y: number },
    captureSnapshot?: () => Promise<string | null>,
  ) {
    let resolvedPoint = point;
    if (!resolvedPoint) {
      const recent = lastPointerRef.current;
      if (recent && Date.now() - recent.ts < 350) {
        resolvedPoint = { x: recent.x, y: recent.y };
      } else if (scrollContainerRef.current) {
        const blockEl = Array.from(
          scrollContainerRef.current.querySelectorAll("[data-scratchpad-block]"),
        ).find((el) => el.getAttribute("data-scratchpad-block") === blockId);
        const rect = (blockEl ?? scrollContainerRef.current).getBoundingClientRect();
        resolvedPoint = {
          x: rect.left + rect.width / 2,
          y: Math.max(72, Math.min(rect.top + 36, window.innerHeight - 240)),
        };
      }
    }
    const scopeLabel = blockLabel(blocksById.get(blockId), blockId);
    setComposeReq({
      blockId,
      scopeLabel,
      anchor,
      point: resolvedPoint,
      captureSnapshot,
    });
  }

  function captureRenderedDiagrams(): Record<string, string> {
    const renderedDiagrams: Record<string, string> = {};
    const root = scrollContainerRef.current;
    if (root) {
      for (const el of Array.from(
        root.querySelectorAll("[data-scratchpad-diagram]"),
      )) {
        const bid = el.getAttribute("data-scratchpad-diagram");
        const svg = el.querySelector("svg");
        if (bid && svg) {
          renderedDiagrams[bid] = svg.outerHTML;
        }
      }
    }
    return renderedDiagrams;
  }

  const rectBadgeLabels = computeRectBadgeLabels(doc.annotations);
  const activeDraftRect = getActiveDraftRect(composeReq);

  const canvasRectAnnotations = canvasAnnotations.filter(
    (a) =>
      !a.resolved &&
      a.anchor?.kind === "rect" &&
      (!a.anchor.pageId || a.anchor.pageId === activePage?.id),
  );

  function renderRectLayer(
    notes: ScratchpadAnnotation[],
    targetBlockId: string,
  ) {
    if (presentMode) return null;
    return (
      <RectAnnotationsLayer
        annotations={notes}
        badgeLabels={rectBadgeLabels}
        draftRect={
          activeDraftRect?.blockId === targetBlockId
            ? activeDraftRect.rect
            : null
        }
      />
    );
  }

  function renderSlideChildBlock(child: SlideChildBlock) {
    const childNotes = doc!.annotations.filter((a) => a.blockId === child.id);
    const hasInternalNoteButton =
      child.type === "diff" ||
      child.type === "diagram" ||
      child.type === "chart" ||
      child.type === "compare";
    const body = renderBlockBody(projectBlockWithTasks(child, doc!.tasks ?? []), {
      threadId,
      editMode: false,
      autoFocus: false,
      themeId,
      themeMode: activeTheme.mode,
      themeVars: activeTheme.vars,
      annotations: childNotes,
      onToggleChecklist: (itemId, status) =>
        void handleToggleChecklist(child, itemId, status),
      onEditChecklist: (action) => void handleEditChecklist(child, action),
      onSaveMarkdown: (content) => void handleUpdateMarkdown(child.id, content),
      onEditTableCell: (rowIndex, colKey, value) =>
        void handleUpdateTableCell(child.id, rowIndex, colKey, value),
      onEditTableRows: (action) => void handleEditTableRows(child.id, action),
      onUpdateTableColumns:
        transport.upsertBlock && child.type === "table"
          ? (columns, rows) =>
              void handleUpdateBlock({ ...child, columns, rows })
          : undefined,
      onUpdateBlock: transport.upsertBlock
        ? (nextBlock) => void handleUpdateBlock(nextBlock)
        : undefined,
      onUpdateDecision: (patch) => void handleUpdateDecision(child.id, patch),
      onUpdateChoice: (questionId, patch) =>
        void handleUpdateChoice(child.id, questionId, patch),
      onUpdateInputs: (values) => void handleUpdateInputs(child.id, values),
      onMoveBoardCard: (cardId, targetColumnId, targetIndex) =>
        void handleMoveBoardCard(child, cardId, targetColumnId, targetIndex),
      onUpdateAcceptance: (itemId, status) =>
        void handleUpdateAcceptance(child.id, itemId, status),
      onSelectVariant: (selectedId) =>
        void handleSelectVariant(child.id, selectedId),
      onUpdateHtmlState: (state) => void handleUpdateHtmlState(child.id, state),
      onProposeToChat: (text) => handleInsertToComposer(text),
      onAnnotate: (anchor, point) => openComposer(child.id, anchor, point),
      onAnnotateBlock: hasInternalNoteButton
        ? () => openComposer(child.id, { kind: "block" })
        : undefined,
    });

    if (!child.title) {
      return body;
    }
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h5 className="text-xs font-medium text-muted-foreground">
            {child.title}
          </h5>
          <button
            type="button"
            onClick={() => openComposer(child.id, { kind: "block" })}
            title={`Add note on "${child.title}"`}
            className="rounded p-0.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
          >
            <Icon name="MessageSquarePlus" className="size-3" />
          </button>
        </div>
        {body}
      </div>
    );
  }

  function renderMountedBlock(
    block: ScratchpadBlock,
    variant: "card" | "compact",
  ) {
    const blockNotes = doc!.annotations.filter((a) => a.blockId === block.id);
    const flushBody =
      block.type === "code" || block.type === "diff" || block.type === "html";
    const hasInternalNoteButton =
      variant === "compact" &&
      (block.type === "code" ||
        block.type === "diff" ||
        block.type === "diagram" ||
        block.type === "chart" ||
        block.type === "compare");

    const isFramelessMarkdown =
      block.type === "markdown" && Boolean(block.frameless);
    const effectiveVariant: "card" | "compact" = isFramelessMarkdown
      ? "compact"
      : variant;
    const canDragBlock =
      variant === "card" &&
      editMode &&
      !presentMode &&
      !activeLayout &&
      Boolean(transport.reorderBlocks) &&
      (visibleBlocks.length > 1 || block.width === "half");

    return (
      <BlockShell
        key={block.id}
        threadId={threadId}
        block={block}
        annotations={blockNotes}
        showResolved={showResolved}
        annotationMode={annotationMode}
        flushBody={flushBody}
        variant={effectiveVariant}
        hasInternalNoteButton={hasInternalNoteButton}
        justUpdated={recentlyUpdatedIds.has(block.id)}
        rectBadgeLabels={rectBadgeLabels}
        draftRect={
          activeDraftRect?.blockId === block.id ? activeDraftRect.rect : null
        }
        hideRectOverlays={presentMode}
        editMode={editMode && !presentMode}
        draggableBlock={canDragBlock}
        isDragging={draggingBlockId === block.id}
        onDragStartBlock={(e) => {
          const target = e.target as HTMLElement | null;
          if (
            target &&
            (target.tagName === "INPUT" ||
              target.tagName === "TEXTAREA" ||
              target.tagName === "SELECT" ||
              target.isContentEditable ||
              target.closest("[contenteditable='true']"))
          ) {
            e.preventDefault();
            return;
          }
          setDraggingBlockId(block.id);
          setOpenInsertSlot(null);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", block.id);
          attachTiltedDragGhost(e, e.currentTarget);
        }}
        onDragEndBlock={() => {
          setDraggingBlockId(null);
          setDropSlot(null);
        }}
        onRenameTitle={
          transport.upsertBlock
            ? (nextTitle) => {
                const next = { ...block };
                if (nextTitle) {
                  next.title = nextTitle;
                } else {
                  delete next.title;
                }
                void handleUpdateBlock(next);
              }
            : undefined
        }
        onCopyBlockId={(id) => {
          void onCopyText(id).then((ok) => {
            if (ok) onToastSuccess(`Copied block ID: ${id}`);
          });
        }}
        onToggleWidth={
          transport.upsertBlock && variant === "card" && !activeLayout
            ? () => {
                if (block.width === "half") {
                  const next = { ...block, width: "full" as const };
                  delete next.column;
                  void handleUpdateBlock(next);
                  return;
                }
                const idx = visibleBlocks.findIndex((b) => b.id === block.id);
                const prev = idx > 0 ? visibleBlocks[idx - 1] : null;
                const defaultCol: "left" | "right" =
                  prev && prev.width === "half" && prev.column !== "right"
                    ? "right"
                    : "left";
                void handleUpdateBlock({
                  ...block,
                  width: "half",
                  column: defaultCol,
                });
              }
            : undefined
        }
        onRemoveBlock={
          transport.removeBlock
            ? () => void handleRemoveBlock(block.id)
            : undefined
        }
        headerActions={
          <BlockMenuButton
            block={block}
            themeVars={activeTheme.vars}
            onExportBlock={
              onExportHtml
                ? () =>
                    void onExportHtml(
                      threadId,
                      block.title ? `${doc!.title} — ${block.title}` : doc!.title,
                      captureRenderedDiagrams(),
                      { blockId: block.id },
                    )
                : undefined
            }
            onRemoveBlock={
              transport.removeBlock
                ? () => void handleRemoveBlock(block.id)
                : undefined
            }
            onCopyText={onCopyText}
            onToastSuccess={onToastSuccess}
          />
        }
        onStartAnnotate={(anchor, point) =>
          openComposer(block.id, anchor ?? { kind: "block" }, point)
        }
        onOpenSidebar={() => updateSidebarOpen(true)}
        onResolveAnnotation={(id, resolved) =>
          void handleResolveAnnotation(id, resolved)
        }
        onDeleteAnnotation={(id) => void handleDeleteAnnotation(id)}
        onReplyAnnotation={(id, body, images) =>
          handleReplyAnnotation(id, body, images)
        }
        onEditAnnotation={
          transport.updateAnnotation
            ? (id, body, images) => handleEditAnnotation(id, body, images)
            : undefined
        }
        onEditReply={
          transport.updateAnnotationReply
            ? (id, replyId, body, images) =>
                handleEditAnnotationReply(id, replyId, body, images)
            : undefined
        }
      >
        {renderBlockBody(projectBlockWithTasks(block, doc!.tasks ?? []), {
          threadId,
          editMode,
          autoFocus: justCreatedBlockId === block.id,
          themeId,
          themeMode: activeTheme.mode,
          themeVars: activeTheme.vars,
          annotations: blockNotes,
          onToggleChecklist: (itemId, status) =>
            void handleToggleChecklist(block, itemId, status),
          onEditChecklist: (action) => void handleEditChecklist(block, action),
          onSaveMarkdown: (content) => void handleUpdateMarkdown(block.id, content),
          onEditTableCell: (rowIndex, colKey, value) =>
            void handleUpdateTableCell(block.id, rowIndex, colKey, value),
          onEditTableRows: (action) => void handleEditTableRows(block.id, action),
          onUpdateTableColumns:
            transport.upsertBlock && block.type === "table"
              ? (columns, rows) =>
                  void handleUpdateBlock({ ...block, columns, rows })
              : undefined,
          onUpdateBlock: transport.upsertBlock
            ? (nextBlock) => void handleUpdateBlock(nextBlock)
            : undefined,
          onUpdateDecision: (patch) => void handleUpdateDecision(block.id, patch),
          onUpdateChoice: (questionId, patch) =>
            void handleUpdateChoice(block.id, questionId, patch),
          onUpdateInputs: (values) => void handleUpdateInputs(block.id, values),
          onMoveBoardCard: (cardId, targetColumnId, targetIndex) =>
            void handleMoveBoardCard(
              block,
              cardId,
              targetColumnId,
              targetIndex,
            ),
          onUpdateAcceptance: (itemId, status) =>
            void handleUpdateAcceptance(block.id, itemId, status),
          onSelectVariant: (selectedId) =>
            void handleSelectVariant(block.id, selectedId),
          onUpdateHtmlState: (state) => void handleUpdateHtmlState(block.id, state),
          onProposeToChat: (text) => handleInsertToComposer(text),
          onAnnotate: (anchor, point) => openComposer(block.id, anchor, point),
          onAnnotateBlock: hasInternalNoteButton
            ? () => openComposer(block.id, { kind: "block" })
            : undefined,
          renderChildBlock: renderSlideChildBlock,
          allAnnotations: doc!.annotations,
          jumpToSlideId:
            slideJump && slideJump.slideshowId === block.id
              ? slideJump.slideId
              : null,
        })}
      </BlockShell>
    );
  }

  const canvasBands = groupBlocksIntoBands(visibleBlocks);
  const draggingBlock = draggingBlockId
    ? visibleBlocks.find((b) => b.id === draggingBlockId) ?? null
    : null;

  function computeCanvasDropSlot(
    clientX: number,
    clientY: number,
  ): CanvasDropSlot | null {
    const container = canvasContentRef.current;
    if (!container || !draggingBlockId || !draggingBlock) return null;
    return computeBandDropSlot({
      container,
      visibleBlocks,
      canvasBands,
      draggingBlockId,
      draggingBlock,
      clientX,
      clientY,
    });
  }

  async function handleCanvasDrop(slot: CanvasDropSlot) {
    const sourceId = draggingBlockId;
    if (!sourceId) return;
    const sourceBlock = visibleBlocks.find((b) => b.id === sourceId);
    if (!sourceBlock) return;

    if (
      slot.kind === "column" &&
      sourceBlock.width === "half" &&
      (sourceBlock.column ?? "left") !== slot.column
    ) {
      await handleUpdateBlock({ ...sourceBlock, column: slot.column });
    }

    const currentIds = visibleBlocks.map((b) => b.id);
    const nextIds = currentIds.filter((id) => id !== sourceId);
    if (slot.insertBeforeBlockId === null) {
      nextIds.push(sourceId);
    } else {
      const targetIdx = nextIds.indexOf(slot.insertBeforeBlockId);
      if (targetIdx >= 0) {
        nextIds.splice(targetIdx, 0, sourceId);
      } else {
        nextIds.push(sourceId);
      }
    }
    const orderChanged = nextIds.some((id, i) => id !== currentIds[i]);
    if (orderChanged) {
      await handleReorderBlocks(nextIds, activePage?.id);
    }
  }

  const showSidebar =
    !presentMode &&
    !isMyNotesTab &&
    annotationMode === "sidebar" &&
    sidebarOpen &&
    !isFullBleedHtml;

  return (
    <div
      ref={rootRef}
      data-scratchpad-root={themeId}
      data-scratchpad-present={presentMode ? "true" : "false"}
      data-scratchpad-compact={isCompact ? "true" : "false"}
      style={rootStyle}
      onMouseDownCapture={(e) => {
        lastPointerRef.current = { x: e.clientX, y: e.clientY, ts: Date.now() };
      }}
      className="relative flex h-full flex-col overflow-hidden bg-background text-foreground"
    >
      {/* Floating exit button in Presentation mode */}
      {presentMode && (
        <div className="absolute right-4 top-3 z-30">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-7 gap-1.5 px-2.5 text-xs shadow-md"
            onClick={() => setPresentMode(false)}
          >
            <Icon name="X" className="size-3" />
            Exit reading mode
          </Button>
        </div>
      )}

      {/* Header bar */}
      {!presentMode && (
      <header
        className={
          isCompact
            ? "flex shrink-0 flex-col gap-1.5 border-b border-border bg-card/80 px-3 py-2"
            : "flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card/80 px-4 py-2.5"
        }
      >
        <div
          className={
            isCompact
              ? "flex min-w-0 items-center justify-between gap-2"
              : "min-w-0 flex-1 overflow-hidden"
          }
        >
          <div className={isCompact ? "min-w-0 flex-1" : "flex min-w-0 items-center gap-2"}>
            <h2
              className={`scratchpad-doc-title min-w-0 truncate font-semibold text-foreground ${
                isCompact ? "text-sm leading-tight" : "text-base"
              }`}
            >
              {doc.title}
            </h2>
            {!isCompact && pendingEditCount > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                <PencilSvg className="size-2.5" />
                {pendingEditCount} {pendingEditCount === 1 ? "edit" : "edits"}
              </span>
            )}
            {!isCompact && unresolvedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (annotationMode === "sidebar") {
                    updateSidebarOpen((v) => !v);
                    return;
                  }
                  const openNotes = doc.annotations.filter((a) => !a.resolved);
                  if (openNotes.length === 0) return;
                  const target = openNotes[noteJumpIndex % openNotes.length];
                  setNoteJumpIndex((i) => (i + 1) % openNotes.length);
                  handleJumpToBlock(target.blockId);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary transition hover:bg-primary/25"
                title={
                  annotationMode === "sidebar"
                    ? "Toggle notes side rail"
                    : "Jump to next unresolved note"
                }
              >
                <Icon name="MessageSquare" className="size-3" />
                {unresolvedCount} {unresolvedCount === 1 ? "note" : "notes"}
              </button>
            )}
            {isCompact && doc.subtitle && (
              <p className="truncate text-[11px] text-muted-foreground">
                {doc.subtitle}
              </p>
            )}
          </div>
          {isCompact && (pendingEditCount > 0 || unresolvedCount > 0) && (
            <div className="flex shrink-0 items-center gap-1">
              {pendingEditCount > 0 && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  <PencilSvg className="size-2.5" />
                  {pendingEditCount} {pendingEditCount === 1 ? "edit" : "edits"}
                </span>
              )}
              {unresolvedCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (annotationMode === "sidebar") {
                      updateSidebarOpen((v) => !v);
                      return;
                    }
                    const openNotes = doc.annotations.filter((a) => !a.resolved);
                    if (openNotes.length === 0) return;
                    const target = openNotes[noteJumpIndex % openNotes.length];
                    setNoteJumpIndex((i) => (i + 1) % openNotes.length);
                    handleJumpToBlock(target.blockId);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary transition hover:bg-primary/25"
                  title={
                    annotationMode === "sidebar"
                      ? "Open notes"
                      : "Jump to next unresolved note"
                  }
                >
                  <Icon name="MessageSquare" className="size-3" />
                  {unresolvedCount} {unresolvedCount === 1 ? "note" : "notes"}
                </button>
              )}
            </div>
          )}
          {!isCompact && doc.subtitle && (
            <p className="truncate text-xs text-muted-foreground">
              {doc.subtitle}
            </p>
          )}
        </div>

        <div
          className={
            isCompact
              ? "flex flex-wrap items-center justify-between gap-1.5"
              : "flex shrink-0 items-center gap-1"
          }
        >
          <div className={isCompact ? "flex items-center gap-0.5" : "contents"}>
          {/* Drag-a-box area annotation toggle */}
          {!isMyNotesTab && (
            <Button
              type="button"
              variant={areaAnnotateMode ? "secondary" : "ghost"}
              size="icon"
              className={`size-7 ${
                areaAnnotateMode
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              aria-label={
                areaAnnotateMode
                  ? "Exit area annotation mode (Esc)"
                  : "Annotate area — drag a box (A)"
              }
              onClick={toggleAreaAnnotateMode}
            >
              <BoxSelectSvg className="size-3.5" />
            </Button>
          )}

          {/* Add document-level note */}
          {!isFullBleedHtml && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              aria-label="Add document note"
              onClick={(e) =>
                openComposer(
                  "__canvas__",
                  { kind: "block" },
                  { x: e.clientX, y: e.clientY },
                )
              }
            >
              <Icon name="MessageSquarePlus" className="size-3.5" />
            </Button>
          )}

          {/* Add block dropdown */}
          {!isFullBleedHtml && !isMyNotesTab && transport.upsertBlock && (
            <div ref={addBlockRef} className="relative">
              <Button
                type="button"
                variant={addBlockOpen ? "secondary" : "ghost"}
                size="icon"
                className="size-7 text-muted-foreground hover:text-foreground"
                aria-label="Add block"
                onClick={() => setAddBlockOpen((v) => !v)}
              >
                <Icon name="Plus" className="size-3.5" />
              </Button>
              {addBlockOpen && (
                <div
                  className={
                    isCompact
                      ? "fixed inset-x-3 bottom-3 z-50 max-h-[75vh] overflow-y-auto rounded-lg border border-border bg-card p-1.5 text-xs text-card-foreground shadow-xl"
                      : "absolute right-0 top-8 z-50 w-56 rounded-lg border border-border bg-card p-1 text-xs text-card-foreground shadow-lg"
                  }
                >
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Add block{activePage ? ` to ${activePage.title}` : ""}
                  </div>
                  {USER_CREATABLE_BLOCKS.map((tpl) => (
                    <button
                      key={tpl.type}
                      type="button"
                      onClick={() =>
                        void handleInsertBlock(tpl.type, {
                          pageId: activePage?.id,
                        })
                      }
                      className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted"
                    >
                      <Icon
                        name={tpl.icon}
                        fallback={tpl.iconFallback}
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0">
                        <span className="block font-medium text-foreground">
                          {tpl.label}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          {tpl.description}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Edit in place toggle */}
          {!isFullBleedHtml && (
            <Button
              type="button"
              variant={editMode ? "secondary" : "ghost"}
              size="icon"
              className={`size-7 ${
                editMode
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              aria-label={editMode ? "Exit edit mode" : "Edit in place"}
              onClick={toggleEditMode}
            >
              <PencilSvg className="size-3.5" />
            </Button>
          )}

          {/* Expand / collapse side rail (shown only in side rail mode) */}
          {annotationMode === "sidebar" && !isFullBleedHtml && (
            <Button
              type="button"
              variant={sidebarOpen ? "secondary" : "ghost"}
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              aria-label={sidebarOpen ? "Collapse notes rail" : "Expand notes rail"}
              onClick={() => updateSidebarOpen((v) => !v)}
            >
              <Icon name="Columns2" className="size-3.5" />
            </Button>
          )}

          {/* Host-provided header actions (e.g. standalone session picker) */}
          {headerActions}

          {/* Settings popover menu (Theme, Show annotations, Clear) */}
          <div ref={settingsRef} className="relative">
            <Button
              type="button"
              variant={settingsOpen ? "secondary" : "ghost"}
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              aria-label="Scratchpad settings"
              onClick={() => setSettingsOpen((v) => !v)}
            >
              <Icon
                name="Settings"
                fallback="SlidersHorizontal"
                className="size-3.5"
              />
            </Button>

            {settingsOpen && (
              <div
                className={
                  isCompact
                    ? "fixed inset-x-3 bottom-3 z-50 max-h-[75vh] overflow-y-auto rounded-lg border border-border bg-card p-2 text-xs text-card-foreground shadow-xl"
                    : "absolute right-0 top-8 z-50 w-64 rounded-lg border border-border bg-card p-1.5 text-xs text-card-foreground shadow-lg"
                }
              >
                {settingsView === "help" ? (
                  <div className="max-h-[70vh] overflow-y-auto px-1 pb-1">
                    <button
                      type="button"
                      onClick={() => setSettingsView("main")}
                      className="mb-1.5 flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left font-medium text-foreground hover:bg-muted"
                    >
                      <span aria-hidden="true" className="text-sm leading-none text-muted-foreground">
                        ‹
                      </span>
                      <span>Help & shortcuts</span>
                    </button>

                    <div className="space-y-2.5 px-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      <div>
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-foreground">
                          Settings guide
                        </div>
                        <dl className="space-y-1.5">
                          <div>
                            <dt className="font-medium text-foreground">Proactive agent</dt>
                            <dd>Tells agents to reach for Scratchpad first for plans, diagrams, mockups, and comparisons instead of long chat walls.</dd>
                          </div>
                          <div>
                            <dt className="font-medium text-foreground">Auto-notify on edit</dt>
                            <dd>Sends your checklist toggles, cell edits, and notes straight to the agent without clicking Send.</dd>
                          </div>
                          <div>
                            <dt className="font-medium text-foreground">Split into sub-tabs</dt>
                            <dd>Controls how eagerly agents break long canvases into separate tabs (Compact, Balanced, or Long).</dd>
                          </div>
                          <div>
                            <dt className="font-medium text-foreground">Private Notes tab</dt>
                            <dd>Your own WYSIWYG pad — never shared with agents unless you explicitly copy or insert text.</dd>
                          </div>
                        </dl>
                      </div>

                      <div className="border-t border-border/60 pt-2">
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-foreground">
                          Keyboard shortcuts
                        </div>
                        <div className="space-y-1">
                          {(
                            [
                              ["A", "Annotate area (drag box)"],
                              ["E", "Toggle edit in place"],
                              ["P", "Toggle reading mode"],
                              ["B", "Toggle notes side rail"],
                              ["N", "Toggle Canvas / Notes"],
                              ["C", "Add document note"],
                              ["H", "Version history"],
                              ["1–9", "Jump to sub-tab"],
                              ["⌘Z", "Undo last revision"],
                              ["⌘K", "Switch session (web)"],
                              ["?", "Toggle this help"],
                              ["Esc", "Exit mode / close"],
                            ] as const
                          ).map(([k, desc]) => (
                            <div
                              key={k}
                              className="flex items-center justify-between gap-2"
                            >
                              <span>{desc}</span>
                              <kbd className="shrink-0 rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                                {k}
                              </kbd>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : settingsView === "fonts" ? (
                  <div className="max-h-[70vh] overflow-y-auto">
                    <button
                      type="button"
                      onClick={() => setSettingsView("main")}
                      className="mb-1 flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left font-medium text-foreground hover:bg-muted"
                    >
                      <span aria-hidden="true" className="text-sm leading-none text-muted-foreground">
                        ‹
                      </span>
                      <span>Fonts</span>
                    </button>

                    {/* Proportional font size scale */}
                    <div className="mb-1.5 flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2 py-1">
                      <span className="text-[11px] text-muted-foreground">
                        Size
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="Decrease font size"
                          disabled={fontPrefs.scale <= 0.85}
                          onClick={() =>
                            updateFontPrefs({
                              ...fontPrefs,
                              scale: Math.max(
                                0.85,
                                Number((fontPrefs.scale - 0.05).toFixed(2)),
                              ),
                            })
                          }
                          className="flex size-5 items-center justify-center rounded border border-border bg-background text-xs text-foreground hover:bg-muted disabled:opacity-40"
                        >
                          −
                        </button>
                        <button
                          type="button"
                          title="Reset to 100%"
                          onClick={() =>
                            updateFontPrefs({ ...fontPrefs, scale: 1 })
                          }
                          className="w-10 text-center font-mono text-[11px] tabular-nums text-foreground hover:text-primary"
                        >
                          {Math.round(fontPrefs.scale * 100)}%
                        </button>
                        <button
                          type="button"
                          aria-label="Increase font size"
                          disabled={fontPrefs.scale >= 1.4}
                          onClick={() =>
                            updateFontPrefs({
                              ...fontPrefs,
                              scale: Math.min(
                                1.4,
                                Number((fontPrefs.scale + 0.05).toFixed(2)),
                              ),
                            })
                          }
                          className="flex size-5 items-center justify-center rounded border border-border bg-background text-xs text-foreground hover:bg-muted disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Pairings
                    </div>
                    {FONT_PAIRINGS.map((pairing) => {
                      const active =
                        fontPrefs.heading === pairing.prefs.heading &&
                        fontPrefs.body === pairing.prefs.body &&
                        fontPrefs.mono === pairing.prefs.mono;
                      return (
                        <button
                          key={pairing.id}
                          type="button"
                          onClick={() =>
                            updateFontPrefs({
                              ...pairing.prefs,
                              scale: fontPrefs.scale,
                            })
                          }
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted ${
                            active
                              ? "font-medium text-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate">{pairing.label}</div>
                            <div className="truncate text-[10px] text-muted-foreground">
                              {pairing.subtitle}
                            </div>
                          </div>
                          {active && (
                            <Icon name="Check" className="size-3.5 shrink-0 text-primary" />
                          )}
                        </button>
                      );
                    })}

                    <div className="my-1 border-t border-border/60" />
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Headings
                    </div>
                    {HEADING_FONTS.map((f) => {
                      const active = fontPrefs.heading === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            updateFontPrefs({ ...fontPrefs, heading: f.id })
                          }
                          style={
                            f.id === "match" ? undefined : { fontFamily: f.family }
                          }
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition-colors hover:bg-muted ${
                            active
                              ? "font-medium text-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          <span className="truncate">{f.label}</span>
                          {active && (
                            <Icon name="Check" className="size-3.5 shrink-0 text-primary" />
                          )}
                        </button>
                      );
                    })}

                    <div className="my-1 border-t border-border/60" />
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Body
                    </div>
                    {BODY_FONTS.map((f) => {
                      const active = fontPrefs.body === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            updateFontPrefs({ ...fontPrefs, body: f.id })
                          }
                          style={{ fontFamily: f.family }}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition-colors hover:bg-muted ${
                            active
                              ? "font-medium text-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          <span className="truncate">{f.label}</span>
                          {active && (
                            <Icon name="Check" className="size-3.5 shrink-0 text-primary" />
                          )}
                        </button>
                      );
                    })}

                    <div className="my-1 border-t border-border/60" />
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Code
                    </div>
                    {MONO_FONTS.map((f) => {
                      const active = fontPrefs.mono === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            updateFontPrefs({ ...fontPrefs, mono: f.id })
                          }
                          style={{ fontFamily: f.family }}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition-colors hover:bg-muted ${
                            active
                              ? "font-medium text-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          <span className="truncate">{f.label}</span>
                          {active && (
                            <Icon name="Check" className="size-3.5 shrink-0 text-primary" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <>
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Theme
                    </div>
                    {SCRATCHPAD_THEME_ORDER.map((id) => {
                      const t = SCRATCHPAD_THEMES[id];
                      const active = themeId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => selectTheme(id)}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted ${
                            active ? "font-medium text-foreground" : "text-muted-foreground"
                          }`}
                        >
                          <span>{t.label}</span>
                          {active && <Icon name="Check" className="size-3.5 text-primary" />}
                        </button>
                      );
                    })}

                    <div className="my-1 border-t border-border/60" />
                    <button
                      type="button"
                      onClick={() => setSettingsView("fonts")}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span>Fonts</span>
                      <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <span className="max-w-24 truncate">
                          {fontPrefsSummary(fontPrefs)}
                        </span>
                        <span aria-hidden="true" className="text-sm leading-none">
                          ›
                        </span>
                      </span>
                    </button>

                    <div className="my-1 border-t border-border/60" />

                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Show notes
                    </div>
                    {ANNOTATION_MODE_ORDER.map((mode) => {
                      const active = annotationMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => selectAnnotationMode(mode)}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted ${
                            active ? "font-medium text-foreground" : "text-muted-foreground"
                          }`}
                        >
                          <span>{ANNOTATION_MODE_LABELS[mode]}</span>
                          {active && <Icon name="Check" className="size-3.5 text-primary" />}
                        </button>
                      );
                    })}

                    {annotationMode !== "sidebar" && resolvedCount > 0 && (
                      <>
                        <div className="my-1 border-t border-border/60" />
                        <button
                          type="button"
                          onClick={() => setShowResolved((v) => !v)}
                          className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <span>Show resolved ({resolvedCount})</span>
                          {showResolved && <Icon name="Check" className="size-3.5 text-primary" />}
                        </button>
                      </>
                    )}

                    <div className="my-1 border-t border-border/60" />

                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      View
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        setEditMode(false);
                        setPresentMode((v) => !v);
                      }}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span>Reading / present mode</span>
                      <span className="flex items-center gap-1.5">
                        <kbd className="rounded border border-border/70 bg-muted/50 px-1 font-mono text-[10px] text-muted-foreground">
                          P
                        </kbd>
                        {presentMode && <Icon name="Check" className="size-3.5 text-primary" />}
                      </span>
                    </button>

                    <div className="my-1 border-t border-border/60" />

                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Agent
                    </div>
                    <button
                      type="button"
                      onClick={toggleProactiveAgent}
                      className="flex w-full items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span className="min-w-0">
                        <span className="block text-foreground/90">Proactive agent</span>
                        <span className="block text-[10px] leading-snug text-muted-foreground">
                          Nudge agents to use Scratchpad for plans & mockups
                        </span>
                      </span>
                      {proactiveAgent && (
                        <Icon name="Check" className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={toggleAutoNotify}
                      className="flex w-full items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span className="min-w-0">
                        <span className="block text-foreground/90">Auto-notify on edit</span>
                        <span className="block text-[10px] leading-snug text-muted-foreground">
                          Send your edits to the agent automatically
                        </span>
                      </span>
                      {autoNotify && (
                        <Icon name="Check" className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      )}
                    </button>
                    <div className="mt-1 px-2 py-1">
                      <div className="text-[10px] font-medium text-foreground/90">
                        Split into sub-tabs
                      </div>
                      <div className="mb-1 text-[10px] leading-snug text-muted-foreground">
                        How eagerly agents split long canvases into pages
                      </div>
                      <div className="grid grid-cols-3 gap-0.5 rounded-md border border-border/70 bg-muted/40 p-0.5">
                        {(
                          [
                            { id: "compact", label: "Compact" },
                            { id: "balanced", label: "Balanced" },
                            { id: "long", label: "Long" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => selectPageSplitThreshold(opt.id)}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                              pageSplitThreshold === opt.id
                                ? "bg-background text-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="my-1 border-t border-border/60" />

                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Editing
                    </div>
                    {doc.layout && (
                      <button
                        type="button"
                        onClick={() => {
                          setSettingsOpen(false);
                          setSourceDraft(doc.layout ?? "");
                          setSourceEditorOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Icon name="Code" className="size-3.5" />
                        <span>Edit HTML source</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        void openHistory();
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span className="flex items-center gap-2">
                        <Icon name="RotateCcw" className="size-3.5" />
                        <span>Version history</span>
                      </span>
                      <kbd className="rounded border border-border/70 bg-muted/50 px-1 font-mono text-[10px] text-muted-foreground">
                        H
                      </kbd>
                    </button>
                    {onExportHtml && (
                      <button
                        type="button"
                        onClick={() => {
                          setSettingsOpen(false);
                          void onExportHtml(
                            threadId,
                            doc.title,
                            captureRenderedDiagrams(),
                          );
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Icon name="Download" fallback="ArrowDown" className="size-3.5 shrink-0" />
                        <span>Export HTML</span>
                      </button>
                    )}
                    {!isMyNotesTab &&
                      (hasMultiplePages ||
                        (visibleBlocks.length === 1 &&
                          visibleBlocks[0].type === "html")) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsOpen(false);
                            if (
                              visibleBlocks.length === 1 &&
                              visibleBlocks[0].type === "html"
                            ) {
                              downloadStandaloneHtmlBlock(
                                visibleBlocks[0],
                                activeTheme.vars,
                              );
                              onToastSuccess("Exported current HTML");
                            } else if (onExportHtml && activePage) {
                              void onExportHtml(
                                threadId,
                                `${doc.title} — ${activePage.title}`,
                                captureRenderedDiagrams(),
                                { pageId: activePage.id },
                              );
                            }
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <Icon name="FileCode" fallback="Download" className="size-3.5 shrink-0" />
                          <span>Export HTML (Current)</span>
                        </button>
                      )}

                    <div className="my-1 border-t border-border/60" />
                    <button
                      type="button"
                      onClick={() => setSettingsView("help")}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span className="flex items-center gap-2">
                        <Icon name="HelpCircle" fallback="Info" className="size-3.5" />
                        <span>Help & shortcuts</span>
                      </span>
                      <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <kbd className="rounded border border-border/70 bg-muted/50 px-1 font-mono text-[10px]">
                          ?
                        </kbd>
                        <span aria-hidden="true" className="text-sm leading-none">
                          ›
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        void handleClear();
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-destructive transition-colors hover:bg-destructive/10"
                    >
                      <Icon name="Trash2" className="size-3.5" />
                      <span>Clear scratchpad</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          </div>

          {/* Always-visible Insert & Send actions */}
          <div className={isCompact ? "flex shrink-0 items-center gap-1" : "contents"}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            aria-label="Insert scratchpad notes & edits into composer"
            onClick={() => handleInsertToComposer()}
          >
            <Icon name="CornerDownLeft" className="size-3" />
            Insert
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            disabled={sending}
            aria-label="Send scratchpad notes & edits to agent now"
            onClick={() => void handleSendToAgent()}
          >
            <Icon name="ArrowUp" className="size-3" />
            Send{totalPendingCount > 0 ? ` (${totalPendingCount})` : ""}
          </Button>
          </div>
        </div>
      </header>
      )}

      {/* Sub-tabs bar (agent pages + private My Notes pad) */}
      {!presentMode && (hasMultiplePages || PersonalNotesComp) && (
        <div
          className={`flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-card/50 text-xs ${
            isCompact ? "px-3 py-1.5" : "px-4 py-1"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {hasMultiplePages ? (
              pages.map((p) => {
                const isActive = !isMyNotesTab && activePage?.id === p.id;
                const { openChoices, openAnnotations, total } =
                  getPageOpenActionCounts(doc, p);
                const tooltipParts: string[] = [];
                if (openChoices > 0) {
                  tooltipParts.push(
                    `${openChoices} unanswered choice${openChoices === 1 ? "" : "s"}`,
                  );
                }
                if (openAnnotations > 0) {
                  tooltipParts.push(
                    `${openAnnotations} open note${openAnnotations === 1 ? "" : "s"}`,
                  );
                }
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActiveTab(p.id)}
                    title={
                      tooltipParts.length > 0
                        ? tooltipParts.join(", ")
                        : undefined
                    }
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                      isActive
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    }`}
                  >
                    <span>{p.title}</span>
                    {total > 0 && (
                      <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/15 px-1 text-[10px] font-semibold text-primary">
                        {total}
                      </span>
                    )}
                  </button>
                );
              })
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab("__canvas__")}
                className={`shrink-0 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  !isMyNotesTab
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
              >
                Canvas
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {hasMultiplePages && (
              <button
                type="button"
                onClick={() => {
                  if (isMyNotesTab && pages[0]) setActiveTab(pages[0].id);
                  setPresentMode(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                title="Present pages as a slide deck (P)"
              >
                <Icon name="Maximize2" className="size-3" />
                <span>Present</span>
              </button>
            )}
            {PersonalNotesComp && (
              <button
                type="button"
                onClick={() => setActiveTab("__my_notes__")}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  isMyNotesTab
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
                title="Private WYSIWYG scratchpad — hidden from agents"
              >
                <span>Notes</span>
                {hasPersonalNotesContent && (
                  <span className="size-1.5 rounded-full bg-primary" />
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Edit mode formatting rail pinned outside the scroll container so toggling Edit never shifts scroll */}
      {editMode && !presentMode && !isFullBleedHtml && !isMyNotesTab && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-primary/25 bg-card px-4 py-1.5 text-xs text-foreground">
          <div className="flex items-center gap-0.5">
            {(
              [
                { kind: "bold", label: "B", title: "Bold (⌘B)", cls: "font-bold" },
                { kind: "italic", label: "I", title: "Italic (⌘I)", cls: "italic" },
                { kind: "underline", label: "U", title: "Underline (⌘U)", cls: "underline" },
                { kind: "strike", label: "S", title: "Strikethrough", cls: "line-through" },
                { kind: "code", label: "</>", title: "Inline code", cls: "font-mono text-[10px]" },
                { kind: "highlight", label: null, title: "Highlight", cls: "" },
              ] as const
            ).map((btn) => {
              const supported = isFormatSupported(activeFormats.target, btn.kind);
              const isActive = supported && activeFormats[btn.kind];
              return (
                <button
                  key={btn.kind}
                  type="button"
                  disabled={!supported}
                  title={
                    supported
                      ? btn.title
                      : activeFormats.target === "markdown"
                        ? `${btn.title} (not available in Markdown)`
                        : `${btn.title} (click into a Markdown or text block)`
                  }
                  aria-label={btn.title}
                  aria-pressed={isActive}
                  onMouseDown={(e) => {
                    if (!supported) return;
                    // Prevent losing focus/selection in the focused editor
                    e.preventDefault();
                    applyWysiwygFormat(btn.kind);
                    setActiveFormats(readActiveFormats());
                  }}
                  className={`flex h-6 min-w-6 items-center justify-center rounded px-1.5 text-[11px] transition-colors ${btn.cls} ${
                    !supported
                      ? "cursor-not-allowed text-muted-foreground opacity-35"
                      : isActive
                        ? "bg-primary/15 text-primary ring-1 ring-primary/35"
                        : "text-foreground hover:bg-muted"
                  }`}
                >
                  {btn.kind === "highlight" ? (
                    <HighlighterSvg className="size-3.5" />
                  ) : (
                    btn.label
                  )}
                </button>
              );
            })}
            <span className="mx-1.5 h-3.5 w-px bg-border" />
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              {autoNotify ? "Auto-notify on" : "Edits batch until Send"}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-6 px-2.5 text-[11px]"
            onClick={toggleEditMode}
          >
            Done
          </Button>
        </div>
      )}

      {/* Area annotation mode rail */}
      {areaAnnotateMode && !presentMode && !isMyNotesTab && (
        <AreaAnnotationBanner onDone={exitAreaAnnotateMode} />
      )}

      {/* Main area + optional Plannotator-style Notes Sidebar */}
      <AnnotationUiProvider
        value={{
          annotations: doc.annotations,
          annotationMode,
          sidebarOpen: showSidebar,
          hoveredAnnotationIds,
          setHoveredAnnotationIds,
          focusedAnnotationIds,
          onPinClick: handlePinClick,
        }}
      >
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {isMyNotesTab && PersonalNotesComp ? (
          <div className="min-h-0 flex-1 overflow-hidden">
            <PersonalNotesComp
              sessionId={threadId}
              initialHtml={personalNotesHtml}
              onSave={handleSavePersonalNotes}
              onInsertToChat={onInsertToChat}
              onCopyText={onCopyText}
              onUploadImage={async (dataUrl) => {
                const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
                return transport.resolveNoteImageUrl(uploaded.path);
              }}
            />
          </div>
        ) : (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {isFullBleedHtml && visibleBlocks[0]?.type === "html" ? (
              <div ref={fullBleedWrapRef} className="relative min-h-0 flex-1">
                <HtmlBlock
                  block={visibleBlocks[0]}
                  fullBleed
                  themeVars={activeTheme.vars}
                  onUpdateState={(state) =>
                    void handleUpdateHtmlState(visibleBlocks[0].id, state)
                  }
                  onProposeToChat={(text) => handleInsertToComposer(text)}
                />
                {renderRectLayer(
                  doc.annotations.filter(
                    (a) => a.blockId === visibleBlocks[0].id,
                  ),
                  visibleBlocks[0].id,
                )}
              </div>
            ) : activeLayout ? (
              <div
                ref={scrollContainerRef}
                className="scratchpad-scaled min-h-0 flex-1 overflow-y-auto"
              >
                <div
                  ref={canvasContentRef}
                  className={
                    presentMode
                      ? "relative mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-8 sm:py-8"
                      : isCompact
                        ? "relative mx-auto max-w-4xl space-y-4 px-3 py-3"
                        : "relative mx-auto max-w-4xl space-y-5 px-5 py-4"
                  }
                >
            {presentMode && (
              <div className="border-b border-border/60 pb-4">
                <h1 className="scratchpad-doc-title text-2xl font-semibold text-foreground">
                  {doc.title}
                </h1>
                {doc.subtitle && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {doc.subtitle}
                  </p>
                )}
              </div>
            )}
            <HtmlLayoutRenderer
              layout={activeLayout}
              scopeId={threadId}
              editMode={editMode}
              onUpdateLayout={(nextLayout, meta) =>
                void handleUpdateLayout(nextLayout, meta)
              }
              renderBlock={(blockId, { framed }) => {
                const block = blocksById.get(blockId);
                if (!block) return null;
                return renderMountedBlock(block, framed ? "card" : "compact");
              }}
              onAnnotateCanvas={(anchor, point) =>
                openComposer("__canvas__", anchor, point)
              }
            />

            {annotationMode === "inline" &&
              canvasAnnotations.some((a) => showResolved || !a.resolved) && (
                <section className="overflow-hidden rounded-lg border border-border bg-card">
                  <div className="border-b border-border/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                    Canvas notes
                  </div>
                  <div className="p-2">
                    <AnnotationThread
                      threadId={threadId}
                      scopeLabel="Canvas"
                      annotations={canvasAnnotations}
                      showResolved={showResolved}
                      onResolve={(id, resolved) =>
                        void handleResolveAnnotation(id, resolved)
                      }
                      onDelete={(id) => void handleDeleteAnnotation(id)}
                      onReply={(id, body, images) =>
                        handleReplyAnnotation(id, body, images)
                      }
                      onEdit={
                        transport.updateAnnotation
                          ? (id, body, images) =>
                              handleEditAnnotation(id, body, images)
                          : undefined
                      }
                      onEditReply={
                        transport.updateAnnotationReply
                          ? (id, replyId, body, images) =>
                              handleEditAnnotationReply(id, replyId, body, images)
                          : undefined
                      }
                    />
                  </div>
                </section>
              )}

            {unplacedBlocks.length > 0 && (
              <div className="space-y-3 border-t border-border/50 pt-3">
                {unplacedBlocks.map((block) =>
                  renderMountedBlock(block, "card"),
                )}
              </div>
            )}

            {editMode && !presentMode && transport.upsertBlock && (
              <BlockInsertDivider
                tall
                isOpen={openInsertSlot === "__layout_end__"}
                onToggle={() =>
                  setOpenInsertSlot((cur) =>
                    cur === "__layout_end__" ? null : "__layout_end__",
                  )
                }
                onClose={() => setOpenInsertSlot(null)}
                onInsert={(type) =>
                  void handleInsertBlock(type, {
                    pageId: activePage?.id,
                  })
                }
              />
            )}

            {annotationMode === "inline" && hasVisibleOrphans && (
              <section className="overflow-hidden rounded-lg border border-dashed border-border bg-muted/20">
                <div className="border-b border-border/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                  Notes from removed blocks
                </div>
                <div className="p-2">
                  <AnnotationThread
                    threadId={threadId}
                    scopeLabel="Removed block"
                    annotations={orphanedAnnotations}
                    showResolved={showResolved}
                    onResolve={(id, resolved) =>
                      void handleResolveAnnotation(id, resolved)
                    }
                    onDelete={(id) => void handleDeleteAnnotation(id)}
                    onEdit={
                      transport.updateAnnotation
                        ? (id, body, images) =>
                            handleEditAnnotation(id, body, images)
                        : undefined
                    }
                    onEditReply={
                      transport.updateAnnotationReply
                        ? (id, replyId, body, images) =>
                            handleEditAnnotationReply(id, replyId, body, images)
                        : undefined
                    }
                  />
                </div>
              </section>
            )}
            {renderRectLayer(canvasRectAnnotations, "__canvas__")}
            </div>
          </div>
        ) : (
          <div
            ref={scrollContainerRef}
            className="scratchpad-scaled min-h-0 flex-1 overflow-y-auto"
          >
            <div
              ref={canvasContentRef}
              onDragOver={(e) => {
                if (!draggingBlockId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const next = computeCanvasDropSlot(e.clientX, e.clientY);
                setDropSlot((cur) =>
                  JSON.stringify(cur) === JSON.stringify(next) ? cur : next,
                );
              }}
              onDrop={(e) => {
                if (!draggingBlockId) return;
                e.preventDefault();
                const slot =
                  computeCanvasDropSlot(e.clientX, e.clientY) ?? dropSlot;
                setDraggingBlockId(null);
                setDropSlot(null);
                if (slot) void handleCanvasDrop(slot);
              }}
              className={
                presentMode
                  ? "relative mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-8 sm:py-8"
                  : isCompact
                    ? editMode
                      ? "relative mx-auto max-w-4xl space-y-1.5 px-3 py-2.5"
                      : "relative mx-auto max-w-4xl space-y-3.5 px-3 py-3"
                    : editMode
                      ? "relative mx-auto max-w-4xl space-y-1.5 px-5 py-3"
                      : "relative mx-auto max-w-4xl space-y-4 px-5 py-4"
              }
            >
            {dropSlot?.kind === "band" && dropSlot.bandBoundary === 0 && (
              <DropIndicatorLine />
            )}
            {editMode &&
              !presentMode &&
              !draggingBlockId &&
              transport.upsertBlock &&
              visibleBlocks.length > 0 && (
                <BlockInsertDivider
                  isOpen={openInsertSlot === "__start__"}
                  onToggle={() =>
                    setOpenInsertSlot((cur) =>
                      cur === "__start__" ? null : "__start__",
                    )
                  }
                  onClose={() => setOpenInsertSlot(null)}
                  onInsert={(type) =>
                    void handleInsertBlock(type, {
                      pageId: activePage?.id,
                      position: "start",
                    })
                  }
                />
              )}

            {canvasBands.map((band, bandIdx) => {
              const lastBlockIdInBand =
                band.kind === "full"
                  ? band.block.id
                  : band.blocks[band.blocks.length - 1].id;
              const showBandDropAfter =
                dropSlot?.kind === "band" &&
                dropSlot.bandBoundary === bandIdx + 1;

              return (
                <div
                  key={
                    band.kind === "full"
                      ? band.block.id
                      : `band_${band.blocks[0].id}`
                  }
                  className="relative"
                >
                  {band.kind === "full" ? (
                    <div data-scratchpad-band={bandIdx}>
                      {renderMountedBlock(band.block, "card")}
                    </div>
                  ) : (
                    <div
                      data-scratchpad-band={bandIdx}
                      className={
                        isCompact
                          ? "grid grid-cols-1 gap-3"
                          : "grid grid-cols-1 gap-3 sm:grid-cols-2"
                      }
                    >
                      {(["left", "right"] as const).map((col) => {
                        const colBlocks =
                          col === "left" ? band.left : band.right;
                        const visibleColBlocks = colBlocks.filter(
                          (b) => b.id !== draggingBlockId,
                        );
                        const isColTarget =
                          dropSlot?.kind === "column" &&
                          dropSlot.bandIdx === bandIdx &&
                          dropSlot.column === col;

                        return (
                          <div
                            key={col}
                            className={`flex min-h-12 flex-col gap-2 rounded-lg transition-colors ${
                              isColTarget && dropSlot.isEmptyColumn
                                ? "border-2 border-dashed border-primary/50 bg-primary/5 p-2"
                                : draggingBlock?.width === "half" &&
                                    visibleColBlocks.length === 0
                                  ? "border border-dashed border-border/70 bg-muted/15 p-2"
                                  : ""
                            }`}
                          >
                            {isColTarget &&
                              !dropSlot.isEmptyColumn &&
                              dropSlot.colSlotIdx === 0 && (
                                <DropIndicatorLine />
                              )}
                            {colBlocks.map((b) => {
                              const nonDraggedIdx = visibleColBlocks.findIndex(
                                (vb) => vb.id === b.id,
                              );
                              const showAfterThis =
                                isColTarget &&
                                !dropSlot.isEmptyColumn &&
                                nonDraggedIdx >= 0 &&
                                dropSlot.colSlotIdx === nonDraggedIdx + 1;
                              return (
                                <div key={b.id} className="space-y-1">
                                  {renderMountedBlock(b, "card")}
                                  {showAfterThis && <DropIndicatorLine />}
                                </div>
                              );
                            })}
                            {visibleColBlocks.length === 0 &&
                              draggingBlock?.width === "half" && (
                                <div className="flex flex-1 items-center justify-center py-4 text-[11px] text-muted-foreground">
                                  {isColTarget
                                    ? "Drop in this column"
                                    : "Empty column"}
                                </div>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {showBandDropAfter && <DropIndicatorLine />}

                  {editMode &&
                    !presentMode &&
                    !draggingBlockId &&
                    transport.upsertBlock &&
                    bandIdx < canvasBands.length - 1 && (
                      <div className="pt-1">
                        <BlockInsertDivider
                          isOpen={openInsertSlot === lastBlockIdInBand}
                          onToggle={() =>
                            setOpenInsertSlot((cur) =>
                              cur === lastBlockIdInBand
                                ? null
                                : lastBlockIdInBand,
                            )
                          }
                          onClose={() => setOpenInsertSlot(null)}
                          onInsert={(type) =>
                            void handleInsertBlock(type, {
                              pageId: activePage?.id,
                              afterBlockId: lastBlockIdInBand,
                            })
                          }
                        />
                      </div>
                    )}
                </div>
              );
            })}

            {editMode &&
              !presentMode &&
              !draggingBlockId &&
              transport.upsertBlock && (
                <BlockInsertDivider
                  tall
                  isOpen={openInsertSlot === "__end__"}
                onToggle={() =>
                  setOpenInsertSlot((cur) =>
                    cur === "__end__" ? null : "__end__",
                  )
                }
                onClose={() => setOpenInsertSlot(null)}
                onInsert={(type) =>
                  void handleInsertBlock(type, {
                    pageId: activePage?.id,
                  })
                }
              />
            )}

            {annotationMode === "inline" && hasVisibleOrphans && (
              <section className="overflow-hidden rounded-lg border border-dashed border-border bg-muted/20">
                <div className="border-b border-border/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                  Notes from removed blocks
                </div>
                <div className="p-2">
                  <AnnotationThread
                    threadId={threadId}
                    scopeLabel="Removed block"
                    annotations={orphanedAnnotations}
                    showResolved={showResolved}
                    onResolve={(id, resolved) =>
                      void handleResolveAnnotation(id, resolved)
                    }
                    onDelete={(id) => void handleDeleteAnnotation(id)}
                    onEdit={
                      transport.updateAnnotation
                        ? (id, body, images) =>
                            handleEditAnnotation(id, body, images)
                        : undefined
                    }
                    onEditReply={
                      transport.updateAnnotationReply
                        ? (id, replyId, body, images) =>
                            handleEditAnnotationReply(id, replyId, body, images)
                        : undefined
                    }
                  />
                </div>
              </section>
            )}
            {renderRectLayer(canvasRectAnnotations, "__canvas__")}
            </div>
          </div>
        )}

            <AreaDragOverlay
              active={areaAnnotateMode && !presentMode}
              dragBox={dragBox}
              onDragChange={setDragBox}
              onStartDrag={() => setComposeReq(null)}
              onFinishDrag={(selection) =>
                void finishAreaDrag(selection, {
                  isFullBleedHtml,
                  fullBleedBlockId: visibleBlocks[0]?.id,
                  activePageId: activePage?.id,
                })
              }
            />
          </div>
        )}

        {showSidebar && (
          <NotesSidebar
            threadId={threadId}
            blocks={doc.blocks}
            annotations={doc.annotations}
            width={railWidth}
            fullScreen={isCompact}
            onResize={(nextW) => {
              const rounded = Math.round(nextW);
              setRailWidth(rounded);
              if (railSaveTimerRef.current) {
                clearTimeout(railSaveTimerRef.current);
              }
              railSaveTimerRef.current = setTimeout(() => {
                persistPrefs({ railWidth: rounded });
              }, 200);
            }}
            onResolve={(id, resolved) =>
              void handleResolveAnnotation(id, resolved)
            }
            onDelete={(id) => void handleDeleteAnnotation(id)}
            onReply={(id, body, images) =>
              handleReplyAnnotation(id, body, images)
            }
            onEdit={
              transport.updateAnnotation
                ? (id, body, images) => handleEditAnnotation(id, body, images)
                : undefined
            }
            onEditReply={
              transport.updateAnnotationReply
                ? (id, replyId, body, images) =>
                    handleEditAnnotationReply(id, replyId, body, images)
                : undefined
            }
            onAddDocumentNote={(point) =>
              openComposer("__canvas__", { kind: "block" }, point)
            }
            onJumpToBlock={handleJumpToBlock}
            hoveredAnnotationIds={hoveredAnnotationIds}
            focusedAnnotationIds={focusedAnnotationIds}
            onHoverAnnotations={setHoveredAnnotationIds}
            onClose={() => updateSidebarOpen(false)}
          />
        )}
      </div>
      </AnnotationUiProvider>

      {/* Multi-page Present Mode bottom deck bar */}
      {presentMode && hasMultiplePages && (() => {
        const curIdx = Math.max(
          0,
          pages.findIndex((p) => p.id === activePage?.id),
        );
        const pct = ((curIdx + 1) / pages.length) * 100;
        return (
          <div className="shrink-0 border-t border-border/60 bg-card/85">
            <div className="h-0.5 w-full bg-muted/40">
              <div
                className="h-full bg-primary transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={curIdx === 0}
                onClick={() => setActiveTab(pages[curIdx - 1].id)}
              >
                ‹ Prev
              </Button>
              <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
                {pages.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActiveTab(p.id)}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      idx === curIdx
                        ? "bg-primary/15 text-primary"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    }`}
                  >
                    {idx + 1}. {p.title}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {curIdx + 1}/{pages.length}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={curIdx === pages.length - 1}
                  onClick={() => setActiveTab(pages[curIdx + 1].id)}
                >
                  Next ›
                </Button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Item-scoped anchored note popover (opens when clicking a note pin on an item) */}
      {anchorPopover && (() => {
        const targetKey = anchorKey(anchorPopover.anchor);
        const scopedNotes = doc.annotations.filter(
          (a) =>
            a.blockId === anchorPopover.blockId &&
            anchorKey(a.anchor) === targetKey &&
            (showResolved || !a.resolved),
        );
        const targetBlock = blocksById.get(anchorPopover.blockId);
        const targetLabel =
          formatAnchorLabel(anchorPopover.anchor) ??
          blockLabel(targetBlock, anchorPopover.blockId);
        return (
          <div
            ref={anchorPopoverRef}
            style={{
              left: anchorPopover.left,
              top: anchorPopover.top,
              width: "min(340px, calc(100vw - 24px))",
            }}
            className="fixed z-50 rounded-lg border border-border bg-card text-card-foreground shadow-xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/50 px-2.5 py-1.5">
              <span className="truncate text-[11px] font-medium text-muted-foreground">
                {targetLabel}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    const { blockId, anchor, left, top } = anchorPopover;
                    setAnchorPopover(null);
                    openComposer(blockId, anchor, { x: left, y: top });
                  }}
                >
                  <Icon name="MessageSquarePlus" className="size-2.5" />
                  Add
                </Button>
                <button
                  type="button"
                  onClick={() => setAnchorPopover(null)}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Close notes popover"
                >
                  <Icon name="X" className="size-3" />
                </button>
              </div>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-2">
            {scopedNotes.length === 0 ? (
              <p className="py-2 text-center text-xs text-muted-foreground">
                No open notes on this item.
              </p>
            ) : (
              <AnnotationThread
                threadId={threadId}
                annotations={scopedNotes}
                showResolved={showResolved}
                onResolve={(id, resolved) =>
                  void handleResolveAnnotation(id, resolved)
                }
                onDelete={(id) => void handleDeleteAnnotation(id)}
                onReply={(id, body, images) =>
                  handleReplyAnnotation(id, body, images)
                }
                onEdit={
                  transport.updateAnnotation
                    ? (id, body, images) =>
                        handleEditAnnotation(id, body, images)
                    : undefined
                }
                onEditReply={
                  transport.updateAnnotationReply
                    ? (id, replyId, body, images) =>
                        handleEditAnnotationReply(id, replyId, body, images)
                    : undefined
                }
              />
            )}
            </div>
          </div>
        );
      })()}

      {/* Anchored floating note composer — never jumps to the bottom of the page */}
      {composeReq && (
        <FloatingNoteComposer
          threadId={threadId}
          request={composeReq}
          onCancel={() => setComposeReq(null)}
          onSubmit={(body, anchor, images) =>
            handleAddAnnotation(composeReq.blockId, body, anchor, images)
          }
        />
      )}

      {/* Raw HTML layout source editor modal */}
      {sourceEditorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-xs"
          onClick={() => setSourceEditorOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-[75vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <span className="text-xs font-semibold text-foreground">
                Edit HTML Layout Source
              </span>
              <button
                type="button"
                onClick={() => setSourceEditorOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <Icon name="X" className="size-3.5" />
              </button>
            </div>
            <textarea
              value={sourceDraft}
              onChange={(e) => setSourceDraft(e.target.value)}
              className="min-h-0 flex-1 resize-none bg-background p-3 font-mono text-xs text-foreground focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2 border-t border-border px-3 py-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setSourceEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 px-3 text-xs"
                onClick={async () => {
                  await handleUpdateLayout(sourceDraft, {
                    summary: "Edited HTML layout source",
                  });
                  setSourceEditorOpen(false);
                  onToastSuccess("Saved HTML layout");
                }}
              >
                Save layout
              </Button>
            </div>
          </div>
        </div>
      )}
      {/* Version history modal */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-xs"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[70vh] w-full max-w-md flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
              <span className="text-xs font-semibold text-foreground">
                Version History (⌘Z to undo)
              </span>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <Icon name="X" className="size-3.5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-border/50 overflow-y-auto">
              {revisions.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  No saved revisions yet.
                </div>
              ) : (
                revisions.map((rev) => {
                  const isCurrent = rev.revision === doc.revision;
                  return (
                    <div
                      key={rev.revision}
                      className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <span className="font-mono text-[11px] text-primary">
                            rev {rev.revision}
                          </span>
                          <span className="truncate">{rev.title}</span>
                          {isCurrent && (
                            <span className="rounded bg-primary/15 px-1.5 py-0.2 text-[10px] text-primary">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {rev.blockCount} block(s) ·{" "}
                          {new Date(rev.updatedAt).toLocaleTimeString()}
                        </div>
                      </div>
                      {!isCurrent && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => void handleRestoreRevision(rev.revision)}
                        >
                          Restore
                        </Button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function renderBlockBody(
  block: ScratchpadBlock,
  handlers: {
    threadId: string;
    editMode: boolean;
    autoFocus?: boolean;
    themeId: ScratchpadThemeId;
    themeMode: "light" | "dark" | "inherit";
    themeVars: Record<string, string>;
    annotations: ScratchpadDocument["annotations"];
    onToggleChecklist: (itemId: string, status: ChecklistStatus) => void;
    onEditChecklist: (
      action:
        | { kind: "add"; title: string; detail?: string; tag?: string }
        | {
            kind: "edit";
            itemId: string;
            title: string;
            detail?: string;
            tag?: string;
          }
        | { kind: "remove"; itemId: string }
        | { kind: "reorder"; itemIds: string[] },
    ) => void;
    onSaveMarkdown: (content: string) => void;
    onEditTableCell: (
      rowIndex: number,
      colKey: string,
      value: string | number | boolean | null,
    ) => void;
    onEditTableRows: (
      action: { kind: "add" } | { kind: "remove"; rowIndex: number },
    ) => void;
    onUpdateTableColumns?: (
      columns: Extract<ScratchpadBlock, { type: "table" }>["columns"],
      rows: Extract<ScratchpadBlock, { type: "table" }>["rows"],
    ) => void;
    onUpdateBlock?: (next: ScratchpadBlock) => void;
    onUpdateDecision: (patch: {
      weights?: Record<string, number>;
      selectedOptionId?: string | null;
    }) => void;
    onUpdateChoice: (questionId: string, patch: ChoiceUpdatePatch) => void;
    onUpdateInputs: (values: Record<string, InputValue>) => void;
    onMoveBoardCard: (
      cardId: string,
      targetColumnId: string,
      targetIndex?: number,
    ) => void;
    onUpdateAcceptance: (itemId: string, status: AcceptanceStatus) => void;
    onSelectVariant: (selectedId: string | null) => void;
    onUpdateHtmlState: (state: Record<string, unknown>) => void;
    onProposeToChat: (text: string) => void;
    onAnnotate: (
    anchor: AnnotationAnchor,
    point?: { x: number; y: number },
  ) => void;
    onAnnotateBlock?: () => void;
    renderChildBlock?: (child: SlideChildBlock) => React.ReactNode;
    allAnnotations?: ScratchpadAnnotation[];
    jumpToSlideId?: string | null;
  },
) {
  switch (block.type) {
    case "markdown":
      return (
        <MarkdownBlock
          block={block}
          editMode={handlers.editMode}
          autoFocus={handlers.autoFocus}
          onSaveContent={handlers.onSaveMarkdown}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "checklist":
      return (
        <ChecklistBlock
          block={block}
          editMode={handlers.editMode}
          autoFocus={handlers.autoFocus}
          onToggleItem={handlers.onToggleChecklist}
          onEditChecklist={handlers.onEditChecklist}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "metrics":
      return (
        <MetricsBlock block={block} onAnnotate={handlers.onAnnotate} />
      );
    case "table":
      return (
        <TableBlock
          block={block}
          editMode={handlers.editMode}
          onEditCell={handlers.onEditTableCell}
          onEditRows={handlers.onEditTableRows}
          onUpdateColumns={handlers.onUpdateTableColumns}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "decision":
      return (
        <DecisionBlock
          block={block}
          onUpdate={handlers.onUpdateDecision}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "choices":
      return (
        <ChoicesBlock
          block={block}
          onUpdateChoice={handlers.onUpdateChoice}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "code":
      return (
        <CodeBlock
          threadId={handlers.threadId}
          block={block}
          themeMode={handlers.themeMode}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "diff":
      return (
        <DiffBlock block={block} onAnnotateBlock={handlers.onAnnotateBlock} />
      );
    case "chart":
      return (
        <ChartBlock block={block} onAnnotateBlock={handlers.onAnnotateBlock} />
      );
    case "diagram":
      return (
        <DiagramBlock
          block={block}
          themeId={handlers.themeId}
          themeVars={handlers.themeVars}
          onAnnotateBlock={handlers.onAnnotateBlock}
        />
      );
    case "image":
      return (
        <ImageBlock
          threadId={handlers.threadId}
          block={block}
          editMode={handlers.editMode}
          themeVars={handlers.themeVars}
          annotations={handlers.annotations}
          onUpdateBlock={handlers.onUpdateBlock}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "inputs":
      return (
        <InputsBlock
          block={block}
          onUpdateValues={handlers.onUpdateInputs}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "board":
      return (
        <BoardBlock
          block={block}
          editMode={handlers.editMode}
          onMoveCard={handlers.onMoveBoardCard}
          onUpdateBlock={handlers.onUpdateBlock}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "compare":
      return (
        <CompareBlock
          threadId={handlers.threadId}
          block={block}
          onAnnotateBlock={handlers.onAnnotateBlock}
        />
      );
    case "timeline":
      return (
        <TimelineBlock
          block={block}
          editMode={handlers.editMode}
          autoFocus={handlers.autoFocus}
          onUpdateBlock={handlers.onUpdateBlock}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "acceptance":
      return (
        <AcceptanceBlock
          block={block}
          editMode={handlers.editMode}
          autoFocus={handlers.autoFocus}
          onUpdateStatus={handlers.onUpdateAcceptance}
          onUpdateBlock={handlers.onUpdateBlock}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "code_tour":
      return (
        <CodeTourBlock
          threadId={handlers.threadId}
          block={block}
          themeMode={handlers.themeMode}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "slideshow":
      return (
        <SlideshowBlock
          block={block}
          renderChildBlock={handlers.renderChildBlock ?? (() => null)}
          annotations={handlers.allAnnotations ?? handlers.annotations}
          jumpToSlideId={handlers.jumpToSlideId}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "variants":
      return (
        <VariantsBlock
          block={block}
          themeVars={handlers.themeVars}
          onSelectVariant={handlers.onSelectVariant}
          onAnnotate={handlers.onAnnotate}
        />
      );
    case "html":
      return (
        <HtmlBlock
          block={block}
          themeVars={handlers.themeVars}
          onUpdateState={handlers.onUpdateHtmlState}
          onProposeToChat={handlers.onProposeToChat}
        />
      );
  }
}
