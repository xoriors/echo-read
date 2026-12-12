import type { VideoPlayer, VideoPlayerFactory } from '../../../application/ports/videoPlayer';

/** Just the parts of the IFrame Player API this adapter uses. */
interface YtPlayer {
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  loadVideoById(options: { videoId: string; startSeconds: number; endSeconds: number }): void;
  getCurrentTime(): number;
  destroy(): void;
}

interface YtNamespace {
  Player: new (element: HTMLElement, options: object) => YtPlayer;
  PlayerState: { PLAYING: number };
}

declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const API_URL = 'https://www.youtube.com/iframe_api';
let apiLoading: Promise<YtNamespace> | null = null;

/** Loads the IFrame Player API once per page, the first time a player is wanted. */
function loadApi(): Promise<YtNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiLoading ??= new Promise<YtNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = API_URL;
    script.async = true;
    script.onerror = () => {
      apiLoading = null;
      reject(new Error('Could not load the YouTube player.'));
    };
    document.head.appendChild(script);
  });
  return apiLoading;
}

/**
 * A YouTube player from the IFrame Player API, served from
 * youtube-nocookie.com so watching a moment sets no tracking cookies
 * until the reader actually plays it.
 */
export const createYoutubePlayer: VideoPlayerFactory = async (host, videoId) => {
  const YT = await loadApi();
  return new Promise<VideoPlayer>((resolve) => {
    const target = document.createElement('div');
    host.replaceChildren(target);
    const listeners: Array<(playing: boolean) => void> = [];
    let player: YtPlayer;
    const wrapper: VideoPlayer = {
      seek(seconds) {
        player.seekTo(seconds, true);
        player.playVideo();
      },
      playRange(start, end) {
        player.loadVideoById({ videoId, startSeconds: start, endSeconds: end });
      },
      pause: () => player.pauseVideo(),
      currentTime: () => player.getCurrentTime?.() ?? 0,
      onStateChange: (listener) => listeners.push(listener),
      destroy: () => player.destroy(),
    };
    player = new YT.Player(target, {
      host: 'https://www.youtube-nocookie.com',
      videoId,
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
      events: {
        onReady: () => resolve(wrapper),
        onStateChange: (event: { data: number }) => {
          const playing = event.data === YT.PlayerState.PLAYING;
          for (const listener of listeners) listener(playing);
        },
      },
    });
  });
};
