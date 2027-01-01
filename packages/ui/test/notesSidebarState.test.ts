import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hasNonDefaultNotesControls,
  NOTES_FILTERS_OPEN_STORAGE_KEY,
  readNotesFiltersOpen,
  writeNotesFiltersOpen,
} from "../src/notesSidebarState.ts";

function makeMemoryStorage(initial?: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("notesSidebarState", () => {
  it("defaults to collapsed when storage is unset, null, or throws", () => {
    assert.equal(readNotesFiltersOpen(null), false);
    assert.equal(readNotesFiltersOpen(makeMemoryStorage()), false);
    assert.equal(
      readNotesFiltersOpen({
        getItem() {
          throw new Error("storage blocked");
        },
      }),
      false,
    );
  });

  it("persists and restores expanded/collapsed preference", () => {
    const storage = makeMemoryStorage();
    writeNotesFiltersOpen(true, storage);
    assert.equal(storage.getItem(NOTES_FILTERS_OPEN_STORAGE_KEY), "true");
    assert.equal(readNotesFiltersOpen(storage), true);

    writeNotesFiltersOpen(false, storage);
    assert.equal(storage.getItem(NOTES_FILTERS_OPEN_STORAGE_KEY), "false");
    assert.equal(readNotesFiltersOpen(storage), false);
  });

  it("ignores storage write errors gracefully", () => {
    assert.doesNotThrow(() => {
      writeNotesFiltersOpen(true, {
        setItem() {
          throw new Error("quota exceeded");
        },
      });
    });
  });

  it("detects any active search query or non-default filter/sort", () => {
    const base = {
      search: "",
      statusFilter: "open",
      authorFilter: "all",
      blockFilter: "all",
      sortMode: "document",
    };

    assert.equal(hasNonDefaultNotesControls(base), false);
    assert.equal(
      hasNonDefaultNotesControls({ ...base, search: "   " }),
      false,
    );
    assert.equal(
      hasNonDefaultNotesControls({ ...base, search: "todo" }),
      true,
    );
    assert.equal(
      hasNonDefaultNotesControls({ ...base, statusFilter: "done" }),
      true,
    );
    assert.equal(
      hasNonDefaultNotesControls({ ...base, statusFilter: "all" }),
      true,
    );
    assert.equal(
      hasNonDefaultNotesControls({ ...base, authorFilter: "agent" }),
      true,
    );
    assert.equal(
      hasNonDefaultNotesControls({ ...base, blockFilter: "b-1" }),
      true,
    );
    assert.equal(
      hasNonDefaultNotesControls({ ...base, sortMode: "newest" }),
      true,
    );
    assert.equal(
      hasNonDefaultNotesControls({ ...base, sortMode: "oldest" }),
      true,
    );
  });
});
