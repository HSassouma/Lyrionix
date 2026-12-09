import type {
  Conversation,
  ConversationPatch,
  Message,
  MessagePatch,
  NewConversation,
} from "../model/types.js";

export interface StorageCapabilities {
  /** Appends and the revision bump happen in one transaction. */
  atomicAppend: boolean;
  transactions: boolean;
  listing: "cursor" | "offset";
  /** `false` for in-memory storage: state dies with the process. */
  durable: boolean;
}

export interface Page<T> {
  items: T[];
  nextCursor?: string;
}

export interface ListConversationsQuery {
  ownerId?: string;
  limit?: number;
  cursor?: string;
}

export interface ListMessagesQuery {
  limit?: number;
  cursor?: string;
  before?: number;
  after?: number;
  order?: "asc" | "desc";
}

export interface AppendResult {
  messages: Message[];
  conversation: Conversation;
}

export interface WriteOptions {
  expectedRevision?: number;
}

/**
 * Persistence contract for conversations. Implement this over your own database,
 * filesystem or existing data layer. The library never ships or hosts a database.
 */
export interface ConversationStore {
  readonly capabilities: StorageCapabilities;

  createConversation(input: NewConversation): Promise<Conversation>;
  getConversation(id: string): Promise<Conversation | null>;
  listConversations(query: ListConversationsQuery): Promise<Page<Conversation>>;
  updateConversation(
    id: string,
    patch: ConversationPatch,
    options?: WriteOptions,
  ): Promise<Conversation>;
  /** Cascades: messages belonging to the conversation are removed. */
  deleteConversation(id: string): Promise<void>;

  appendMessages(
    conversationId: string,
    messages: Message[],
    options?: WriteOptions,
  ): Promise<AppendResult>;
  getMessage(conversationId: string, messageId: string): Promise<Message | null>;
  listMessages(conversationId: string, query: ListMessagesQuery): Promise<Page<Message>>;
  updateMessage(conversationId: string, messageId: string, patch: MessagePatch): Promise<Message>;
  deleteMessage(conversationId: string, messageId: string): Promise<void>;
}

/** Optional durable stream-event store enabling stream resumption. */
export interface EventStore {
  append(streamId: string, events: unknown[]): Promise<void>;
  read(streamId: string, afterSeq: number): Promise<unknown[]>;
  markTerminal(streamId: string, status: "complete" | "failed" | "cancelled"): Promise<void>;
}
