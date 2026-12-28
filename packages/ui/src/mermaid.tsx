import mermaid from "mermaid";
import { createScratchpadMermaid } from "./mermaidRenderer.tsx";

export const ScratchpadMermaid = createScratchpadMermaid(async () => mermaid);
