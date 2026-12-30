import { z } from "zod";

export const SCRATCHPAD_CHANNEL = "scratchpad:updated";

/** Prefix for user-uploaded images stored under `<dataDir>/note-images/`. */
export const NOTE_IMAGE_PREFIX = "note-images/";

export interface ScratchpadUpdateSignal {
  threadId: string;
  revision: number;
  source: "agent" | "user";
  autoOpen?: boolean;
}

export const ChecklistStatusSchema = z.enum([
  "todo",
  "in_progress",
  "done",
  "blocked",
]);
export type ChecklistStatus = z.infer<typeof ChecklistStatusSchema>;

export const ToneSchema = z.enum([
  "default",
  "info",
  "success",
  "warning",
  "danger",
]);
export type Tone = z.infer<typeof ToneSchema>;

const BaseBlockFields = {
  id: z.string().min(1).max(120),
  title: z.string().max(200).optional(),
  collapsible: z.boolean().optional(),
  collapsed: z.boolean().optional(),
  width: z.enum(["full", "half"]).optional(),
  column: z.enum(["left", "right"]).optional(),
};

export const MarkdownBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("markdown"),
  content: z.string(),
  tone: ToneSchema.optional(),
  frameless: z.boolean().optional(),
});

export const ChecklistItemSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(400),
  detail: z.string().max(2000).optional(),
  status: ChecklistStatusSchema.default("todo"),
  files: z.array(z.string().max(400)).max(20).optional(),
  tag: z.string().max(40).optional(),
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const TaskPrioritySchema = z.enum(["low", "medium", "high"]);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const ScratchpadTaskSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(400),
  detail: z.string().max(2000).optional(),
  status: ChecklistStatusSchema.default("todo"),
  column: z.string().max(80).optional(),
  tag: z.string().max(40).optional(),
  tone: ToneSchema.optional(),
  dueAt: z.string().max(80).optional(),
  files: z.array(z.string().max(400)).max(20).optional(),
  priority: TaskPrioritySchema.optional(),
});
export type ScratchpadTask = z.infer<typeof ScratchpadTaskSchema>;

export const TaskFilterSchema = z.object({
  status: z.array(ChecklistStatusSchema).optional(),
  tag: z.string().max(40).optional(),
  priority: TaskPrioritySchema.optional(),
});
export type TaskFilter = z.infer<typeof TaskFilterSchema>;

export const ChecklistBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("checklist"),
  source: z.literal("tasks").optional(),
  filter: TaskFilterSchema.optional(),
  items: z.array(ChecklistItemSchema).max(200).default([]),
});

export const MetricItemSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  label: z.string().min(1).max(120),
  value: z.union([z.string(), z.number()]),
  unit: z.string().max(32).optional(),
  delta: z.string().max(64).optional(),
  tone: ToneSchema.optional(),
  sparkline: z.array(z.number().finite()).max(120).optional(),
});

export const MetricsBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("metrics"),
  items: z.array(MetricItemSchema).min(1).max(24),
  progress: z
    .object({
      value: z.number().finite(),
      max: z.number().finite().positive().default(100),
      label: z.string().max(120).optional(),
    })
    .optional(),
});

export const TableColumnSchema = z.object({
  key: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  align: z.enum(["left", "center", "right"]).optional(),
});

export const TableCellSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

export const TableBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("table"),
  columns: z.array(TableColumnSchema).min(1).max(30),
  rows: z.array(z.record(z.string(), TableCellSchema)).max(500),
  searchable: z.boolean().optional(),
  sortable: z.boolean().optional(),
});

export const DecisionCriterionSchema = z.object({
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  weight: z.number().finite().min(0).max(10).default(1),
});

export const DecisionOptionSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(160),
  summary: z.string().max(1000).optional(),
  scores: z.record(z.string(), z.number().finite().min(0).max(10)),
  pros: z.array(z.string().max(300)).max(12).optional(),
  cons: z.array(z.string().max(300)).max(12).optional(),
});

