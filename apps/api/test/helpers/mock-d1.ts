import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

function toSqlParams(params: unknown[]): SQLInputValue[] {
  return params.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') return v;
    if (v instanceof Uint8Array) return v;
    return String(v);
  });
}

export function createTestD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  const migrationsDir = path.resolve(__dirname, '../../migrations');
  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  function makeStatement(query: string, bound: unknown[] = []): D1PreparedStatement {
    const stmt = {
      bind(...values: unknown[]) {
        return makeStatement(query, values);
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const prepared = sqlite.prepare(query);
        const row = prepared.get(...toSqlParams(bound)) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async run() {
        const prepared = sqlite.prepare(query);
        const info = prepared.run(...toSqlParams(bound));
        return {
          success: true,
          meta: {
            changes: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes ?? 0),
            changed_db: Number(info.changes ?? 0) > 0,
          },
          results: [],
        };
      },
      async all<T = unknown>() {
        const prepared = sqlite.prepare(query);
        const rows = prepared.all(...toSqlParams(bound)) as T[];
        return {
          success: true,
          meta: {
            changes: 0,
            last_row_id: 0,
            duration: 0,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            changed_db: false,
          },
          results: rows,
        };
      },
      async raw<T = unknown[]>(options?: { columnNames?: boolean }) {
        const prepared = sqlite.prepare(query);
        const rows = prepared.all(...toSqlParams(bound)) as Array<Record<string, unknown>>;
        const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
        const matrix = rows.map((row) => columns.map((col) => row[col])) as T[];
        if (options?.columnNames) {
          return [columns as unknown as T, ...matrix];
        }
        return matrix;
      },
    };
    return stmt as unknown as D1PreparedStatement;
  }

  const db = {
    prepare(query: string) {
      return makeStatement(query);
    },
    async batch(statements: D1PreparedStatement[]) {
      const results = [];
      for (const s of statements) {
        results.push(await s.all());
      }
      return results;
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  };

  return db as unknown as D1Database;
}
