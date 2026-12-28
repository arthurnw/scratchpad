import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqliteDatabase } from "./store.ts";

export interface NodeSqliteDatabase extends SqliteDatabase {
  pragma(sql: string): void;
  transaction<T extends (...args: never[]) => unknown>(fn: T): T;
  close(): void;
}

/**
 * Opens a SQLite database using Node's built-in `node:sqlite` (`DatabaseSync`)
 * with a better-sqlite3-compatible `.transaction()` helper.
 */
export function openNodeSqlite(filePath: string): NodeSqliteDatabase {
  if (filePath !== ":memory:") {
    mkdirSync(dirname(filePath), { recursive: true });
  }
  const raw = new DatabaseSync(filePath);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

  let txDepth = 0;

  return {
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        get: (...params: unknown[]) => stmt.get(...(params as never[])),
        all: (...params: unknown[]) => stmt.all(...(params as never[])),
        run: (...params: unknown[]) => stmt.run(...(params as never[])),
      };
    },
    exec(sql: string) {
      raw.exec(sql);
    },
    pragma(sql: string) {
      raw.exec(`PRAGMA ${sql}`);
    },
    transaction<T extends (...args: never[]) => unknown>(fn: T): T {
      const wrapped = (...args: Parameters<T>) => {
        const outer = txDepth === 0;
        const sp = `sp_${txDepth}`;
        txDepth += 1;
        raw.exec(outer ? "BEGIN IMMEDIATE" : `SAVEPOINT ${sp}`);
        try {
          const result = fn(...args);
          raw.exec(outer ? "COMMIT" : `RELEASE SAVEPOINT ${sp}`);
          return result;
        } catch (err) {
          raw.exec(outer ? "ROLLBACK" : `ROLLBACK TO SAVEPOINT ${sp}`);
          throw err;
        } finally {
          txDepth -= 1;
        }
      };
      return wrapped as T;
    },
    close() {
      raw.close();
    },
  };
}
