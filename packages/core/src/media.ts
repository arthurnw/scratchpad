import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NOTE_IMAGE_PREFIX } from "./schema.ts";

export const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

export const MAX_NOTE_IMAGE_BYTES = 5 * 1024 * 1024;

export function mimeForImagePath(filePath: string, fallback = "application/octet-stream"): string {
  return IMAGE_MIME[path.extname(filePath).toLowerCase()] ?? fallback;
}

export function isPathWithin(target: string, root: string): boolean {
  const resolvedTarget = path.resolve(target);
  const resolvedRoot = path.resolve(root);
  return (
    resolvedTarget === resolvedRoot ||
    resolvedTarget.startsWith(resolvedRoot + path.sep)
  );
}

/**
 * Decode a `data:image/...;base64,...` payload, enforce the 5 MB limit, and
 * write it under `<baseDir>/note-images/<sanitizedThreadId>/<uuid>.<ext>`.
 * Returns the relative path (`note-images/...`).
 */
export function saveNoteImageDataUrl(
  baseDir: string,
  threadId: string,
  dataUrl: string,
): { path: string } {
  const match = dataUrl.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i,
  );
  if (!match) {
    throw new Error("Unsupported image format (use PNG, JPEG, WebP, or GIF)");
  }
  const mime = match[1].toLowerCase();
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_NOTE_IMAGE_BYTES) {
    throw new Error("Image must be between 1 byte and 5 MB");
  }
  const ext =
    mime === "image/jpeg" || mime === "image/jpg"
      ? "jpg"
      : mime === "image/webp"
        ? "webp"
        : mime === "image/gif"
          ? "gif"
          : "png";
  const cleanId = threadId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const dir = path.join(baseDir, "note-images", cleanId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filename = `${randomUUID().slice(0, 12)}.${ext}`;
  fs.writeFileSync(path.join(dir, filename), bytes, { mode: 0o600 });
  return { path: `${NOTE_IMAGE_PREFIX}${cleanId}/${filename}` };
}

/**
 * Safely read a stored note-image by relative path (`note-images/...`).
 * Returns null if the path is invalid, escapes `<baseDir>/note-images`, or does not exist.
 */
export function readNoteImageFile(
  baseDir: string,
  relPath: string,
): { bytes: Buffer; mime: string } | null {
  if (!relPath || relPath.includes("\0") || !relPath.startsWith(NOTE_IMAGE_PREFIX)) {
    return null;
  }
  const root = path.resolve(baseDir, "note-images");
  const target = path.resolve(baseDir, relPath);
  if (!isPathWithin(target, root) || !fs.existsSync(target)) {
    return null;
  }
  const realRoot = fs.existsSync(root) ? fs.realpathSync(root) : root;
  const realTarget = fs.realpathSync(target);
  if (!isPathWithin(realTarget, realRoot)) {
    return null;
  }
  const stat = fs.statSync(realTarget);
  if (!stat.isFile() || stat.size > MAX_NOTE_IMAGE_BYTES) {
    return null;
  }
  return {
    bytes: fs.readFileSync(realTarget),
    mime: mimeForImagePath(realTarget, "image/png"),
  };
}