export const DecisionBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("decision"),
  criteria: z.array(DecisionCriterionSchema).min(1).max(16),
  options: z.array(DecisionOptionSchema).min(1).max(16),
  selectedOptionId: z.string().nullable().optional(),
});

export const CodeBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("code"),
  language: z.string().max(40).optional(),
  content: z.string().optional(),
  path: z.string().max(500).optional(),
  from: z.number().int().min(1).optional(),
  to: z.number().int().min(1).optional(),
  highlight: z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional(),
});

export const DiffBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("diff"),
  path: z.string().min(1).max(500),
  patch: z.string(),
  view: z.enum(["unified", "split"]).optional(),
});

export const ChartSeriesSchema = z.object({
  key: z.string().min(1).max(120),
  label: z.string().max(120).optional(),
});

export const ChartBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("chart"),
  chartType: z.enum(["bar", "line", "area", "pie", "scatter"]),
  data: z.array(z.record(z.string(), z.union([z.string(), z.number()]))).max(500),
  xKey: z.string().min(1).max(120),
  series: z.array(ChartSeriesSchema).min(1).max(8),
  unit: z.string().max(32).optional(),
  height: z.number().int().min(140).max(600).optional(),
});

export const DiagramBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("diagram"),
  mermaid: z
    .string()
    .min(1)
    .describe(
      "Mermaid diagram source. Default to `flowchart TD` (top-down) for >4 nodes or multi-stage pipelines so diagrams stay readable in the side panel; only use `LR` for <=4 short nodes. Use `<br/>` to wrap long labels and stack subgraphs vertically.",
    ),
  caption: z.string().max(400).optional(),
  details: z.record(z.string(), z.string()).optional(),
});

export const ImageBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("image"),
  src: z.string().max(1000).default(""),
  alt: z.string().max(300).optional(),
  caption: z.string().max(500).optional(),
});

export const HtmlBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("html"),
  html: z.string(),
  height: z.number().int().min(80).max(1400).optional(),
  fullBleed: z.boolean().optional(),
  state: z.record(z.string(), z.unknown()).optional(),
});

export const InputOptionSchema = z.object({
  value: z.string().min(1).max(120),
  label: z.string().min(1).max(160),
  detail: z.string().max(300).optional(),
});

export const InputFieldSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1).max(120),
    type: z.literal("slider"),
    label: z.string().min(1).max(160),
    detail: z.string().max(400).optional(),
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().finite().positive().optional(),
    unit: z.string().max(24).optional(),
    defaultValue: z.number().finite().optional(),
  }),
  z.object({
    id: z.string().min(1).max(120),
    type: z.literal("toggle"),
    label: z.string().min(1).max(160),
    detail: z.string().max(400).optional(),
    defaultValue: z.boolean().optional(),
  }),
  z.object({
    id: z.string().min(1).max(120),
    type: z.literal("select"),
    label: z.string().min(1).max(160),
    detail: z.string().max(400).optional(),
    options: z.array(InputOptionSchema).min(1).max(40),
    defaultValue: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1).max(120),
    type: z.literal("radio"),
    label: z.string().min(1).max(160),
    detail: z.string().max(400).optional(),
    options: z.array(InputOptionSchema).min(1).max(12),
    defaultValue: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1).max(120),
    type: z.literal("text"),
    label: z.string().min(1).max(160),
    detail: z.string().max(400).optional(),
    placeholder: z.string().max(200).optional(),
    multiline: z.boolean().optional(),
    defaultValue: z.string().max(2000).optional(),
  }),
  z.object({
    id: z.string().min(1).max(120),
    type: z.literal("number"),
    label: z.string().min(1).max(160),
    detail: z.string().max(400).optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    step: z.number().finite().positive().optional(),
    unit: z.string().max(24).optional(),
    defaultValue: z.number().finite().optional(),
  }),
]);
export type InputField = z.infer<typeof InputFieldSchema>;

export const InputValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export type InputValue = z.infer<typeof InputValueSchema>;

