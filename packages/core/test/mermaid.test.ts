import assert from "node:assert/strict";
import test from "node:test";
import {
  getFlowchartDirection,
  sanitizeMermaidSource,
  setFlowchartDirection,
  shouldAutoReflowFlowchartToVertical,
} from "../src/mermaid.ts";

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

test("detects flowchart direction across comments and frontmatter, ignores non-flowcharts", () => {
  assert.equal(getFlowchartDirection("flowchart LR\n  A --> B"), "LR");
  assert.equal(
    getFlowchartDirection("---\ntitle: Demo\n---\n%% comment\ngraph td\n  A --> B"),
    "TD",
  );
  assert.equal(getFlowchartDirection("sequenceDiagram\n  A->>B: hi"), null);
});

test("setFlowchartDirection flips header and nested subgraph directions", () => {
  const src = [
    "flowchart LR",
    "  subgraph build[Build Time]",
    "    direction LR",
    "    A --> B",
    "  end",
    "  B --> C",
  ].join("\n");

  const vertical = setFlowchartDirection(src, "TD");
  assert.equal(
    vertical,
    [
      "flowchart TD",
      "  subgraph build[Build Time]",
      "    direction TB",
      "    A --> B",
      "  end",
      "  B --> C",
    ].join("\n"),
  );

  const horizontal = setFlowchartDirection(vertical, "LR");
  assert.equal(horizontal, src);
});

test("shouldAutoReflowFlowchartToVertical flips wide LR pipelines but keeps compact or fan-out LR diagrams", () => {
  const widePipeline = [
    "flowchart LR",
    "  A[workflow.yml] --> B[Dockerfile] --> C[install-system.sh] --> D[install-toolchain.sh] --> E[warm-deps.sh]",
    "  E --> F[(ECR)] --> G[runtime]",
  ].join("\n");
  assert.equal(shouldAutoReflowFlowchartToVertical(widePipeline), true);

  const compact = "flowchart LR\n  A[Client] --> B[API] --> C[DB]";
  assert.equal(shouldAutoReflowFlowchartToVertical(compact), false);

  const fanOut = [
    "flowchart LR",
    "  A[Hub] --> B[S1]",
    "  A --> C[S2]",
    "  A --> D[S3]",
    "  A --> E[S4]",
    "  A --> F[S5]",
  ].join("\n");
  assert.equal(shouldAutoReflowFlowchartToVertical(fanOut), false);

  const alreadyVertical =
    "flowchart TD\n  A --> B --> C --> D --> E --> F";
  assert.equal(shouldAutoReflowFlowchartToVertical(alreadyVertical), false);
});
