// finds the title of a video, gives null when it can not
export interface VideoTitleFetcher {
  fetchTitle(url: string): Promise<string | null>;
}