export const InputsBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("inputs"),
  fields: z.array(InputFieldSchema).min(1).max(30),
  values: z.record(z.string(), InputValueSchema).optional(),
});

export const BoardCardSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(240),
  detail: z.string().max(1000).optional(),
  tag: z.string().max(40).optional(),
  tone: ToneSchema.optional(),
});
export type BoardCard = z.infer<typeof BoardCardSchema>;

export const BoardColumnSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(120),
  cards: z.array(BoardCardSchema).max(100),
});

export const BoardBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("board"),
  source: z.literal("tasks").optional(),
  filter: TaskFilterSchema.optional(),
  columns: z.array(BoardColumnSchema).max(8).default([]),
});

export const CompareBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("compare"),
  beforeSrc: z.string().min(1).max(1000),
  afterSrc: z.string().min(1).max(1000),
  beforeLabel: z.string().max(80).default("Before"),
  afterLabel: z.string().max(80).default("After"),
  mode: z.enum(["slider", "side-by-side", "blink"]).default("slider"),
  caption: z.string().max(500).optional(),
});

export const TimelineEventSchema = z.object({
  id: z.string().min(1).max(120),
  at: z.string().min(1).max(80),
  title: z.string().min(1).max(240),
  detail: z.string().max(1200).optional(),
  tone: ToneSchema.optional(),
  tag: z.string().max(40).optional(),
});

export const TimelineBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("timeline"),
  source: z.literal("tasks").optional(),
  filter: TaskFilterSchema.optional(),
  events: z.array(TimelineEventSchema).max(100).default([]),
});

export const AcceptanceStatusSchema = z.enum([
  "passed",
  "failed",
  "blocked",
  "claimed",
  "pending",
]);
export type AcceptanceStatus = z.infer<typeof AcceptanceStatusSchema>;

export const AcceptanceItemSchema = z.object({
  id: z.string().min(1).max(120),
  criterion: z.string().min(1).max(400),
  status: AcceptanceStatusSchema.default("pending"),
  evidence: z.string().max(1000).optional(),
  file: z.string().max(400).optional(),
});

export const AcceptanceBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("acceptance"),
  items: z.array(AcceptanceItemSchema).max(100).default([]),
});

export const CodeTourFileSchema = z.object({
  path: z.string().min(1).max(500),
  label: z.string().max(120).optional(),
  from: z.number().int().min(1).optional(),
  to: z.number().int().min(1).optional(),
  content: z.string().optional(),
  patch: z.string().optional(),
  view: z.enum(["unified", "split"]).optional(),
});
export type CodeTourFile = z.infer<typeof CodeTourFileSchema>;

export const CodeTourStepSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  note: z.string().max(4000),
  /** Single-file shorthand (still supported) */
  path: z.string().min(1).max(500).optional(),
  from: z.number().int().min(1).optional(),
  to: z.number().int().min(1).optional(),
  content: z.string().optional(),
  patch: z.string().optional(),
  /** Multi-file stage support for Devin/Plannotator-style Guided Reviews */
  files: z.array(CodeTourFileSchema).max(12).optional(),
});

export const CodeTourBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("code_tour"),
  steps: z.array(CodeTourStepSchema).min(1).max(30),
});

export const VariantOptionSchema = z.object({
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(160),
  detail: z.string().max(600).optional(),
  markdown: z.string().optional(),
  html: z.string().optional(),
  swatches: z.array(z.string().max(40)).max(8).optional(),
});

export const VariantsBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("variants"),
  options: z.array(VariantOptionSchema).min(1).max(12),
  selectedId: z.string().nullable().optional(),
});

export const ChoiceOptionSchema = z.object({
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  recommended: z.boolean().optional(),
  tone: ToneSchema.optional(),
});
export type ChoiceOption = z.infer<typeof ChoiceOptionSchema>;

