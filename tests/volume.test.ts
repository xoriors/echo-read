/**
 * The app-wide volume: one setting, remembered between visits, pushed to every
 * speaker — and muting must come back to the chosen level, not to full blast.
 */
import { canSetVolume } from '../src/client/adapters/outbound/browser/browserApis';
import {
  LocalStorageVolumeRepository,
  VOLUME_STORAGE_KEY,
} from '../src/client/adapters/outbound/storage/localStorageVolumeRepository';
import { VolumeControl } from '../src/client/application/volumeControl';
import { DEFAULT_VOLUME, effectiveVolume, parseVolumeSetting } from '../src/client/domain/volume';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  } as Storage;
}

class FakeOutput {
  volume = -1;
  setVolume(volume: number): void {
    this.volume = volume;
  }
}

// --- parsing ---------------------------------------------------------------
check(parseVolumeSetting(null).level === 1 && !parseVolumeSetting(null).muted, 'nothing stored means full volume, unmuted');
check(parseVolumeSetting({ level: 7, muted: 'yes' }).level === 1, 'a level above 1 is clamped');
check(parseVolumeSetting({ level: -3 }).level === 0, 'a level below 0 is clamped');
check(parseVolumeSetting({ level: 0.4, muted: 'yes' }).muted === false, 'a malformed mute flag falls back to unmuted');
check(effectiveVolume({ level: 0.5, muted: false }) === 0.25, 'gain follows the level squared, for an even-sounding slider');
check(effectiveVolume({ level: 0.8, muted: true }) === 0, 'muted is silent whatever the level');

// --- phones that keep the volume to themselves --------------------------------
check(await canSetVolume({ volume: 1 } as HTMLMediaElement), 'an element that takes a volume can be turned down');
const iphone = {
  level: 1,
  get volume() {
    return this.level;
  },
  set volume(level: number) {
    this.level = level;
    queueMicrotask(() => (this.level = 1));
  },
};
check(!(await canSetVolume(iphone as unknown as HTMLMediaElement)), 'one that takes it back a moment later, as on an iPhone, cannot');

// --- control ----------------------------------------------------------------
{
  const storage = fakeStorage();
  const control = new VolumeControl(new LocalStorageVolumeRepository(storage));
  const speaker = new FakeOutput();
  control.attach(speaker);
  check(speaker.volume === effectiveVolume(DEFAULT_VOLUME), 'an attached output gets the current volume at once');

  let notified = 0;
  control.subscribe(() => notified++);
  control.setLevel(0.6);
  check(Math.abs(speaker.volume - 0.36) < 1e-9, 'a new level reaches the attached output');
  check(notified === 1, 'a change notifies listeners');
  check(JSON.parse(storage.getItem(VOLUME_STORAGE_KEY)!).level === 0.6, 'the level is written to storage');

  control.toggleMute();
  check(speaker.volume === 0 && control.getSnapshot().muted, 'mute silences the output');
  control.toggleMute();
  check(control.getSnapshot().level === 0.6 && !control.getSnapshot().muted, 'unmute comes back to the chosen level');

  control.toggleMute();
  control.setLevel(0.3);
  check(!control.getSnapshot().muted, 'moving the slider up while muted unmutes');

  control.setLevel(0);
  control.toggleMute();
  check(control.getSnapshot().level === 1, 'unmuting at zero comes back audible');

  const late = new FakeOutput();
  const detach = control.attach(late);
  detach();
  control.setLevel(0.2);
  check(late.volume === 1, 'a detached output is left alone');

  const reloaded = new VolumeControl(new LocalStorageVolumeRepository(storage));
  check(reloaded.getSnapshot().level === 0.2, 'the setting survives a new visit');
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
