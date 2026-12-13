import type { VideoQaRepository } from '../../../application/ports/videoQaRepository';
import { EMPTY_VIDEO_QA, parseVideoQa, type VideoQaHistory } from '../../../domain/videoQa';
import { LocalStorageRecord } from './localStorageRecord';
import { safeStorage } from './safeStorage';

export const VIDEO_QA_STORAGE_KEY = 'echoread.videoQa.v1';

/** Questions asked about videos that survive a refresh. */
export class LocalStorageVideoQaRepository extends LocalStorageRecord<VideoQaHistory> implements VideoQaRepository {
  constructor(storage: Storage | null = safeStorage(), key: string = VIDEO_QA_STORAGE_KEY) {
    super(key, parseVideoQa, EMPTY_VIDEO_QA, storage);
  }
}