export const ChoiceQuestionSchema = z.object({
  id: z.string().min(1).max(120),
  question: z.string().min(1).max(400),
  detail: z.string().max(2000).optional(),
  tag: z.string().max(40).optional(),
  multiSelect: z.boolean().optional(),
  allowOther: z.boolean().default(true),
  options: z.array(ChoiceOptionSchema).min(2).max(12),
  selectedIds: z.array(z.string().min(1).max(120)).max(12).default([]),
  otherText: z.string().max(2000).optional(),
});
export type ChoiceQuestion = z.infer<typeof ChoiceQuestionSchema>;

export const ChoicesBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("choices"),
  questions: z.array(ChoiceQuestionSchema).min(1).max(30),
});
export type ChoicesBlock = z.infer<typeof ChoicesBlockSchema>;

export const ChoiceUpdatePatchSchema = z.object({
  selectedIds: z.array(z.string().min(1).max(120)).max(12).optional(),
  otherText: z.string().max(2000).nullable().optional(),
});
export type ChoiceUpdatePatch = z.infer<typeof ChoiceUpdatePatchSchema>;

export function applyChoicePatch(
  question: ChoiceQuestion,
  patch: ChoiceUpdatePatch,
): ChoiceQuestion {
  const validOptionIds = new Set(question.options.map((o) => o.id));
  let nextSelectedIds = question.selectedIds ?? [];
  if (patch.selectedIds !== undefined) {
    const deduped: string[] = [];
    for (const id of patch.selectedIds) {
      if (!validOptionIds.has(id)) {
        throw new Error(
          `Option "${id}" not found in choice question "${question.id}"`,
        );
      }
      if (!deduped.includes(id)) deduped.push(id);
    }
    nextSelectedIds = question.multiSelect ? deduped : deduped.slice(0, 1);
  }

  let nextOtherText = question.otherText;
  if (patch.otherText !== undefined) {
    const trimmed = patch.otherText === null ? "" : patch.otherText.trim();
    if (trimmed.length > 0 && question.allowOther === false) {
      throw new Error(
        `Custom "Other" answer is disabled for choice question "${question.id}"`,
      );
    }
    nextOtherText = trimmed.length > 0 ? trimmed : undefined;
  }

  // In single-select mode, picking a predefined option clears otherText
  // and entering otherText clears selectedIds.
  if (!question.multiSelect) {
    if (
      patch.selectedIds !== undefined &&
      nextSelectedIds.length > 0 &&
      patch.otherText === undefined
    ) {
      nextOtherText = undefined;
    } else if (
      patch.otherText !== undefined &&
      nextOtherText &&
      patch.selectedIds === undefined
    ) {
      nextSelectedIds = [];
    }
  }

  const nextQuestion: ChoiceQuestion = {
    ...question,
    selectedIds: nextSelectedIds,
  };
  if (nextOtherText !== undefined) {
    nextQuestion.otherText = nextOtherText;
  } else {
    delete nextQuestion.otherText;
  }
  return nextQuestion;
}

const NonSlideshowBlockSchemas = [
  MarkdownBlockSchema,
  ChecklistBlockSchema,
  MetricsBlockSchema,
  TableBlockSchema,
  DecisionBlockSchema,
  ChoicesBlockSchema,
  CodeBlockSchema,
  DiffBlockSchema,
  ChartBlockSchema,
  DiagramBlockSchema,
  ImageBlockSchema,
  HtmlBlockSchema,
  InputsBlockSchema,
  BoardBlockSchema,
  CompareBlockSchema,
  TimelineBlockSchema,
  AcceptanceBlockSchema,
  CodeTourBlockSchema,
  VariantsBlockSchema,
] as const;

export const SlideChildBlockSchema = z.discriminatedUnion(
  "type",
  NonSlideshowBlockSchemas,
);
export type SlideChildBlock = z.infer<typeof SlideChildBlockSchema>;

export const SlideshowSlideSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  subtitle: z.string().max(400).optional(),
  note: z.string().max(8000).optional(),
  blocks: z.array(SlideChildBlockSchema).max(20).default([]),
});
export type SlideshowSlide = z.infer<typeof SlideshowSlideSchema>;

