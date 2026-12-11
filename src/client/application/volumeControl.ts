import { clampVolume, effectiveVolume, type VolumeSetting } from '../domain/volume';
import type { Unsubscribe } from './ports/statusChannel';
import type { VolumeRepository } from './ports/volumeRepository';

/** Anything that can be made louder or quieter: a speaker, a video soundtrack. */
export interface Attenuable {
  setVolume(volume: number): void;
}

/**
 * One volume for everything the app says out loud.
 *
 * Article narration, paper briefs, read-aloud cards and the explainer video all
 * play through different outputs, but a listener turns *the app* down, not one
 * of its speakers. So the setting lives here once, is remembered between
 * visits, and is pushed to every output attached to it — including ones that
 * appear later, like the video player, which is built only when opened.
 */
export class VolumeControl {
  private setting: VolumeSetting;
  private readonly outputs = new Set<Attenuable>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly repository: VolumeRepository) {
    this.setting = repository.read();
  }

  getSnapshot = (): VolumeSetting => this.setting;

  subscribe = (listener: () => void): Unsubscribe => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Starts following the setting, at once. Detach when the output goes away. */
  attach(output: Attenuable): Unsubscribe {
    this.outputs.add(output);
    output.setVolume(effectiveVolume(this.setting));
    return () => this.outputs.delete(output);
  }

  /**
   * Sets the level. Dragging the slider up from zero is an unmute: a listener
   * raising the volume wants to hear it, not to find a second switch.
   */
  setLevel(level: number): void {
    const clamped = clampVolume(level);
    this.update({ level: clamped, muted: clamped === 0 ? this.setting.muted : false });
  }

  toggleMute(): void {
    // Unmuting at zero would be silent anyway: come back audible.
    if (this.setting.muted || this.setting.level === 0) {
      this.update({ level: this.setting.level === 0 ? 1 : this.setting.level, muted: false });
    } else {
      this.update({ ...this.setting, muted: true });
    }
  }

  private update(next: VolumeSetting): void {
    if (next.level === this.setting.level && next.muted === this.setting.muted) return;
    this.setting = next;
    this.repository.write(next);
    const volume = effectiveVolume(next);
    for (const output of this.outputs) output.setVolume(volume);
    for (const listener of this.listeners) listener();
  }
}
