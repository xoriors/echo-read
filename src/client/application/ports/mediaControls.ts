/** What the phone's own play and pause buttons should do. */
export interface MediaActions {
  /** Absent when what was paused cannot be picked up again. */
  play?: () => void;
  pause: () => void;
}

/**
 * Driven port: the lock screen, the media notification, headset buttons.
 *
 * There is one set of buttons and several things in the app that speak. The
 * last to take them has them; when it gives them back, with `null`, they go to
 * whoever had them before. Asking again while waiting changes what the buttons
 * will do, not whose turn it is.
 */
export interface MediaControls {
  handle(owner: object, actions: MediaActions | null): void;
}
