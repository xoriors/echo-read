import { useSyncExternalStore } from 'react';

import type { VolumeSetting } from '../../../../domain/volume';
import { useContainer } from '../ContainerContext';

/** Binds the React tree to the one app-wide volume. */
export function useVolume(): VolumeSetting {
  const { volume } = useContainer();
  return useSyncExternalStore(volume.subscribe, volume.getSnapshot, volume.getSnapshot);
}
