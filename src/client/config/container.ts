import { AnimationFrameTicker } from '../adapters/outbound/audio/animationFrameTicker';
import { NARRATION_SAMPLE_RATE, WebAudioOutput } from '../adapters/outbound/audio/webAudioOutput';
import { ApiClient } from '../adapters/outbound/http/apiClient';
import { HttpContentGateway } from '../adapters/outbound/http/httpContentGateway';
import { HttpPaperGateway } from '../adapters/outbound/http/httpPaperGateway';
import { HttpSpeechGateway } from '../adapters/outbound/http/httpSpeechGateway';
import type { SpeechGateway } from '../application/ports/speechGateway';
import { HttpStudyGateway } from '../adapters/outbound/http/httpStudyGateway';
import { DEFAULT_VOICE, NARRATION_VOICES } from '../../shared/domain/voice';
import { BroadcastStatusChannel } from '../adapters/outbound/status/broadcastStatusChannel';
import { LocalStorageLibraryRepository } from '../adapters/outbound/storage/localStorageLibraryRepository';
import { LocalStoragePaperChatRepository } from '../adapters/outbound/storage/localStoragePaperChatRepository';
import { LocalStoragePaperDeckRepository } from '../adapters/outbound/storage/localStoragePaperDeckRepository';
import { LocalStorageVolumeRepository } from '../adapters/outbound/storage/localStorageVolumeRepository';
import { CardSpeaker } from '../application/cardSpeaker';
import { NarrationPlayer } from '../application/narrationPlayer';
import { VolumeControl } from '../application/volumeControl';
import type { PaperChatRepository } from '../application/ports/paperChatRepository';
import type { PaperDeckRepository } from '../application/ports/paperDeckRepository';
import type { PaperGateway } from '../application/ports/paperGateway';
import type { StatusChannel } from '../application/ports/statusChannel';
import { LoadContentUseCase } from '../application/usecases/loadContent';
import { LibraryService } from '../application/usecases/manageLibrary';
import { ManageStudyUseCase } from '../application/usecases/manageStudy';

export interface AppContainer {
  loadContent: LoadContentUseCase;
  study: ManageStudyUseCase;
  /** Speaks one card without disturbing the document being narrated. */
  cardSpeaker: CardSpeaker;
  player: NarrationPlayer;
  /** One remembered volume for every output that speaks. */
  volume: VolumeControl;
  library: LibraryService;
  /** Paper discovery and the reading list. */
  papers: PaperGateway;
  /** Conversations with papers, kept between visits. */
  paperChats: PaperChatRepository;
  /** Decks made for papers, kept between visits. */
  paperDecks: PaperDeckRepository;
  status: StatusChannel;
  voices: readonly string[];
  /** Speech on its own, for voicing a paper's explainer video. */
  speech: SpeechGateway;
}

/**
 * Composition root for the browser hexagon.
 *
 * The only module that names concrete adapters — everything else depends on
 * ports. Tests build their own container from fakes and get the real use cases.
 */
export function createAppContainer(): AppContainer {
  const status = new BroadcastStatusChannel();
  const api = new ApiClient(status);

  const speech = new HttpSpeechGateway(api);
  // Cards get their own output so stopping one cannot interrupt the other's
  // clock, and so a card never becomes the narrated document.
  const cardAudio = new WebAudioOutput(NARRATION_SAMPLE_RATE);

  const narrationAudio = new WebAudioOutput(NARRATION_SAMPLE_RATE);
  const volume = new VolumeControl(new LocalStorageVolumeRepository());
  volume.attach(narrationAudio);
  volume.attach(cardAudio);

  const player = new NarrationPlayer({
    speech,
    audio: narrationAudio,
    ticker: new AnimationFrameTicker(),
    status,
    defaultVoice: DEFAULT_VOICE,
  });

  return {
    loadContent: new LoadContentUseCase(new HttpContentGateway(api), status),
    study: new ManageStudyUseCase(new HttpStudyGateway(api), status),
    cardSpeaker: new CardSpeaker(speech, cardAudio, status, DEFAULT_VOICE),
    player,
    volume,
    library: new LibraryService(new LocalStorageLibraryRepository()),
    papers: new HttpPaperGateway(api),
    paperChats: new LocalStoragePaperChatRepository(),
    paperDecks: new LocalStoragePaperDeckRepository(),
    status,
    voices: NARRATION_VOICES,
    speech,
  };
}
