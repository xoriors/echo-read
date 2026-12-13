import type {
  CachedProcessed,
  ProcessedContentCache,
  ProcessedKind,
} from '../../../application/ports/processedContentCache';
import type { SqliteDatabaseProvider } from './sqliteDatabase';

interface ProcessedRow {
  value_json: string;
  created_at: string;
}

/** Keeps finished articles, PDFs, texts and paper briefs in SQLite. */
export class SqliteProcessedContentCache implements ProcessedContentCache {
  constructor(private readonly databases: SqliteDatabaseProvider) {}

  async get<T>(kind: ProcessedKind, key: string): Promise<CachedProcessed<T> | null> {
    const row = this.databases
      .get()
      .prepare('SELECT value_json, created_at FROM processed_content WHERE kind = ? AND cache_key = ?')
      .get(kind, key) as unknown as ProcessedRow | undefined;
    if (!row) return null;
    return { value: JSON.parse(row.value_json) as T, createdAt: row.created_at };
  }

  async put<T>(kind: ProcessedKind, key: string, value: T): Promise<void> {
    this.databases
      .get()
      .prepare(
        `INSERT INTO processed_content (kind, cache_key, value_json)
         VALUES (?, ?, ?)
         ON CONFLICT (kind, cache_key) DO UPDATE SET
           value_json = excluded.value_json,
           created_at = datetime('now')`,
      )
      .run(kind, key, JSON.stringify(value));
  }
}
