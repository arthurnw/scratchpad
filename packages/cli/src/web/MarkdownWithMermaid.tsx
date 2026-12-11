import { marked } from "marked";
import mermaid from "mermaid";
import { useEffect, useId, useMemo, useState } from "react";

let mermaidInitialized = false;

function ensureMermaid(dark: boolean) {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: dark ? "dark" : "neutral",
    fontFamily: "inherit",
  });
  mermaidInitialized = true;
}

function MermaidDiagram({ source }: { source: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const isDark =
      document
        .querySelector("[data-scratchpad-root]")
        ?.getAttribute("data-scratchpad-root") === "midnight";
    if (!mermaidInitialized || true) {
      ensureMermaid(isDark);
    }
    mermaid
      .render(`mmd_${uid}_${Math.random().toString(36).slice(2, 7)}`, source)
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
  }, [source, uid]);

  if (error) {
    return (
      <pre className="m-0 overflow-x-auto rounded bg-muted/40 p-2 font-mono text-xs text-muted-foreground">
        {source}
      </pre>
    );
  }
  if (!svg) {
    return (
      <div className="py-4 text-center text-xs text-muted-foreground">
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

export function MarkdownWithMermaid({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  // Fast path: pure fenced mermaid block (used by DiagramBlock)
  const trimmed = content.trim();
  const pureMermaid = /^```mermaid\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  if (pureMermaid) {
    return (
      <div className={className}>
        <MermaidDiagram source={pureMermaid[1]} />
      </div>
    );
  }

  // Split mixed markdown containing mermaid fences
  const parts = useMemo(() => {
    const segments: Array<{ kind: "md" | "mermaid"; text: string }> = [];
    const re = /```mermaid\s*\n([\s\S]*?)\n```/gi;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) {
      if (m.index > last) {
        segments.push({ kind: "md", text: content.slice(last, m.index) });
      }
      segments.push({ kind: "mermaid", text: m[1] });
      last = m.index + m[0].length;
    }
    if (last < content.length) {
      segments.push({ kind: "md", text: content.slice(last) });
    }
    return segments;
  }, [content]);

  return (
    <div className={className}>
      {parts.map((part, idx) =>
        part.kind === "mermaid" ? (
          <MermaidDiagram key={idx} source={part.text} />
        ) : (
          <div
            key={idx}
            dangerouslySetInnerHTML={{ __html: String(marked.parse(part.text)) }}
          />
        ),
      )}
    </div>
  );
}