export const SlideshowBlockSchema = z.object({
  ...BaseBlockFields,
  type: z.literal("slideshow"),
  slides: z.array(SlideshowSlideSchema).min(1).max(50),
  aspect: z.enum(["auto", "16:9"]).optional(),
});
export type SlideshowBlock = z.infer<typeof SlideshowBlockSchema>;

export const ScratchpadBlockSchema = z.discriminatedUnion("type", [
  ...NonSlideshowBlockSchemas,
  SlideshowBlockSchema,
]);
export type ScratchpadBlock = z.infer<typeof ScratchpadBlockSchema>;

export function forEachBlock(
  blocks: readonly ScratchpadBlock[],
  fn: (
    block: ScratchpadBlock,
    parent?: { slideshowId: string; slideId: string; slideIndex: number },
  ) => void,
): void {
  for (const block of blocks) {
    fn(block);
    if (block.type === "slideshow") {
      for (let i = 0; i < block.slides.length; i++) {
        const slide = block.slides[i];
        for (const child of slide.blocks) {
          fn(child, { slideshowId: block.id, slideId: slide.id, slideIndex: i });
        }
      }
    }
  }
}

export function findBlockById(
  blocks: readonly ScratchpadBlock[],
  blockId: string,
): ScratchpadBlock | undefined {
  for (const block of blocks) {
    if (block.id === blockId) return block;
    if (block.type === "slideshow") {
      for (const slide of block.slides) {
        const found = slide.blocks.find((b) => b.id === blockId);
        if (found) return found;
      }
    }
  }
  return undefined;
}

export function findSlideForBlockId(
  blocks: readonly ScratchpadBlock[],
  blockId: string,
): { slideshowId: string; slideId: string; slideIndex: number } | null {
  for (const block of blocks) {
    if (block.type === "slideshow") {
      for (let i = 0; i < block.slides.length; i++) {
        const slide = block.slides[i];
        if (slide.blocks.some((b) => b.id === blockId)) {
          return { slideshowId: block.id, slideId: slide.id, slideIndex: i };
        }
      }
    }
  }
  return null;
}

export function mapAllBlocks(
  blocks: ScratchpadBlock[],
  fn: (block: ScratchpadBlock) => ScratchpadBlock,
): ScratchpadBlock[] {
  return blocks.map((block) => {
    const mapped = fn(block);
    if (mapped.type === "slideshow") {
      let changed = false;
      const nextSlides = mapped.slides.map((slide) => {
        let slideChanged = false;
        const nextBlocks = slide.blocks.map((child) => {
          const updated = fn(child);
          if (updated !== child && updated.type !== "slideshow") {
            slideChanged = true;
            return updated;
          }
          return child;
        });
        if (slideChanged) {
          changed = true;
          return { ...slide, blocks: nextBlocks };
        }
        return slide;
      });
      return changed ? { ...mapped, slides: nextSlides } : mapped;
    }
    return mapped;
  });
}

export const AnnotationAnchorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("block") }),
  z.object({ kind: z.literal("quote"), quote: z.string().min(1).max(500) }),
  z.object({
    kind: z.literal("item"),
    itemId: z.string().min(1).max(120),
    label: z.string().max(200).optional(),
  }),
  z.object({
    kind: z.literal("row"),
    rowIndex: z.number().int().min(0),
    label: z.string().max(200).optional(),
  }),
  z.object({
    kind: z.literal("lines"),
    start: z.number().int().min(1),
    end: z.number().int().min(1),
  }),
  z.object({
    kind: z.literal("point"),
    x: z.number().finite().min(0).max(100),
    y: z.number().finite().min(0).max(100),
  }),
  z
    .object({
      kind: z.literal("rect"),
      x: z.number().finite().min(0).max(100),
      y: z.number().finite().min(0).max(100),
      width: z.number().finite().gt(0).max(100),
      height: z.number().finite().gt(0).max(100),
      excerpt: z.string().max(500).optional(),
      pageId: z.string().max(120).optional(),
    })
    .refine(
      (r) => r.x + r.width <= 100.01 && r.y + r.height <= 100.01,
      { message: "Rect anchor bounds must stay within 0–100%" },
    ),
]);
export type AnnotationAnchor = z.infer<typeof AnnotationAnchorSchema>;

