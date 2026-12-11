/**
 * How loud narration plays, kept between visits.
 *
 * Level and mute are separate on purpose: muting and unmuting must come back
 * to the level the listener chose, not to full volume.
 */
export interface VolumeSetting {
  /** 0–1, the slider's position. */
  level: number;
  muted: boolean;
}

export const DEFAULT_VOLUME: VolumeSetting = { level: 1, muted: false };

/** Steps for keyboard and wheel nudges, in level units. */
export const VOLUME_STEP = 0.05;

export function clampVolume(level: number): number {
  if (!Number.isFinite(level)) return DEFAULT_VOLUME.level;
  return Math.min(1, Math.max(0, level));
}

/**
 * The gain to apply: zero while muted, else the level squared.
 *
 * Loudness is heard on a roughly logarithmic scale, so a linear gain crams all
 * the audible change into the bottom of the slider. Squaring spreads it out:
 * half way is about a quarter of the power, which sounds about half as loud.
 */
export function effectiveVolume(setting: VolumeSetting): number {
  return setting.muted ? 0 : setting.level * setting.level;
}

/** Anything malformed falls back to the default, field by field. */
export function parseVolumeSetting(raw: unknown): VolumeSetting {
  const value = (raw ?? {}) as Partial<VolumeSetting>;
  return {
    level: typeof value.level === 'number' ? clampVolume(value.level) : DEFAULT_VOLUME.level,
    muted: typeof value.muted === 'boolean' ? value.muted : DEFAULT_VOLUME.muted,
  };
}
