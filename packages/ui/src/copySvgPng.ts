export async function copySvgAsPng(
  container: HTMLElement | null,
  filename = "scratchpad-visual.png",
): Promise<"copied" | "downloaded" | "failed"> {
  if (!container) return "failed";
  const svg = container.querySelector("svg");
  if (!svg) return "failed";

  try {
    const rect = svg.getBoundingClientRect();
    const width = Math.max(200, Math.round(rect.width || 600));
    const height = Math.max(120, Math.round(rect.height || 300));
    const scale = 2;

    const cloned = svg.cloneNode(true) as SVGSVGElement;
    cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    cloned.setAttribute("width", String(width));
    cloned.setAttribute("height", String(height));

    // Inline computed CSS variables used in strokes/fills so standalone Image() resolves them
    const rootStyle = getComputedStyle(container);
    const vars = [
      "--background",
      "--foreground",
      "--card",
      "--muted",
      "--muted-foreground",
      "--border",
      "--primary",
      "--chart-1",
      "--chart-2",
      "--chart-3",
      "--chart-4",
      "--chart-5",
    ];
    const varDecls = vars
      .map((v) => {
        const val = rootStyle.getPropertyValue(v).trim();
        return val ? `${v}: ${val};` : "";
      })
      .filter(Boolean)
      .join(" ");
    const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
    styleEl.textContent = `:root, svg { ${varDecls} }`;
    cloned.insertBefore(styleEl, cloned.firstChild);

    const svgStr = new XMLSerializer().serializeToString(cloned);
    const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("SVG render failed"));
      i.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      URL.revokeObjectURL(url);
      return "failed";
    }
    ctx.scale(scale, scale);
    ctx.fillStyle =
      rootStyle.getPropertyValue("--card").trim() ||
      rootStyle.getPropertyValue("--background").trim() ||
      "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!pngBlob) return "failed";

    if (
      typeof ClipboardItem !== "undefined" &&
      navigator.clipboard?.write
    ) {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": pngBlob }),
        ]);
        return "copied";
      } catch {
        // fall through to download
      }
    }

    const dlUrl = URL.createObjectURL(pngBlob);
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(dlUrl);
    return "downloaded";
  } catch {
    return "failed";
  }
}
