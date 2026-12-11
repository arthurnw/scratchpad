import mermaid from "mermaid";
import { useEffect, useId, useState } from "react";

interface HandDrawnDiagramProps {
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

export function HandDrawnMermaid({
  blockId,
  source,
  themeId,
  themeVars,
}: HandDrawnDiagramProps) {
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
        document.documentElement.classList.contains("dark"));

    const bg = readVar(themeVars, "--card", isDark ? "#162033" : "#ffffff");
    const fg = readVar(themeVars, "--foreground", isDark ? "#f1f5f9" : "#1f1d1a");
    const primary = readVar(themeVars, "--primary", isDark ? "#38bdf8" : "#4f46e5");
    const muted = readVar(themeVars, "--muted", isDark ? "#1e293b" : "#f3f0ea");
    const border = readVar(themeVars, "--border", isDark ? "#334155" : "#d8d2c7");

    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      look: "handDrawn",
      handDrawnSeed: 42,
      theme: "base",
      themeVariables: {
        darkMode: isDark,
        background: "transparent",
        fontFamily:
          '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSize: "13px",
        primaryColor: bg,
        primaryTextColor: fg,
        primaryBorderColor: primary,
        lineColor: isDark ? "#94a3b8" : "#57534e",
        secondaryColor: muted,
        secondaryTextColor: fg,
        secondaryBorderColor: border,
        tertiaryColor: muted,
        tertiaryTextColor: fg,
        tertiaryBorderColor: border,
        clusterBkg: muted,
        clusterBorder: border,
        edgeLabelBackground: bg,
        nodeBorder: primary,
        mainBkg: bg,
      },
      flowchart: {
        curve: "basis",
        padding: 16,
        nodeSpacing: 36,
        rankSpacing: 44,
        htmlLabels: true,
      },
    });

    const renderId = `sp_mmd_${blockId.replace(/[^a-zA-Z0-9_-]/g, "_")}_${uid}_${Math.random()
      .toString(36)
      .slice(2, 6)}`;

    mermaid
      .render(renderId, source)
      .then((res) => {
        if (!cancelled) {
          setSvg(res.svg);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Mermaid render failed");
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockId, source, uid, themeKey]);

  if (error) {
    return (
      <pre className="m-0 overflow-x-auto rounded bg-muted/40 p-2 font-mono text-xs text-muted-foreground">
        {source}
      </pre>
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
}