export const AnnotationReplySchema = z.object({
  id: z.string().min(1).max(120),
  author: z.enum(["user", "agent"]).default("user"),
  body: z.string().min(1).max(4000),
  images: z.array(z.string().max(300)).max(4).optional(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
});
export type AnnotationReply = z.infer<typeof AnnotationReplySchema>;

export const ScratchpadAnnotationSchema = z.object({
  id: z.string().min(1).max(120),
  blockId: z.string().min(1).max(120),
  anchor: AnnotationAnchorSchema.optional(),
  body: z.string().min(1).max(4000),
  images: z.array(z.string().max(300)).max(4).optional(),
  author: z.enum(["user", "agent"]).default("user"),
  resolved: z.boolean().default(false),
  replies: z.array(AnnotationReplySchema).max(50).default([]),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  pendingForAgent: z.boolean().optional(),
});
export type ScratchpadAnnotation = z.infer<typeof ScratchpadAnnotationSchema>;

export const ScratchpadPendingEditSchema = z.object({
  id: z.string().min(1).max(120),
  target: z.string().min(1).max(200),
  coalesceKey: z.string().max(200).optional(),
  summary: z.string().min(1).max(500),
  before: z.string().max(2000).optional(),
  after: z.string().max(2000).optional(),
  createdAt: z.string(),
});
export type ScratchpadPendingEdit = z.infer<typeof ScratchpadPendingEditSchema>;

export const ScratchpadPageSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(80),
  icon: z.string().max(40).optional(),
  layout: z.string().max(200_000).optional(),
  blockIds: z.array(z.string().min(1).max(120)).max(100).default([]),
});
export type ScratchpadPage = z.infer<typeof ScratchpadPageSchema>;

export const UserEditedEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("value"), base: z.string().max(2000) }),
  z.object({ kind: z.literal("hash"), baseHash: z.string().min(1).max(64) }),
  z.object({ kind: z.literal("flag") }),
]);
export type UserEditedEntry = z.infer<typeof UserEditedEntrySchema>;

export const ScratchpadDocumentSchema = z.object({
  threadId: z.string().min(1),
  title: z.string().min(1).max(200),
  subtitle: z.string().max(400).optional(),
  layout: z.string().max(200_000).optional(),
  pages: z.array(ScratchpadPageSchema).max(20).optional(),
  tasks: z.array(ScratchpadTaskSchema).max(500).default([]),
  blocks: z.array(ScratchpadBlockSchema).max(100),
  annotations: z.array(ScratchpadAnnotationSchema).max(500),
  pendingEdits: z.array(ScratchpadPendingEditSchema).max(200).default([]),
  userEditedFields: z
    .record(z.string().max(200), UserEditedEntrySchema)
    .optional(),
  revision: z.number().int().min(1),
  updatedAt: z.string(),
  lastAgentReadRevision: z.number().int().min(0).default(0),
  userMutatedSinceAgentRead: z.boolean().default(false),
});
export type ScratchpadDocument = z.infer<typeof ScratchpadDocumentSchema>;

export interface ScratchpadRevisionSummary {
  revision: number;
  title: string;
  blockCount: number;
  updatedAt: string;
}

export const SessionAccessModeSchema = z.enum(["read-only", "private", "open"]);
export type SessionAccessMode = z.infer<typeof SessionAccessModeSchema>;

export const SessionGrantAccessSchema = z.enum(["read", "write"]);
export type SessionGrantAccess = z.infer<typeof SessionGrantAccessSchema>;

export const SessionGrantSchema = z.object({
  sessionId: z.string().min(1),
  grantee: z.string().min(1).max(200),
  access: SessionGrantAccessSchema,
  grantedBy: z.string().max(200).nullable().default(null),
  createdAt: z.string(),
});
export type SessionGrant = z.infer<typeof SessionGrantSchema>;

