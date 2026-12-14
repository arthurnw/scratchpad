import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

export type UserCreatableBlockType = "markdown" | "text" | "checklist" | "table";

export interface UserCreatableBlockTemplate {
  type: UserCreatableBlockType;
  label: string;
  description: string;
  icon: string;
  iconFallback?: string;
  createBlock: () => ScratchpadBlock;
}

function makeBlockId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

export const USER_CREATABLE_BLOCKS: readonly UserCreatableBlockTemplate[] = [
  {
    type: "markdown",
    label: "Markdown",
    description: "Formatted headings, lists & links",
    icon: "FileText",
    createBlock: () => ({
      id: makeBlockId("md"),
      type: "markdown",
      title: "Notes",
      content: "",
    }),
  },
  {
    type: "text",
    label: "Text",
    description: "Always-editable plain text area",
    icon: "AlignLeft",
    iconFallback: "FileText",
    createBlock: () => ({
      id: makeBlockId("text"),
      type: "inputs",
      title: "Text",
      fields: [
        {
          id: "body",
          type: "text",
          label: "Plain text",
          placeholder: "Type plain text…",
          multiline: true,
        },
      ],
      values: { body: "" },
    }),
  },
  {
    type: "checklist",
    label: "Checklist",
    description: "To-do items with status",
    icon: "ListTodo",
    iconFallback: "CheckSquare",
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
