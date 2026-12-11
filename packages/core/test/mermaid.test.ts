import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeMermaidSource } from "../src/mermaid.ts";

test("quotes unquoted flowchart node labels containing pipes and special chars", () => {
  const input = [
    "flowchart LR",
    "  int[int_registry_items] --> dim[(dim_registry_items<br/>table, clustered on added_date_key)]",
    "  brands[dim_brands<br/>+ BRAND|Unknown row] --> dim",
    "  dim --> fact[fact_registry_items<br/>view]",
    "  dim --> prime[prime_registry_items<br/>view, keeps its bag]",
    "  dim --> sv[semantic views<br/>registries_ai etc.]",
    "  prime --> omni[rpt_ecom_omnibus_daily<br/>follow-up pending]",
  ].join("\n");

  const expected = [
    "flowchart LR",
    '  int[int_registry_items] --> dim[("dim_registry_items<br/>table, clustered on added_date_key")]',
    '  brands["dim_brands<br/>+ BRAND|Unknown row"] --> dim',
    '  dim --> fact["fact_registry_items<br/>view"]',
    '  dim --> prime["prime_registry_items<br/>view, keeps its bag"]',
    '  dim --> sv["semantic views<br/>registries_ai etc."]',
    '  prime --> omni["rpt_ecom_omnibus_daily<br/>follow-up pending"]',
  ].join("\n");

  assert.equal(sanitizeMermaidSource(input), expected);
});

test("preserves edge labels, already-quoted labels, and v11 node shapes", () => {
  const input = [
    "graph TD",
    '  A["already | quoted"] -->|yes / ok| B[needs | quotes]',
    '  C@{ shape: rect, label: "v11 | label" } --> D((circle: 1))',
    "  classDef highlight fill:#f9f,stroke:#333",
  ].join("\n");

  const expected = [
    "graph TD",
    '  A["already | quoted"] -->|yes / ok| B["needs | quotes"]',
    '  C@{ shape: rect, label: "v11 | label" } --> D(("circle: 1"))',
    "  classDef highlight fill:#f9f,stroke:#333",
  ].join("\n");

  assert.equal(sanitizeMermaidSource(input), expected);
});

test("leaves non-flowchart diagrams untouched", () => {
  const seq = [
    "sequenceDiagram",
    "  Alice->>Bob: Hello | World [test]",
  ].join("\n");

  assert.equal(sanitizeMermaidSource(seq), seq);
});

test("escapes embedded double quotes when wrapping an unquoted label", () => {
  const input = 'flowchart LR\n  a[say "hi" | bye] --> b[ok]';
  const expected = 'flowchart LR\n  a["say &quot;hi&quot; | bye"] --> b[ok]';
  assert.equal(sanitizeMermaidSource(input), expected);
});
