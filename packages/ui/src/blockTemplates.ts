import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import { makeShortId } from "./ids.ts";

export type UserCreatableBlockType =
  | "markdown"
  | "text"
  | "checklist"
  | "table"
  | "board"
  | "acceptance"
  | "timeline"
  | "image"
  | "slideshow";

export interface UserCreatableBlockTemplate {
  type: UserCreatableBlockType;
  label: string;
  description: string;
  icon: string;
  iconFallback?: string;
  /** Shown inline in the positional insert bar; non-primary blocks go under "More" */
  primary?: boolean;
  createBlock: () => ScratchpadBlock;
}

function makeBlockId(prefix: string): string {
  return makeShortId(prefix, 8);
}

export const USER_CREATABLE_BLOCKS: readonly UserCreatableBlockTemplate[] = [
  {
    type: "text",
    label: "Text",
    description: "Borderless WYSIWYG text on the canvas",
    icon: "AlignLeft",
    iconFallback: "FileText",
    primary: true,
    createBlock: () => ({
      id: makeBlockId("text"),
      type: "markdown",
      frameless: true,
      content: "",
    }),
  },
  {
    type: "markdown",
    label: "Markdown",
    description: "Formatted headings, lists & links",
    icon: "FileText",
    primary: true,
    createBlock: () => ({
      id: makeBlockId("md"),
      type: "markdown",
      title: "Notes",
      content: "",
    }),
  },
  {
    type: "checklist",
    label: "Checklist",
    description: "To-do items with status",
    icon: "ListTodo",
    iconFallback: "CheckSquare",
    primary: true,
    createBlock: () => ({
      id: makeBlockId("checklist"),
      type: "checklist",
      title: "Checklist",
      items: [],
    }),
  },
  {
    type: "table",
    label: "Table",
    description: "Editable rows & columns",
    icon: "Table",
    iconFallback: "Grid3x3",
    primary: true,
    createBlock: () => ({
      id: makeBlockId("table"),
      type: "table",
      title: "Table",
      columns: [
        { key: "col_1", label: "Column 1" },
        { key: "col_2", label: "Column 2" },
        { key: "col_3", label: "Column 3" },
      ],
      rows: [{ col_1: "", col_2: "", col_3: "" }],
    }),
  },
  {
    type: "image",
    label: "Image",
    description: "Paste, drop, or link an image",
    icon: "Image",
    primary: true,
    createBlock: () => ({
      id: makeBlockId("image"),
      type: "image",
      title: "Image",
      src: "",
    }),
  },
  {
    type: "board",
    label: "Board",
    description: "Kanban columns & draggable cards",
    icon: "Kanban",
    iconFallback: "Columns3",
    createBlock: () => ({
      id: makeBlockId("board"),
      type: "board",
      title: "Board",
      columns: [
        { id: "todo", title: "To do", cards: [] },
        { id: "in_progress", title: "In progress", cards: [] },
        { id: "done", title: "Done", cards: [] },
      ],
    }),
  },
  {
    type: "acceptance",
    label: "Acceptance",
    description: "Verification criteria & pass/fail",
    icon: "ShieldCheck",
    iconFallback: "CheckCircle2",
    createBlock: () => ({
      id: makeBlockId("acceptance"),
      type: "acceptance",
      title: "Acceptance Criteria",
      items: [],
    }),
  },
  {
    type: "timeline",
    label: "Timeline",
    description: "Milestones & dated events",
    icon: "Clock",
    createBlock: () => ({
      id: makeBlockId("timeline"),
      type: "timeline",
      title: "Timeline",
      events: [],
    }),
  },
  {
    type: "slideshow",
    label: "Slideshow",
    description: "Guided tour or presentation deck",
    icon: "Presentation",
    iconFallback: "LayoutGrid",
    createBlock: () => ({
      id: makeBlockId("slideshow"),
      type: "slideshow",
      title: "Slideshow",
      slides: [
        {
          id: makeBlockId("slide"),
          title: "Slide 1",
          note: "",
          blocks: [],
        },
      ],
    }),
  },
];

export function createStarterBlock(
  type: UserCreatableBlockType,
): ScratchpadBlock {
  const entry = USER_CREATABLE_BLOCKS.find((t) => t.type === type);
  if (!entry) {
    throw new Error(`Unsupported user-creatable block type: ${type}`);
  }
  return entry.createBlock();
}
