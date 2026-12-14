import { Fragment, useMemo, useState } from "react";
import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
import { Input } from "../primitives.tsx";
import { attachTiltedDragGhost } from "../dragGhost.ts";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";
import {
  inlineLinksToPlainText,
  parseInlineLinks,
} from "../inlineLinks.ts";

function renderCellText(text: string, preventNavigation: boolean) {
  const segments = parseInlineLinks(text);
  if (segments.length === 1 && segments[0].type === "text") {
    return text;
  }
  return segments.map((seg, idx) =>
    seg.type === "text" ? (
      <Fragment key={idx}>{seg.text}</Fragment>
    ) : (
      <a
        key={idx}
        href={seg.href}
        title={seg.title ?? (seg.label !== seg.href ? seg.href : undefined)}
        target={seg.external ? "_blank" : undefined}
        rel={seg.external ? "noopener noreferrer" : undefined}
        onClick={(e) => {
          if (preventNavigation) {
            e.preventDefault();
          } else {
            e.stopPropagation();
          }
        }}
        className="font-medium text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary"
      >
        {seg.label}
      </a>
    ),
  );
}

type TableBlockData = Extract<ScratchpadBlock, { type: "table" }>;

interface TableBlockProps {
  block: TableBlockData;
  editMode?: boolean;
  onEditCell?: (
    rowIndex: number,
    colKey: string,
    value: string | number | boolean | null,
  ) => void;
  onEditRows?: (
    action: { kind: "add" } | { kind: "remove"; rowIndex: number },
  ) => void;
  onUpdateColumns?: (
    columns: TableBlockData["columns"],
    rows: TableBlockData["rows"],
  ) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

export function TableBlock({
  block,
  editMode = false,
  onEditCell,
  onEditRows,
  onUpdateColumns,
  onAnnotate,
}: TableBlockProps) {
  const annotationUi = useAnnotationUi();
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [editingCell, setEditingCell] = useState<{
    rowIndex: number;
    colKey: string;
    value: string;
  } | null>(null);
  const [editingCol, setEditingCol] = useState<{
    key: string;
    label: string;
  } | null>(null);
  const [dragColKey, setDragColKey] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<{
    key: string;
    side: "before" | "after";
  } | null>(null);
  const [dragRowIdx, setDragRowIdx] = useState<number | null>(null);
  const [overRow, setOverRow] = useState<{
    idx: number;
    side: "before" | "after";
  } | null>(null);

  const canReorderCols = Boolean(
    editMode && onUpdateColumns && block.columns.length > 1,
  );
  const canReorderRows = Boolean(
    editMode &&
      onUpdateColumns &&
      block.rows.length > 1 &&
      !sortKey &&
      !query.trim(),
  );

  const searchable = block.searchable ?? block.rows.length > 8;
  const sortable = block.sortable ?? true;

  const indexedRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = block.rows
      .map((row, originalIndex) => ({ row, originalIndex }))
      .filter(({ row }) => {
        if (!q) return true;
        return block.columns.some((col) => {
          const val = row[col.key];
          return val !== null && val !== undefined && String(val).toLowerCase().includes(q);
        });
      });

    if (!sortKey) return filtered;
    return [...filtered].sort((a, b) => {
      const av = a.row[sortKey];
      const bv = b.row[sortKey];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : inlineLinksToPlainText(String(av)).localeCompare(
              inlineLinksToPlainText(String(bv)),
              undefined,
              { numeric: true },
            );
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [block.columns, block.rows, query, sortKey, sortDir]);

  function toggleSort(key: string) {
    if (!sortable) return;
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  return (
    <div className="space-y-2">
      {searchable && (
        <div className="flex items-center gap-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter rows…"
            className="h-7 text-xs"
          />
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {indexedRows.length}/{block.rows.length}
          </span>
        </div>
      )}

      <div className="overflow-x-auto rounded-md border border-border/60">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-border/60 bg-muted/40">
              {canReorderRows && <th className="w-6 px-1" />}
              {block.columns.map((col) => {
                const isEditingHeader =
                  editMode && onUpdateColumns && editingCol?.key === col.key;
                const colDropSide =
                  overCol?.key === col.key &&
                  dragColKey !== null &&
                  dragColKey !== col.key
                    ? overCol.side
                    : null;
                return (
                  <th
                    key={col.key}
                    draggable={canReorderCols && !isEditingHeader}
                    onDragStart={(e) => {
                      if (!canReorderCols || isEditingHeader) return;
                      e.stopPropagation();
                      setDragColKey(col.key);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", col.key);
                      attachTiltedDragGhost(e, e.currentTarget);
                    }}
                    onDragOver={(e) => {
                      if (!dragColKey || dragColKey === col.key) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const side: "before" | "after" =
                        e.clientX < rect.left + rect.width / 2
                          ? "before"
                          : "after";
                      setOverCol((cur) =>
                        cur?.key === col.key && cur.side === side
                          ? cur
                          : { key: col.key, side },
                      );
                    }}
                    onDragLeave={() => {
                      setOverCol((cur) => (cur?.key === col.key ? null : cur));
                    }}
                    onDrop={(e) => {
                      if (!dragColKey || dragColKey === col.key || !onUpdateColumns) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      const cols = [...block.columns];
                      const from = cols.findIndex((c) => c.key === dragColKey);
                      if (from >= 0) {
                        const [moved] = cols.splice(from, 1);
                        const to = cols.findIndex((c) => c.key === col.key);
                        if (to >= 0) {
                          const insertAt =
                            overCol?.key === col.key &&
                            overCol.side === "after"
                              ? to + 1
                              : to;
                          cols.splice(insertAt, 0, moved);
                          onUpdateColumns(cols, block.rows);
                        }
                      }
                      setDragColKey(null);
                      setOverCol(null);
                    }}
                    onDragEnd={(e) => {
                      e.stopPropagation();
                      setDragColKey(null);
                      setOverCol(null);
                    }}
                    style={
                      colDropSide === "before"
                        ? { boxShadow: "inset 2px 0 0 0 var(--primary)" }
                        : colDropSide === "after"
                          ? { boxShadow: "inset -2px 0 0 0 var(--primary)" }
                          : undefined
                    }
                    className={`group/col relative px-2.5 py-1.5 font-medium text-muted-foreground transition-colors ${
                      col.align === "right"
                        ? "text-right"
                        : col.align === "center"
                          ? "text-center"
                          : "text-left"
                    } ${canReorderCols && !isEditingHeader ? "cursor-grab active:cursor-grabbing" : ""} ${
                      dragColKey === col.key ? "opacity-35" : ""
                    }`}
                  >
                    {isEditingHeader ? (
                      <input
                        autoFocus
                        value={editingCol.label}
                        onChange={(e) =>
                          setEditingCol({ ...editingCol, label: e.target.value })
                        }
                        onBlur={() => {
                          const nextLabel = editingCol.label.trim();
                          if (nextLabel && nextLabel !== col.label) {
                            onUpdateColumns(
                              block.columns.map((c) =>
                                c.key === col.key
                                  ? { ...c, label: nextLabel }
                                  : c,
                              ),
                              block.rows,
                            );
                          }
                          setEditingCol(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          } else if (e.key === "Escape") {
                            setEditingCol(null);
                          }
                        }}
                        className="w-full min-w-[70px] rounded border border-primary/50 bg-background px-1 py-0.5 text-xs font-medium text-foreground focus:outline-none"
                      />
                    ) : editMode && onUpdateColumns ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="Click to rename column"
                          onClick={() =>
                            setEditingCol({ key: col.key, label: col.label })
                          }
                          className="rounded px-1 -mx-1 hover:bg-muted hover:text-foreground"
                        >
                          {col.label}
                        </button>
                        {block.columns.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Remove column ${col.label}`}
                            title={`Remove column ${col.label}`}
                            onClick={() => {
                              const nextCols = block.columns.filter(
                                (c) => c.key !== col.key,
                              );
                              const nextRows = block.rows.map((r) => {
                                const copy = { ...r };
                                delete copy[col.key];
                                return copy;
                              });
                              onUpdateColumns(nextCols, nextRows);
                            }}
                            className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/col:opacity-100"
                          >
                            <Icon name="X" className="size-2.5" />
                          </button>
                        )}
                      </div>
                    ) : sortable ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-foreground"
                        onClick={() => toggleSort(col.key)}
                      >
                        <span>{col.label}</span>
                        {sortKey === col.key && (
                          <Icon
                            name={sortDir === "asc" ? "ArrowUp" : "ArrowDown"}
                            className="size-3"
                          />
                        )}
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                );
              })}
              <th className="w-8 px-1" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {indexedRows.map(({ row, originalIndex }) => {
              const firstVal = row[block.columns[0]?.key];
              const rowLabel =
                firstVal !== null && firstVal !== undefined
                  ? inlineLinksToPlainText(String(firstVal)).slice(0, 60)
                  : undefined;
              const rowAnchor: AnnotationAnchor = {
                kind: "row",
                rowIndex: originalIndex,
                label: rowLabel,
              };
              const { hasNotes, isHighlighted } = getAnchorState(
                annotationUi,
                block.id,
                rowAnchor,
              );
              const rowDropSide =
                overRow?.idx === originalIndex &&
                dragRowIdx !== null &&
                dragRowIdx !== originalIndex
                  ? overRow.side
                  : null;
              const rowDropShadow =
                rowDropSide === "before"
                  ? "inset 0 2px 0 0 var(--primary)"
                  : rowDropSide === "after"
                    ? "inset 0 -2px 0 0 var(--primary)"
                    : undefined;
              return (
                <tr
                  key={originalIndex}
                  data-scratchpad-anchor={anchorKey(rowAnchor)}
                  draggable={canReorderRows && editingCell?.rowIndex !== originalIndex}
                  onDragStart={(e) => {
                    if (!canReorderRows || editingCell?.rowIndex === originalIndex) {
                      return;
                    }
                    e.stopPropagation();
                    setDragRowIdx(originalIndex);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", String(originalIndex));
                    attachTiltedDragGhost(e, e.currentTarget);
                  }}
                  onDragOver={(e) => {
                    if (dragRowIdx === null || dragRowIdx === originalIndex) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const side: "before" | "after" =
                      e.clientY < rect.top + rect.height / 2
                        ? "before"
                        : "after";
                    setOverRow((cur) =>
                      cur?.idx === originalIndex && cur.side === side
                        ? cur
                        : { idx: originalIndex, side },
                    );
                  }}
                  onDragLeave={() => {
                    setOverRow((cur) =>
                      cur?.idx === originalIndex ? null : cur,
                    );
                  }}
                  onDrop={(e) => {
                    if (
                      dragRowIdx === null ||
                      dragRowIdx === originalIndex ||
                      !onUpdateColumns
                    ) {
                      return;
                    }
                    e.preventDefault();
                    e.stopPropagation();
                    const rows = [...block.rows];
                    const [moved] = rows.splice(dragRowIdx, 1);
                    const adjustedTarget =
                      dragRowIdx < originalIndex
                        ? originalIndex - 1
                        : originalIndex;
                    const insertAt =
                      overRow?.idx === originalIndex &&
                      overRow.side === "after"
                        ? adjustedTarget + 1
                        : adjustedTarget;
                    rows.splice(insertAt, 0, moved);
                    onUpdateColumns(block.columns, rows);
                    setDragRowIdx(null);
                    setOverRow(null);
                  }}
                  onDragEnd={(e) => {
                    e.stopPropagation();
                    setDragRowIdx(null);
                    setOverRow(null);
                  }}
                  className={`group transition-colors ${
                    isHighlighted
                      ? "bg-primary/10"
                      : hasNotes
                        ? "bg-primary/[0.03] hover:bg-primary/[0.06]"
                        : "hover:bg-muted/30"
                  } ${dragRowIdx === originalIndex ? "opacity-35" : ""}`}
                >
                  {canReorderRows && (
                    <td
                      style={
                        rowDropShadow ? { boxShadow: rowDropShadow } : undefined
                      }
                      className="w-6 px-1 text-center"
                    >
                      <span
                        title="Drag to reorder row"
                        className="inline-flex cursor-grab items-center text-muted-foreground/50 hover:text-foreground active:cursor-grabbing"
                      >
                        <svg
                          viewBox="0 0 16 16"
                          fill="currentColor"
                          className="size-3"
                          aria-hidden="true"
                        >
                          <circle cx="5.5" cy="4" r="1.2" />
                          <circle cx="10.5" cy="4" r="1.2" />
                          <circle cx="5.5" cy="8" r="1.2" />
                          <circle cx="10.5" cy="8" r="1.2" />
                          <circle cx="5.5" cy="12" r="1.2" />
                          <circle cx="10.5" cy="12" r="1.2" />
                        </svg>
                      </span>
                    </td>
                  )}
                  {block.columns.map((col) => {
                    const val = row[col.key];
                    const isEditing =
                      editMode &&
                      editingCell?.rowIndex === originalIndex &&
                      editingCell?.colKey === col.key;
                    const colDropShadow =
                      overCol?.key === col.key &&
                      dragColKey !== null &&
                      dragColKey !== col.key
                        ? overCol.side === "before"
                          ? "inset 2px 0 0 0 var(--primary)"
                          : "inset -2px 0 0 0 var(--primary)"
                        : undefined;
                    const cellShadow = [rowDropShadow, colDropShadow]
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <td
                        key={col.key}
                        style={
                          cellShadow ? { boxShadow: cellShadow } : undefined
                        }
                        onClick={() => {
                          if (!editMode || !onEditCell || isEditing) return;
                          setEditingCell({
                            rowIndex: originalIndex,
                            colKey: col.key,
                            value:
                              val === null || val === undefined
                                ? ""
                                : String(val),
                          });
                        }}
                        className={`px-2.5 py-1.5 text-foreground ${
                          editMode && onEditCell
                            ? "cursor-text hover:bg-primary/5"
                            : ""
                        } ${
                          col.align === "right"
                            ? "text-right tabular-nums"
                            : col.align === "center"
                              ? "text-center"
                              : "text-left"
                        }`}
                      >
                        {isEditing && onEditCell ? (
                          <input
                            autoFocus
                            value={editingCell.value}
                            onChange={(e) =>
                              setEditingCell((cur) =>
                                cur ? { ...cur, value: e.target.value } : null,
                              )
                            }
                            onBlur={() => {
                              const prevStr =
                                val === null || val === undefined
                                  ? ""
                                  : String(val);
                              if (editingCell.value !== prevStr) {
                                onEditCell(
                                  originalIndex,
                                  col.key,
                                  editingCell.value,
                                );
                              }
                              setEditingCell(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Tab") {
                                e.preventDefault();
                                const prevStr =
                                  val === null || val === undefined
                                    ? ""
                                    : String(val);
                                if (editingCell.value !== prevStr) {
                                  onEditCell(
                                    originalIndex,
                                    col.key,
                                    editingCell.value,
                                  );
                                }
                                const colIdx = block.columns.findIndex(
                                  (c) => c.key === col.key,
                                );
                                const nextColIdx = e.shiftKey
                                  ? colIdx - 1
                                  : colIdx + 1;
                                const nextCol = block.columns[nextColIdx];
                                if (nextCol) {
                                  const nextVal = row[nextCol.key];
                                  setEditingCell({
                                    rowIndex: originalIndex,
                                    colKey: nextCol.key,
                                    value:
                                      nextVal === null || nextVal === undefined
                                        ? ""
                                        : String(nextVal),
                                  });
                                } else {
                                  setEditingCell(null);
                                }
                              } else if (e.key === "Enter") {
                                e.currentTarget.blur();
                              } else if (e.key === "Escape") {
                                setEditingCell(null);
                              }
                            }}
                            className="w-full rounded border border-primary/50 bg-background px-1 py-0.5 text-xs text-foreground focus:outline-none"
                          />
                        ) : val === null || val === undefined ? (
                          <span className="text-muted-foreground">—</span>
                        ) : typeof val === "boolean" ? (
                          val ? "Yes" : "No"
                        ) : (
                          renderCellText(
                            String(val),
                            Boolean(editMode && onEditCell),
                          )
                        )}
                      </td>
                    );
                  })}
                  <td
                    style={
                      rowDropShadow ? { boxShadow: rowDropShadow } : undefined
                    }
                    className="px-1 text-right"
                  >
                    <div className="inline-flex items-center gap-1">
                      <AnchorNotePin blockId={block.id} anchor={rowAnchor} />
                      {editMode && onEditRows && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-6 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                          aria-label={`Delete row ${originalIndex + 1}`}
                          onClick={() =>
                            onEditRows({ kind: "remove", rowIndex: originalIndex })
                          }
                        >
                          <Icon name="Trash2" className="size-3" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                        aria-label="Note on this row"
                        onClick={() =>
                          onAnnotate({
                            kind: "row",
                            rowIndex: originalIndex,
                            label: rowLabel,
                          })
                        }
                      >
                        <Icon name="MessageSquarePlus" className="size-3" />
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {indexedRows.length === 0 && (
              <tr>
                <td
                  colSpan={block.columns.length + (canReorderRows ? 2 : 1)}
                  className="px-3 py-4 text-center text-muted-foreground"
                >
                  No matching rows
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editMode && (onEditRows || onUpdateColumns) && (
        <div className="flex justify-end gap-1.5">
          {onUpdateColumns && block.columns.length < 30 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={() => {
                let n = block.columns.length + 1;
                const existingKeys = new Set(block.columns.map((c) => c.key));
                while (existingKeys.has(`col_${n}`)) n += 1;
                const key = `col_${n}`;
                const nextCols = [
                  ...block.columns,
                  { key, label: `Column ${n}` },
                ];
                const nextRows = block.rows.map((r) => ({ ...r, [key]: "" }));
                onUpdateColumns(nextCols, nextRows);
              }}
            >
              <Icon name="Plus" className="size-3" />
              Add column
            </Button>
          )}
          {onEditRows && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={() => onEditRows({ kind: "add" })}
            >
              <Icon name="Plus" className="size-3" />
              Add row
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
