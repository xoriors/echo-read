import type { PaperChatRepository } from '../../../application/ports/paperChatRepository';
import { safeStorage } from './safeStorage';
import { EMPTY_PAPER_CHATS, parsePaperChats, type PaperChats } from '../../../domain/paperChats';

export const PAPER_CHATS_STORAGE_KEY = 'echoread.paperChats.v1';

/** Conversations with papers that survive a refresh. A quota failure loses the record, never the page. */
export class LocalStoragePaperChatRepository implements PaperChatRepository {
  /** What was last read or written: one tab owns its chats, so storage is parsed once. */
  private cached: PaperChats | null = null;

  constructor(
    private readonly storage: Storage | null = safeStorage(),
    private readonly key: string = PAPER_CHATS_STORAGE_KEY,
  ) {}

  read(): PaperChats {
    this.cached ??= this.load();
    return this.cached;
  }

  write(chats: PaperChats): void {
    this.cached = chats;
    try {
      this.storage?.setItem(this.key, JSON.stringify(chats));
    } catch {
      // Out of quota or storage disabled: the conversation stays on screen.
    }
  }

  private load(): PaperChats {
    const raw = this.storage?.getItem(this.key);
    if (!raw) return EMPTY_PAPER_CHATS;
    try {
      return parsePaperChats(JSON.parse(raw));
    } catch {
      return EMPTY_PAPER_CHATS;
    }
  }
}
