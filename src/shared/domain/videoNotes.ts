// notes made from a video, every time is in seconds from the start

export interface VideoPoint {
  t: number;
  text: string;
}

export interface VideoSection {
  start: number;
  end: number;
  title: string;
  points: VideoPoint[];
}

export interface VideoResource {
  t: number;
  label: string;
  url?: string;
}

export interface VideoNotes {
  title: string;
  // three bullets at most
  tldr: string[];
  sections: VideoSection[];
  // tools, books, papers or links the video mentions
  resources: VideoResource[];
}

// 742 seconds becomes 12:22, or 0:12:22 when the video is an hour or longer
export function formatTimestamp(seconds: number, withHours: boolean): string {
  const total = Math.max(0, Math.floor(seconds));
  const secondsPart = String(total % 60).padStart(2, '0');

  if (withHours) {
    const hours = Math.floor(total / 3600);
    const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    return `${hours}:${minutes}:${secondsPart}`;
  }

  return `${Math.floor(total / 60)}:${secondsPart}`;
}

// the link that opens the video at the given second
export function youtubeTimeLink(videoId: string, seconds: number): string {
  return `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(seconds)}s`;
}

// the biggest time in the notes, close to the length of the video
export function notesLength(notes: VideoNotes): number {
  let biggest = 0;

  for (const section of notes.sections) {
    biggest = Math.max(biggest, section.start, section.end);
    for (const point of section.points) {
      biggest = Math.max(biggest, point.t);
    }
  }
  for (const resource of notes.resources) {
    biggest = Math.max(biggest, resource.t);
  }

  return biggest;
}
