import { safeStorage } from './safeStorage';

/**
 * One JSON record in local storage, read defensively and cached.
 *
 * What was last read or written is kept, so storage is not parsed on every
 * save. Another tab writing the same key drops it, or this tab's next save
 * would write back its stale copy over that tab's changes. A quota failure
 * loses the record, never the page.
 */
export class LocalStorageRecord<T> {
  private cached: T | null = null;

  constructor(
    private readonly key: string,
    private readonly parse: (raw: unknown) => T,
    private readonly empty: T,
    private readonly storage: Storage | null = safeStorage(),
  ) {
    if (typeof window !== 'undefined' && storage) {
      window.addEventListener('storage', (event) => {
        if (event.key === null || event.key === this.key) this.cached = null;
      });
    }
  }

  read(): T {
    this.cached ??= this.load();
    return this.cached;
  }

  write(value: T): void {
    this.cached = value;
    try {
      this.storage?.setItem(this.key, JSON.stringify(value));
    } catch {
      // Out of quota or storage disabled: what is on screen stays.
    }
  }

  private load(): T {
    const raw = this.storage?.getItem(this.key);
    if (!raw) return this.empty;
    try {
      return this.parse(JSON.parse(raw));
    } catch {
      return this.empty;
    }
  }
}
