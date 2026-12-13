import type { CachedVideoChunk, VideoChunkCache } from '../../../application/ports/videoChunkCache';
import type { VideoNotes } from '../../../../shared/domain/videoNotes';
import type { SqliteDatabaseProvider } from './sqliteDatabase';

interface VideoChunkRow {
  start_s: number;
  end_s: number;
  model: string;
  notes_json: string;
}

/** Keeps the finished parts of long videos in SQLite. */
export class SqliteVideoChunkCache implements VideoChunkCache {
  constructor(private readonly databases: SqliteDatabaseProvider) {}

  async get(cacheKey: string, promptVersion: number, start: number, end: number): Promise<CachedVideoChunk | null> {
    const row = this.databases
      .get()
      .prepare(
        `SELECT start_s, end_s, model, notes_json FROM video_chunk
          WHERE video_id = ? AND prompt_version = ? AND start_s = ? AND end_s = ?`,
      )
      .get(cacheKey, promptVersion, start, end) as unknown as VideoChunkRow | undefined;
    if (!row) return null;
    return { start: row.start_s, end: row.end_s, model: row.model, notes: JSON.parse(row.notes_json) as VideoNotes };
  }

  async put(cacheKey: string, promptVersion: number, chunk: CachedVideoChunk): Promise<void> {
    this.databases
      .get()
      .prepare(
        `INSERT INTO video_chunk (video_id, prompt_version, start_s, end_s, model, notes_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (video_id, prompt_version, start_s, end_s) DO UPDATE SET
           model = excluded.model,
           notes_json = excluded.notes_json,
           created_at = datetime('now')`,
      )
      .run(cacheKey, promptVersion, chunk.start, chunk.end, chunk.model, JSON.stringify(chunk.notes));
  }
}
