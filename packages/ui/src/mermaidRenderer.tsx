import { sanitizeMermaidSource } from "@arthurnw/scratchpad-core/mermaid";
import { useEffect, useId, useState } from "react";

export interface ScratchpadMermaidApi {
  initialize(config: Record<string, unknown>): void;
  render(id: string, text: string): Promise<{ svg: string }>;
}

export interface ScratchpadDiagramProps {
  blockId: string;
  source: string;
  themeId?: string;
  themeVars?: Record<string, string>;
}

function readVar(
  themeVars: Record<string, string> | undefined,
  name: string,
  fallback: string,
): string {
  const fromProp = themeVars?.[name];
  if (fromProp && !fromProp.startsWith("var(")) return fromProp;
  if (typeof document !== "undefined") {
    const val = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    if (val) return val;
  }
  return fallback;
}

function softenSvg(rawSvg: string): string {
  // Ensure rounded corners work in both browsers and SVG-to-PNG export
  // (where SVG rx/ry attributes are honored even if CSS rx is ignored).
  return rawSvg.replace(
    /<rect\b([^>]*class="[^"]*(?:label-container|outer)[^"]*"[^>]*)>/g,
    (match, attrs: string) => {
      if (/\brx=/.test(attrs)) return match;
      return `<rect${attrs} rx="10" ry="10">`;
    },
  );
}

function cleanupOrphan(id: string): void {
  if (typeof document === "undefined") return;
  document.getElementById(`d${id}`)?.remove();
}

export function createScratchpadMermaid(
  loadMermaid: () => Promise<ScratchpadMermaidApi>,
) {
  return function ScratchpadMermaid({
    blockId,
    source,
    themeId,
    themeVars,
  }: ScratchpadDiagramProps) {
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
    const [svg, setSvg] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const themeKey = `${themeId ?? "match"}:${JSON.stringify(themeVars ?? {})}`;

    useEffect(() => {
      let cancelled = false;
      const isDark =
        themeId === "midnight" ||
        (themeId === "match" &&
          typeof document !== "undefined" &&
          (document.documentElement.classList.contains("dark") ||
            window.matchMedia?.("(prefers-color-scheme: dark)").matches));

      const bg = readVar(themeVars, "--card", isDark ? "#162033" : "#ffffff");
      const fg = readVar(
        themeVars,
        "--foreground",
        isDark ? "#f1f5f9" : "#1f1d1a",
      );
      const muted = readVar(
        themeVars,
        "--muted",
        isDark ? "#1e293b" : "#f3f0ea",
      );
      const border = readVar(
        themeVars,
        "--border",
        isDark ? "#334155" : "#d8d2c7",
      );

      const renderId = `sp_mmd_${blockId.replace(/[^a-zA-Z0-9_-]/g, "_")}_${uid}_${Math.random()
        .toString(36)
        .slice(2, 6)}`;

      const renderDiagram = async () => {
        let mermaid: ScratchpadMermaidApi;
        try {
          mermaid = await loadMermaid();
        } catch (loadErr) {
          if (!cancelled) {
            setError(
              loadErr instanceof Error
                ? loadErr.message
                : "Could not load Mermaid renderer",
            );
          }
          return;
        }
        if (cancelled) return;

        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          look: "neo",
          theme: "base",
          themeVariables: {
            darkMode: isDark,
            background: "transparent",
            fontFamily:
              '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            fontSize: "13px",
            primaryColor: bg,
            primaryTextColor: fg,
            primaryBorderColor: border,
            lineColor: isDark ? "#64748b" : "#8a8175",
            secondaryColor: muted,
            secondaryTextColor: fg,
            secondaryBorderColor: border,
            tertiaryColor: muted,
            tertiaryTextColor: fg,
            tertiaryBorderColor: border,
            clusterBkg: muted,
            clusterBorder: border,
            edgeLabelBackground: bg,
            nodeBorder: border,
            mainBkg: bg,
          },
          themeCSS: `
            .node rect, .node .basic.label-container {
              rx: 10px;
              ry: 10px;
              stroke-width: 1.35px !important;
              filter: drop-shadow(0 1px 2px ${isDark ? "rgba(0,0,0,0.28)" : "rgba(28,25,23,0.06)"});
            }
            .cluster rect {
              rx: 14px;
              ry: 14px;
              stroke-width: 1.15px !important;
            }
            .edgePath .path, .flowchart-link {
              stroke-width: 1.5px !important;
            }
            .nodeLabel, .label {
              font-weight: 500;
            }
            .cluster-label .nodeLabel {
              font-weight: 600;
              font-size: 12px;
              letter-spacing: 0.01em;
            }
          `,
          flowchart: {
            curve: "basis",
            padding: 16,
            nodeSpacing: 36,
            rankSpacing: 44,
            htmlLabels: true,
          },
        });

        try {
          const res = await mermaid.render(renderId, source);
          if (!cancelled) {
            setSvg(softenSvg(res.svg));
            setError(null);
          }
          return;
        } catch (firstErr) {
          cleanupOrphan(renderId);
          const repaired = sanitizeMermaidSource(source);
          if (repaired !== source) {
            const fallbackId = `${renderId}_sanitized`;
            try {
              const res = await mermaid.render(fallbackId, repaired);
              if (!cancelled) {
                setSvg(softenSvg(res.svg));
                setError(null);
              }
              return;
            } catch {
              cleanupOrphan(fallbackId);
            }
          }
          if (!cancelled) {
            setError(
              firstErr instanceof Error
                ? firstErr.message
                : "Mermaid render failed",
            );
          }
        }
      };

      void renderDiagram();

      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [blockId, source, uid, themeKey]);

    if (error) {
      return (
        <div className="space-y-2">
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300">
            <span className="font-medium">Mermaid syntax error: </span>
            <span className="font-mono text-[11px]">{error}</span>
          </div>
          <pre className="m-0 overflow-x-auto rounded bg-muted/40 p-2 font-mono text-xs text-muted-foreground">
            {source}
          </pre>
        </div>
      );
    }
    if (!svg) {
      return (
        <div className="py-6 text-center text-xs text-muted-foreground">
          Rendering diagram…
        </div>
      );
    }
    return (
      <div
        className="flex justify-center overflow-x-auto [&_svg]:max-w-full [&_svg]:h-auto"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  };
}
