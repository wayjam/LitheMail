import { DatabaseSync } from "node:sqlite";

type SqlParam = string | number | bigint | Uint8Array | null;

function normalizeParam(value: unknown): SqlParam {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    return value;
  }
  return String(value);
}

function makeMeta(changes = 0, lastRowId = 0) {
  return {
    duration: 0,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    last_row_id: lastRowId,
    changed_db: changes > 0,
    changes,
  };
}

class SqlitePreparedStatement {
  readonly #db: DatabaseSync;
  readonly #sql: string;
  #params: SqlParam[] = [];

  constructor(db: DatabaseSync, sql: string, params: SqlParam[] = []) {
    this.#db = db;
    this.#sql = sql;
    this.#params = params;
  }

  bind(...values: unknown[]): SqlitePreparedStatement {
    return new SqlitePreparedStatement(this.#db, this.#sql, values.map(normalizeParam));
  }

  #execAll(): { results: Record<string, unknown>[]; changes: number; lastRowId: number } {
    const stmt = this.#db.prepare(this.#sql);
    const trimmed = this.#sql.trimStart();
    const returnsRows =
      /^(?:SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(trimmed) || /\bRETURNING\b/i.test(trimmed);

    if (returnsRows) {
      const rows = stmt.all(...this.#params) as Record<string, unknown>[];
      return { results: rows, changes: rows.length, lastRowId: 0 };
    }
    const info = stmt.run(...this.#params);
    return {
      results: [],
      changes: Number(info.changes ?? 0),
      lastRowId: Number(info.lastInsertRowid ?? 0),
    };
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const { results } = this.#execAll();
    if (results.length === 0) return null;
    const row = results[0];
    if (colName !== undefined) {
      return (colName in row ? row[colName] : null) as T | null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>() {
    const { results, changes, lastRowId } = this.#execAll();
    return {
      results: results as T[],
      success: true as const,
      meta: makeMeta(changes, lastRowId),
    };
  }

  async run() {
    const { results, changes, lastRowId } = this.#execAll();
    return {
      results,
      success: true as const,
      meta: makeMeta(changes, lastRowId),
    };
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
    const { results } = this.#execAll();
    if (results.length === 0) return [];
    const cols = Object.keys(results[0]);
    const rows = results.map((r) => cols.map((c) => r[c]));
    if (options?.columnNames) {
      return [cols, ...rows] as T[];
    }
    return rows as T[];
  }

  _runSync() {
    return this.#execAll();
  }
}

export function createSqliteD1(dbPath: string): {
  db: D1Database;
  raw: DatabaseSync;
  close: () => void;
} {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec("PRAGMA journal_mode = WAL;");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  const d1 = {
    prepare(query: string) {
      return new SqlitePreparedStatement(sqlite, query);
    },
    async batch<T = unknown>(statements: SqlitePreparedStatement[]) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const out = statements.map((stmt) => {
          const { results, changes, lastRowId } = stmt._runSync();
          return {
            results: results as T[],
            success: true as const,
            meta: makeMeta(changes, lastRowId),
          };
        });
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        try {
          sqlite.exec("ROLLBACK");
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    withSession() {
      return Object.assign(d1, {
        getBookmark: () => null,
      });
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  };

  return {
    db: d1 as unknown as D1Database,
    raw: sqlite,
    close: () => sqlite.close(),
  };
}
