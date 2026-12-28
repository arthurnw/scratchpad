import { marked } from "marked";
import { useMemo } from "react";
import { sanitizeMarkdownHtml } from "./sanitize.ts";

export function ScratchpadMarkdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const html = useMemo(
    () => sanitizeMarkdownHtml(String(marked.parse(content))),
    [content],
  );
  return (
    <div
      className={className ? `sp-markdown ${className}` : "sp-markdown"}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
