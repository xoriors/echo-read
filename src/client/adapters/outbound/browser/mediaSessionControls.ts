import type { MediaActions, MediaControls } from '../../../application/ports/mediaControls';

/** The media buttons, over the Media Session API. */
export class MediaSessionControls implements MediaControls {
  constructor(private readonly session: MediaSession | undefined = navigator.mediaSession) {}

  handle(actions: MediaActions | null): void {
    this.set('play', actions?.play);
    this.set('pause', actions?.pause);
  }

  private set(action: MediaSessionAction, run: (() => void) | undefined): void {
    try {
      this.session?.setActionHandler(action, run ? () => run() : null);
    } catch {
      // A browser that does not know the action has no button for it either.
    }
  }
}