export const SessionAccessRequestStatusSchema = z.enum([
  "pending",
  "approved",
  "denied",
]);
export type SessionAccessRequestStatus = z.infer<
  typeof SessionAccessRequestStatusSchema
>;

export const SessionAccessRequestSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  requester: z.string().min(1).max(200),
  access: SessionGrantAccessSchema,
  reason: z.string().max(500).optional(),
  status: SessionAccessRequestStatusSchema.default("pending"),
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
  resolvedBy: z.string().max(200).optional(),
});
export type SessionAccessRequest = z.infer<typeof SessionAccessRequestSchema>;

export const SessionMetadataSchema = z.object({
  sessionId: z.string().min(1),
  owner: z.string().max(200).nullable().default(null),
  agent: z.string().max(120).nullable().default(null),
  workspace: z.string().max(500).nullable().default(null),
  accessMode: SessionAccessModeSchema.default("read-only"),
  tags: z.array(z.string().max(60)).max(20).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SessionMetadata = z.infer<typeof SessionMetadataSchema>;

export const SessionMetadataPatchSchema = z.object({
  owner: z.string().max(200).nullable().optional(),
  agent: z.string().max(120).nullable().optional(),
  workspace: z.string().max(500).nullable().optional(),
  accessMode: SessionAccessModeSchema.optional(),
  tags: z.array(z.string().max(60)).max(20).optional(),
});
export type SessionMetadataPatch = z.infer<typeof SessionMetadataPatchSchema>;

export interface SessionSummary {
  id: string;
  title: string;
  subtitle?: string;
  blockCount: number;
  taskCount: number;
  openNoteCount: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
  owner: string | null;
  agent: string | null;
  workspace: string | null;
  accessMode: SessionAccessMode;
  tags: string[];
  grants: Array<{ grantee: string; access: SessionGrantAccess }>;
  pendingRequestCount: number;
}

export const PageSplitThresholdSchema = z.enum(["compact", "balanced", "long"]);
export type PageSplitThreshold = z.infer<typeof PageSplitThresholdSchema>;

export const ScratchpadPrefsSchema = z.object({
  theme: z.enum(["paper", "light", "midnight", "match"]).default("paper"),
  annotationMode: z.enum(["sidebar", "inline", "popover"]).default("sidebar"),
  sidebarOpen: z.boolean().default(true),
  autoNotify: z.boolean().default(false),
  proactiveAgent: z.boolean().default(true),
  pageSplitThreshold: PageSplitThresholdSchema.default("balanced"),
  railWidth: z.number().finite().min(210).max(520).default(276),
  fonts: z
    .object({
      heading: z.string().default("geist"),
      body: z.string().default("geist"),
      mono: z.string().default("geist-mono"),
      scale: z.number().finite().min(0.85).max(1.4).default(1),
    })
    .default({
      heading: "geist",
      body: "geist",
      mono: "geist-mono",
      scale: 1,
    }),
});
export type ScratchpadPrefs = z.infer<typeof ScratchpadPrefsSchema>;

export const ScratchpadPrefsPatchSchema = z.object({
  theme: z.enum(["paper", "light", "midnight", "match"]).optional(),
  annotationMode: z.enum(["sidebar", "inline", "popover"]).optional(),
  sidebarOpen: z.boolean().optional(),
  autoNotify: z.boolean().optional(),
  proactiveAgent: z.boolean().optional(),
  pageSplitThreshold: PageSplitThresholdSchema.optional(),
  railWidth: z.number().finite().min(210).max(520).optional(),
  fonts: z
    .object({
      heading: z.string().optional(),
      body: z.string().optional(),
      mono: z.string().optional(),
      scale: z.number().finite().min(0.85).max(1.4).optional(),
    })
    .optional(),
});
export type ScratchpadPrefsPatch = z.infer<typeof ScratchpadPrefsPatchSchema>;

export const DEFAULT_PREFS: ScratchpadPrefs = ScratchpadPrefsSchema.parse({});
