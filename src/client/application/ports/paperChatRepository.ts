import type { PaperChats } from '../../domain/paperChats';

/** Driven port: where conversations with papers are kept between visits. */
export interface PaperChatRepository {
  read(): PaperChats;
  write(chats: PaperChats): void;
}
