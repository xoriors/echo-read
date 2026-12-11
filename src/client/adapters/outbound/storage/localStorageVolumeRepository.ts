import type { VolumeRepository } from '../../../application/ports/volumeRepository';
import { DEFAULT_VOLUME, parseVolumeSetting, type VolumeSetting } from '../../../domain/volume';
import { LocalStorageRecord } from './localStorageRecord';

export const VOLUME_STORAGE_KEY = 'echoread.volume';

/** The volume in local storage, so it survives a reload and a new visit. */
export class LocalStorageVolumeRepository implements VolumeRepository {
  private readonly record: LocalStorageRecord<VolumeSetting>;

  constructor(storage?: Storage | null) {
    this.record = new LocalStorageRecord(VOLUME_STORAGE_KEY, parseVolumeSetting, DEFAULT_VOLUME, storage);
  }

  read(): VolumeSetting {
    return this.record.read();
  }

  write(setting: VolumeSetting): void {
    this.record.write(setting);
  }
}
