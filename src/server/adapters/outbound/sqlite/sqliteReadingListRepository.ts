import type { PaperBrief } from '../../../../shared/domain/paperBrief';
import type { ReadingListItem, ReadingStatus } from '../../../../shared/domain/paperDiscovery';
import type { ReadingJob, ReadingListRepository } from '../../../application/ports/readingListRepository';
import type { SqliteDatabaseProvider } from './sqliteDatabase';

interface ItemRow {
  arxiv_id: string;
  title: string;
  status: ReadingStatus;
  error: string | null;
  added_at: string;
  updated_at: string;
  seen_at: string | null;
}

/** The reading list and its brief queue, in SQLite. */
export class SqliteReadingListRepository implements ReadingListRepository {
  constructor(private readonly databases: SqliteDatabaseProvider) {}

  async add(ownerId: string, papers: ReadonlyArray<{ arxivId: string; title: string }>, at: string): Promise<void> {
    const database = this.databases.get();
    database.prepare('INSERT INTO owner (id) VALUES (?) ON CONFLICT(id) DO NOTHING').run(ownerId);
    const insert = database.prepare(
      `INSERT INTO paper_reading_item (owner_id, arxiv_id, title, status, added_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, ?)
       ON CONFLICT(owner_id, arxiv_id) DO UPDATE
         SET status = 'queued', error = NULL, updated_at = excluded.updated_at
         WHERE paper_reading_item.status = 'failed'`,
    );

    database.exec('BEGIN');
    try {
      for (const paper of papers) insert.run(ownerId, paper.arxivId, paper.title, at, at);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  async list(ownerId: string): Promise<ReadingListItem[]> {
    const rows = this.databases
      .get()
      .prepare(
        `SELECT arxiv_id, title, status, error, added_at, updated_at, seen_at
           FROM paper_reading_item
          WHERE owner_id = ?
          ORDER BY added_at DESC, arxiv_id`,
      )
      .all(ownerId) as unknown as ItemRow[];

    return rows.map((row) => ({
      arxivId: row.arxiv_id,
      title: row.title,
      status: row.status,
      error: row.error,
      addedAt: row.added_at,
      updatedAt: row.updated_at,
      seenAt: row.seen_at,
    }));
  }

  async remove(ownerId: string, arxivId: string): Promise<void> {
    this.databases.get().prepare('DELETE FROM paper_reading_item WHERE owner_id = ? AND arxiv_id = ?').run(ownerId, arxivId);
  }

  async brief(ownerId: string, arxivId: string): Promise<PaperBrief | null> {
    const row = this.databases
      .get()
      .prepare(`SELECT brief FROM paper_reading_item WHERE owner_id = ? AND arxiv_id = ? AND status = 'ready'`)
      .get(ownerId, arxivId) as { brief: string | null } | undefined;
    return parseBrief(row?.brief);
  }

  async markSeen(ownerId: string, arxivId: string, at: string): Promise<void> {
    this.databases
      .get()
      .prepare('UPDATE paper_reading_item SET seen_at = ? WHERE owner_id = ? AND arxiv_id = ? AND seen_at IS NULL')
      .run(at, ownerId, arxivId);
  }

  async claimNext(at: string): Promise<ReadingJob | null> {
    // One statement, so two workers can never claim the same row.
    const row = this.databases
      .get()
      .prepare(
        `UPDATE paper_reading_item SET status = 'preparing', updated_at = ?
          WHERE rowid = (SELECT rowid FROM paper_reading_item WHERE status = 'queued' ORDER BY updated_at, rowid LIMIT 1)
          RETURNING owner_id, arxiv_id`,
      )
      .get(at) as { owner_id: string; arxiv_id: string } | undefined;
    return row ? { ownerId: row.owner_id, arxivId: row.arxiv_id } : null;
  }

  async complete(job: ReadingJob, brief: PaperBrief, at: string): Promise<void> {
    this.databases
      .get()
      .prepare(
        `UPDATE paper_reading_item SET status = 'ready', brief = ?, error = NULL, title = ?, updated_at = ?
          WHERE owner_id = ? AND arxiv_id = ? AND status = 'preparing'`,
      )
      .run(JSON.stringify(brief), brief.paper.title, at, job.ownerId, job.arxivId);
  }

  async fail(job: ReadingJob, error: string, at: string): Promise<void> {
    this.databases
      .get()
      .prepare(
        `UPDATE paper_reading_item SET status = 'failed', error = ?, updated_at = ?
          WHERE owner_id = ? AND arxiv_id = ? AND status = 'preparing'`,
      )
      .run(error, at, job.ownerId, job.arxivId);
  }

  async existingBrief(arxivId: string): Promise<PaperBrief | null> {
    const row = this.databases
      .get()
      .prepare(
        `SELECT brief FROM paper_reading_item
          WHERE arxiv_id = ? AND status = 'ready' AND brief IS NOT NULL
          ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(arxivId) as { brief: string } | undefined;
    return parseBrief(row?.brief);
  }

  async requeueInterrupted(at: string): Promise<number> {
    const result = this.databases
      .get()
      .prepare(`UPDATE paper_reading_item SET status = 'queued', updated_at = ? WHERE status = 'preparing'`)
      .run(at);
    return Number(result.changes);
  }

  async pendingCount(ownerId: string): Promise<number> {
    const row = this.databases
      .get()
      .prepare(`SELECT COUNT(*) AS n FROM paper_reading_item WHERE owner_id = ? AND status IN ('queued', 'preparing')`)
      .get(ownerId) as { n: number };
    return Number(row.n);
  }

  async pushEndpoints(ownerId: string): Promise<string[]> {
    const rows = this.databases
      .get()
      .prepare('SELECT endpoint FROM push_subscription WHERE owner_id = ?')
      .all(ownerId) as unknown as { endpoint: string }[];
    return rows.map((row) => row.endpoint);
  }
}

function parseBrief(json: string | null | undefined): PaperBrief | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as PaperBrief;
  } catch {
    return null;
  }
}
