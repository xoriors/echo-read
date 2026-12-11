import type { VolumeSetting } from '../../domain/volume';

/** Driven port for where the listener's volume is remembered. */
export interface VolumeRepository {
  read(): VolumeSetting;
  write(setting: VolumeSetting): void;
}
