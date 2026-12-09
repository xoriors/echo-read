import {
  DEFAULT_CATEGORIES,
  DEFAULT_INTERESTS,
  isArxivCategory,
  type DiscoveryResult,
} from '../../shared/domain/paperDiscovery';

/**
 * What discovery is tuned to, kept in the browser between visits.
 *
 * Interests are the reader's own words, sent to the ranker as they are; the
 * categories pick which arXiv listings are read.
 */
export interface PaperPreferences {
  interests: string;
  categories: string[];
}

export const DEFAULT_PAPER_PREFERENCES: PaperPreferences = {
  interests: DEFAULT_INTERESTS,
  categories: [...DEFAULT_CATEGORIES],
};

/** Anything malformed falls back to the defaults, field by field. */
export function parsePaperPreferences(raw: string | null): PaperPreferences {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<PaperPreferences> | null;
    const interests = typeof value?.interests === 'string' && value.interests.trim() ? value.interests : DEFAULT_INTERESTS;
    const categories = Array.isArray(value?.categories)
      ? value.categories.filter((category): category is string => typeof category === 'string' && isArxivCategory(category))
      : [];
    return { interests, categories: categories.length > 0 ? categories : [...DEFAULT_CATEGORIES] };
  } catch {
    return DEFAULT_PAPER_PREFERENCES;
  }
}

export function toggleCategory(preferences: PaperPreferences, category: string): PaperPreferences {
  const has = preferences.categories.includes(category);
  const categories = has
    ? preferences.categories.filter((existing) => existing !== category)
    : [...preferences.categories, category];
  // Never empty: with no categories arXiv would contribute nothing at all.
  return categories.length === 0 ? preferences : { ...preferences, categories };
}

/** The last discovery run, kept so returning to the tab does not cost another run. */
export function parseStoredDiscovery(raw: string | null): DiscoveryResult | null {
  try {
    const value = JSON.parse(raw ?? 'null') as DiscoveryResult | null;
    return value && Array.isArray(value.papers) && typeof value.generatedAt === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const minutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
