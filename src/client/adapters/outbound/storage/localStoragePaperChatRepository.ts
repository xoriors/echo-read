import type { PaperChatRepository } from '../../../application/ports/paperChatRepository';
import { LocalStorageRecord } from './localStorageRecord';
import { safeStorage } from './safeStorage';
import { EMPTY_PAPER_CHATS, parsePaperChats, type PaperChats } from '../../../domain/paperChats';

export const PAPER_CHATS_STORAGE_KEY = 'echoread.paperChats.v1';

/** Conversations with papers that survive a refresh. */
export class LocalStoragePaperChatRepository extends LocalStorageRecord<PaperChats> implements PaperChatRepository {
  constructor(storage: Storage | null = safeStorage(), key: string = PAPER_CHATS_STORAGE_KEY) {
    super(key, parsePaperChats, EMPTY_PAPER_CHATS, storage);
  }
}
