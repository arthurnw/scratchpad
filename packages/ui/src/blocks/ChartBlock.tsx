import { useRef, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useScratchpadAdapter } from "../adapter.tsx";
import { copySvgAsPng } from "../copySvgPng.ts";
import { Button, Icon } from "../primitives.tsx";
import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

type ChartBlockData = Extract<ScratchpadBlock, { type: "chart" }>;

const SERIES_COLORS = [
  "var(--chart-1, var(--primary))",
  "var(--chart-2, #0d9488)",
  "var(--chart-3, #d97706)",
  "var(--chart-4, #db2777)",
  "var(--chart-5, #0284c7)",
  "#06b6d4",
  "#8b5cf6",
  "#84cc16",
];

function formatCompactTick(v: unknown): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return String(v ?? "");
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function toNum(v: string | number | undefined): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
}

interface CustomTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: Array<{
    name?: string;
    value?: string | number;
    color?: string;
    payload?: Record<string, unknown>;
  }>;
  unit?: string;
}

function ChartTooltipCard({ active, label, payload, unit }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-border bg-card px-2.5 py-2 text-xs text-card-foreground shadow-md">
      {label !== undefined && label !== "" && (
        <div className="mb-1 font-medium text-foreground">{String(label)}</div>
      )}
      <div className="space-y-0.5">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span
                className="inline-block size-2 rounded-full"
                style={{ backgroundColor: entry.color ?? SERIES_COLORS[idx % SERIES_COLORS.length] }}
              />
              <span>{entry.name}</span>
            </span>
            <span className="font-mono font-medium tabular-nums text-foreground">
              {entry.value}
              {unit ? ` ${unit}` : ""}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ChartBlock({
  block,
  onAnnotateBlock,
}: {
  block: ChartBlockData;
  onAnnotateBlock?: () => void;
}) {
  const { onToastSuccess, onToastError } = useScratchpadAdapter();
  const [showTable, setShowTable] = useState(false);
  const chartWrapRef = useRef<HTMLDivElement>(null);

  const height = block.height ?? 230;
  const rows = block.data;

  if (rows.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-muted-foreground">
        No data points
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border/60 bg-card p-3.5 shadow-2xs space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          {block.chartType !== "pie" &&
            block.series.map((s, idx) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-2 rounded-full"
                  style={{
                    backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length],
                  }}
                />
                <span>{s.label ?? s.key}</span>
              </span>
            ))}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!showTable && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={async () => {
                const res = await copySvgAsPng(
                  chartWrapRef.current,
                  `${block.id}.png`,
                );
                if (res === "copied") onToastSuccess("Copied chart PNG");
                else if (res === "downloaded") onToastSuccess("Downloaded chart PNG");
                else onToastError("Could not capture chart PNG");
              }}
            >
              PNG
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
            onClick={() => setShowTable((v) => !v)}
          >
            {showTable ? "Chart" : "Data"}
          </Button>
          {onAnnotateBlock && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={onAnnotateBlock}
            >
              <Icon name="MessageSquarePlus" className="size-3" />
              Note
            </Button>
          )}
        </div>
      </div>

      {showTable ? (
        <div className="max-h-56 overflow-auto rounded-md border border-border/60">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-border/60 bg-muted/40">
                <th className="px-2.5 py-1.5 text-left font-medium text-muted-foreground">
                  {block.xKey}
                </th>
                {block.series.map((s) => (
                  <th
                    key={s.key}
                    className="px-2.5 py-1.5 text-right font-medium text-muted-foreground"
                  >
                    {s.label ?? s.key}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="px-2.5 py-1.5 text-foreground">
                    {String(r[block.xKey] ?? "")}
                  </td>
                  {block.series.map((s) => (
                    <td
                      key={s.key}
                      className="px-2.5 py-1.5 text-right font-mono tabular-nums text-foreground"
                    >
                      {String(r[s.key] ?? "")}
                      {block.unit ? ` ${block.unit}` : ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : block.chartType === "pie" ? (
        <div ref={chartWrapRef}>
          <RechartsPie block={block} height={height} />
        </div>
      ) : (
        <div ref={chartWrapRef} style={{ width: "100%", height }}>
          <ResponsiveContainer width="100%" height="100%">
            {renderCartesian(block)}
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function RechartsPie({
  block,
  height,
}: {
  block: ChartBlockData;
  height: number;
}) {
  const seriesKey = block.series[0]?.key ?? "value";
  const pieData = block.data.map((row, idx) => ({
    name: String(row[block.xKey] ?? `Item ${idx + 1}`),
    value: Math.max(0, toNum(row[seriesKey])),
    color: SERIES_COLORS[idx % SERIES_COLORS.length],
  }));
  const total = pieData.reduce((sum, d) => sum + d.value, 0) || 1;
  const chartSize = Math.min(height, 190);

  return (
    <div className="flex flex-wrap items-center gap-5">
      <div style={{ width: chartSize, height: chartSize }} className="shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius="52%"
              outerRadius="86%"
              paddingAngle={2}
              stroke="var(--card)"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {pieData.map((d, i) => (
                <Cell key={i} fill={d.color} />
              ))}
            </Pie>
            <Tooltip content={<ChartTooltipCard unit={block.unit} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
        {pieData.map((d, i) => {
          const pct = Math.round((d.value / total) * 100);
          return (
            <li key={i} className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="inline-block size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: d.color }}
                />
                <span className="truncate text-foreground">{d.name}</span>
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                {d.value}
                {block.unit ? ` ${block.unit}` : ""} · {pct}%
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function renderCartesian(block: ChartBlockData) {
  const axisProps = {
    tick: { fontSize: 11, fill: "var(--muted-foreground)" },
    axisLine: false,
    tickLine: false,
  };

  if (block.chartType === "bar") {
    return (
      <BarChart data={block.data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <CartesianGrid
          vertical={false}
          stroke="var(--border)"
          strokeDasharray="3 3"
          opacity={0.7}
        />
        <XAxis dataKey={block.xKey} {...axisProps} />
        <YAxis tickFormatter={formatCompactTick} {...axisProps} />
        <Tooltip
          cursor={{ fill: "var(--muted)", opacity: 0.4 }}
          content={<ChartTooltipCard unit={block.unit} />}
        />
        {block.series.map((s, idx) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label ?? s.key}
            fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
            radius={[4, 4, 0, 0]}
            maxBarSize={44}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    );
  }

  if (block.chartType === "area") {
    return (
      <AreaChart data={block.data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <CartesianGrid
          vertical={false}
          stroke="var(--border)"
          strokeDasharray="3 3"
          opacity={0.7}
        />
        <XAxis dataKey={block.xKey} {...axisProps} />
        <YAxis tickFormatter={formatCompactTick} {...axisProps} />
        <Tooltip content={<ChartTooltipCard unit={block.unit} />} />
        {block.series.map((s, idx) => {
          const color = SERIES_COLORS[idx % SERIES_COLORS.length];
          return (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label ?? s.key}
              stroke={color}
              strokeWidth={2}
              fill={color}
              fillOpacity={0.14}
              isAnimationActive={false}
            />
          );
        })}
      </AreaChart>
    );
  }

  if (block.chartType === "scatter") {
    const yKey = block.series[0]?.key ?? "y";
    return (
      <ScatterChart margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" opacity={0.7} />
        <XAxis dataKey={block.xKey} name={block.xKey} {...axisProps} />
        <YAxis dataKey={yKey} name={block.series[0]?.label ?? yKey} tickFormatter={formatCompactTick} {...axisProps} />
        <Tooltip content={<ChartTooltipCard unit={block.unit} />} />
        <Scatter
          name={block.series[0]?.label ?? yKey}
          data={block.data}
          fill={SERIES_COLORS[0]}
          isAnimationActive={false}
        />
      </ScatterChart>
    );
  }

  return (
    <LineChart data={block.data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
      <CartesianGrid
        vertical={false}
        stroke="var(--border)"
        strokeDasharray="3 3"
        opacity={0.7}
      />
      <XAxis dataKey={block.xKey} {...axisProps} />
      <YAxis tickFormatter={formatCompactTick} {...axisProps} />
      <Tooltip content={<ChartTooltipCard unit={block.unit} />} />
      {block.series.map((s, idx) => (
        <Line
          key={s.key}
          type="monotone"
          dataKey={s.key}
          name={s.label ?? s.key}
          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
          strokeWidth={2}
          dot={{ r: 3 }}
          activeDot={{ r: 5 }}
          isAnimationActive={false}
        />
      ))}
    </LineChart>
  );
}
