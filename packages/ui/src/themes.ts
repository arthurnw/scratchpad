import type { CSSProperties } from "react";

export type ScratchpadThemeId = "paper" | "light" | "midnight" | "match";

export interface ScratchpadThemeDef {
  id: ScratchpadThemeId;
  label: string;
  mode: "light" | "dark" | "inherit";
  vars: Record<string, string>;
}

export const SCRATCHPAD_THEMES: Record<ScratchpadThemeId, ScratchpadThemeDef> =
  {
    paper: {
      id: "paper",
      label: "Paper",
      mode: "light",
      vars: {
        "--background": "#fbfaf8",
        "--foreground": "#1f1d1a",
        "--card": "#ffffff",
        "--card-foreground": "#1f1d1a",
        "--popover": "#ffffff",
        "--popover-foreground": "#1f1d1a",
        "--muted": "#f3f0ea",
        "--muted-foreground": "#66615a",
        "--border": "#e7e3db",
        "--input": "#d8d2c7",
        "--primary": "#4f46e5",
        "--primary-foreground": "#ffffff",
        "--secondary": "#efeae2",
        "--secondary-foreground": "#1f1d1a",
        "--accent": "#eef2ff",
        "--accent-foreground": "#3730a3",
        "--destructive": "#dc2626",
        "--destructive-foreground": "#ffffff",
        "--ring": "#4f46e5",
        "--chart-1": "#4f46e5",
        "--chart-2": "#0d9488",
        "--chart-3": "#d97706",
        "--chart-4": "#db2777",
        "--chart-5": "#0284c7",
      },
    },
    light: {
      id: "light",
      label: "Light",
      mode: "light",
      vars: {
        "--background": "#ffffff",
        "--foreground": "#0f172a",
        "--card": "#f8fafc",
        "--card-foreground": "#0f172a",
        "--popover": "#f8fafc",
        "--popover-foreground": "#0f172a",
        "--muted": "#f1f5f9",
        "--muted-foreground": "#475569",
        "--border": "#e2e8f0",
        "--input": "#cbd5e1",
        "--primary": "#0284c7",
        "--primary-foreground": "#ffffff",
        "--secondary": "#e2e8f0",
        "--secondary-foreground": "#0f172a",
        "--accent": "#e0f2fe",
        "--accent-foreground": "#0369a1",
        "--destructive": "#dc2626",
        "--destructive-foreground": "#ffffff",
        "--ring": "#0284c7",
        "--chart-1": "#0284c7",
        "--chart-2": "#10b981",
        "--chart-3": "#f59e0b",
        "--chart-4": "#8b5cf6",
        "--chart-5": "#f43f5e",
      },
    },
    midnight: {
      id: "midnight",
      label: "Midnight",
      mode: "dark",
      vars: {
        "--background": "#0f172a",
        "--foreground": "#f1f5f9",
        "--card": "#162033",
        "--card-foreground": "#f1f5f9",
        "--popover": "#162033",
        "--popover-foreground": "#f1f5f9",
        "--muted": "#1e293b",
        "--muted-foreground": "#94a3b8",
        "--border": "#293548",
        "--input": "#334155",
        "--primary": "#38bdf8",
        "--primary-foreground": "#082f49",
        "--secondary": "#1e293b",
        "--secondary-foreground": "#e2e8f0",
        "--accent": "#1e3a5f",
        "--accent-foreground": "#7dd3fc",
        "--destructive": "#f87171",
        "--destructive-foreground": "#450a0a",
        "--ring": "#38bdf8",
        "--chart-1": "#38bdf8",
        "--chart-2": "#34d399",
        "--chart-3": "#fbbf24",
        "--chart-4": "#a78bfa",
        "--chart-5": "#fb7185",
      },
    },
    match: {
      id: "match",
      label: "Match Host",
      mode: "inherit",
      vars: {
        "--chart-1": "var(--primary)",
        "--chart-2": "#10b981",
        "--chart-3": "#f59e0b",
        "--chart-4": "#8b5cf6",
        "--chart-5": "#ef4444",
      },
    },
  };

export const SCRATCHPAD_THEME_ORDER: ScratchpadThemeId[] = [
  "paper",
  "light",
  "midnight",
  "match",
];

export function themeStyleVars(themeId: ScratchpadThemeId): CSSProperties {
  return SCRATCHPAD_THEMES[themeId].vars as CSSProperties;
}
