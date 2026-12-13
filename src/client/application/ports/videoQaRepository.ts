import type { VideoQaHistory } from '../../domain/videoQa';

/** Driven port: questions asked about videos, kept between visits. */
export interface VideoQaRepository {
  read(): VideoQaHistory;
  write(history: VideoQaHistory): void;
}
