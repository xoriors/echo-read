import type { MediaActions, MediaControls } from '../../../application/ports/mediaControls';

/** The media buttons, over the Media Session API. */
export class MediaSessionControls implements MediaControls {
  /** Everyone who has asked for the buttons, the last to ask at the end. */
  private readonly claims = new Map<object, MediaActions>();

  constructor(private readonly session: MediaSession | undefined = navigator.mediaSession) {}

  handle(owner: object, actions: MediaActions | null): void {
    // Someone who has asked already keeps their place in the queue.
    if (actions) this.claims.set(owner, actions);
    else this.claims.delete(owner);

    const holder = [...this.claims.values()].at(-1);
    this.set('play', holder?.play);
    this.set('pause', holder?.pause);
  }

  private set(action: MediaSessionAction, run: (() => void) | undefined): void {
    try {
      this.session?.setActionHandler(action, run ?? null);
    } catch {
      // A browser that does not know the action has no button for it either.
    }
  }
}
