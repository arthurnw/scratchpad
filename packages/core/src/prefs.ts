import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_PREFS,
  ScratchpadPrefsPatchSchema,
  ScratchpadPrefsSchema,
  type ScratchpadPrefs,
  type ScratchpadPrefsPatch,
} from "./schema.ts";

export function defaultPrefsPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base = xdg || path.join(os.homedir(), ".config");
  return path.join(base, "scratchpad", "prefs.json");
}

export class ScratchpadPrefsStore {
  private readonly filePath: string;

  constructor(filePath = defaultPrefsPath()) {
    this.filePath = filePath;
  }

  get(): ScratchpadPrefs {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { ...DEFAULT_PREFS, fonts: { ...DEFAULT_PREFS.fonts } };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      const parsed = ScratchpadPrefsSchema.safeParse(raw);
      return parsed.success
        ? parsed.data
        : { ...DEFAULT_PREFS, fonts: { ...DEFAULT_PREFS.fonts } };
    } catch {
      return { ...DEFAULT_PREFS, fonts: { ...DEFAULT_PREFS.fonts } };
    }
  }

  update(patch: ScratchpadPrefsPatch): ScratchpadPrefs {
    const validatedPatch = ScratchpadPrefsPatchSchema.parse(patch);
    const current = this.get();
    const merged: ScratchpadPrefs = ScratchpadPrefsSchema.parse({
      ...current,
      ...validatedPatch,
      fonts: {
        ...current.fonts,
        ...(validatedPatch.fonts ?? {}),
      },
    });
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(merged, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmp, this.filePath);
    return merged;
  }
}
