import { SerializationError, StorageError } from "../errors/index.js";
import type { Logger } from "../logging.js";
import { emitLog } from "../logging.js";
import { newId, normalizeMessageInput, nowIso } from "../model/parts.js";
import type {
  Conversation,
  ConversationExport,
  ConversationPatch,
  Message,
  MessageInput,
  MessagePatch,
  NewConversation,
} from "../model/types.js";
import type {
  AppendResult,
  ConversationStore,
  ListConversationsQuery,
  ListMessagesQuery,
  Page,
  WriteOptions,
} from "../storage/contract.js";

const EXPORT_FORMAT = "lyrionix.conversation";
const FORMAT_VERSION = 1;
const PAGE_LIMIT = 200;

export interface HistoryOptions {
  includeFailed?: boolean;
  includeIncomplete?: boolean;
}

export class ConversationService {
  readonly #store: ConversationStore;
  readonly #logger?: Logger;

  constructor(store: ConversationStore, logger?: Logger) {
    this.#store = store;
    if (logger !== undefined) this.#logger = logger;
  }

  get store(): ConversationStore {
    return this.#store;
  }

  get capabilities() {
    return this.#store.capabilities;
  }

  async create(input: NewConversation = {}): Promise<Conversation> {
    return this.#store.createConversation(input);
  }

  async get(id: string): Promise<Conversation | null> {
    return this.#store.getConversation(id);
  }

  async require(id: string): Promise<Conversation> {
    const conversation = await this.#store.getConversation(id);
    if (!conversation) {
      throw new StorageError({
        code: "STORAGE_NOT_FOUND",
        message: `Conversation "${id}" was not found.`,
        details: { conversationId: id },
      });
    }
    return conversation;
  }

  async list(query: ListConversationsQuery = {}): Promise<Page<Conversation>> {
    return this.#store.listConversations(query);
  }

  async update(
    id: string,
    patch: ConversationPatch,
    options?: WriteOptions,
  ): Promise<Conversation> {
    return this.#store.updateConversation(id, patch, options);
  }

  async delete(id: string): Promise<void> {
    return this.#store.deleteConversation(id);
  }

  async appendMessage(
    conversationId: string,
    input: MessageInput,
    options?: WriteOptions,
  ): Promise<{ message: Message; conversation: Conversation }> {
    const message = normalizeMessageInput(input, 0, conversationId);
    const result = await this.appendMessages(conversationId, [message], options);
    const stored = result.messages[0];
    if (!stored) {
      throw new StorageError({
        code: "STORAGE_FAILED",
        message: "The storage adapter returned no message for a single append.",
      });
    }
    return { message: stored, conversation: result.conversation };
  }

  async appendMessages(
    conversationId: string,
    messages: Message[],
    options?: WriteOptions,
  ): Promise<AppendResult> {
    return this.#store.appendMessages(conversationId, messages, options);
  }

  async getMessage(conversationId: string, messageId: string): Promise<Message | null> {
    return this.#store.getMessage(conversationId, messageId);
  }

  async listMessages(
    conversationId: string,
    query: ListMessagesQuery = {},
  ): Promise<Page<Message>> {
    return this.#store.listMessages(conversationId, query);
  }

  async updateMessage(
    conversationId: string,
    messageId: string,
    patch: MessagePatch,
  ): Promise<Message> {
    return this.#store.updateMessage(conversationId, messageId, patch);
  }

  async deleteMessage(conversationId: string, messageId: string): Promise<void> {
    return this.#store.deleteMessage(conversationId, messageId);
  }

  /** All messages, ascending by `seq`, with superseded/failed history removed. */
  async history(conversationId: string, options: HistoryOptions = {}): Promise<Message[]> {
    const includeFailed = options.includeFailed ?? false;
    const includeIncomplete = options.includeIncomplete ?? true;
    const collected: Message[] = [];
    let cursor: string | undefined;

    do {
      const page: Page<Message> = await this.#store.listMessages(conversationId, {
        limit: PAGE_LIMIT,
        order: "asc",
        ...(cursor === undefined ? {} : { cursor }),
      });
      collected.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== undefined);

    return collected.filter((message) => {
      if (message.supersededBy !== undefined) return false;
      if (message.status === "failed" && !includeFailed) return false;
      if (message.status === "incomplete" && !includeIncomplete) return false;
      return true;
    });
  }

  /**
   * Edit a user message: create a replacement with `supersedes`, and mark the
   * following assistant turns superseded. Nothing is deleted implicitly.
   */
  async editMessage(
    conversationId: string,
    messageId: string,
    input: MessageInput,
  ): Promise<{ message: Message; superseded: string[] }> {
    const original = await this.#store.getMessage(conversationId, messageId);
    if (!original) {
      throw new StorageError({
        code: "STORAGE_NOT_FOUND",
        message: `Message "${messageId}" was not found in conversation "${conversationId}".`,
        details: { conversationId, messageId },
      });
    }

    const replacement = normalizeMessageInput({ ...input, role: original.role }, 0, conversationId);
    replacement.supersedes = messageId;
    const appended = await this.#store.appendMessages(conversationId, [replacement]);
    const stored = appended.messages[0] as Message;

    const superseded = await this.supersedeAfter(
      conversationId,
      original.seq,
      stored.id,
      stored.id,
    );
    await this.#store.updateMessage(conversationId, messageId, { supersededBy: stored.id });

    return { message: stored, superseded };
  }

  /** Mark a message (and everything after it) as superseded by `byId`. */
  async supersedeAfter(
    conversationId: string,
    afterSeq: number,
    byId: string,
    exceptId?: string,
  ): Promise<string[]> {
    const all = await this.history(conversationId, { includeFailed: true });
    const superseded: string[] = [];
    for (const message of all) {
      if (message.id === exceptId) continue;
      if (message.seq > afterSeq && message.supersededBy === undefined) {
        await this.#store.updateMessage(conversationId, message.id, { supersededBy: byId });
        superseded.push(message.id);
      }
    }
    return superseded;
  }

  async exportConversation(conversationId: string): Promise<ConversationExport> {
    const conversation = await this.require(conversationId);
    const messages = await this.history(conversationId, {
      includeFailed: true,
      includeIncomplete: true,
    });
    return {
      format: EXPORT_FORMAT,
      formatVersion: FORMAT_VERSION,
      exportedAt: nowIso(),
      conversation,
      messages,
    };
  }

  async importConversation(
    data: unknown,
    options: { conversationId?: string } = {},
  ): Promise<{ conversation: Conversation; messages: Message[] }> {
    const parsed = parseExport(data);
    const targetId = options.conversationId ?? newId("conv");

    const conversation = await this.#store.createConversation({
      id: targetId,
      ...(parsed.conversation.title === undefined ? {} : { title: parsed.conversation.title }),
      ...(parsed.conversation.ownerId === undefined
        ? {}
        : { ownerId: parsed.conversation.ownerId }),
      ...(parsed.conversation.metadata === undefined
        ? {}
        : { metadata: parsed.conversation.metadata }),
    });

    const messages = parsed.messages.map((message) => ({
      ...message,
      conversationId: targetId,
      seq: 0,
    }));
    const appended =
      messages.length > 0 ? await this.#store.appendMessages(targetId, messages) : undefined;

    emitLog(this.#logger, {
      level: "debug",
      message: "Imported conversation",
      ...(appended === undefined ? {} : { durationMs: 0 }),
    });

    return { conversation, messages: appended?.messages ?? [] };
  }
}

function parseExport(data: unknown): ConversationExport {
  if (typeof data !== "object" || data === null) {
    throw new SerializationError({
      message: "Conversation import expects an object produced by exportConversation().",
    });
  }
  const record = data as Partial<ConversationExport>;
  if (record.format !== EXPORT_FORMAT) {
    throw new SerializationError({
      message: `Unsupported import format "${String(record.format)}"; expected "${EXPORT_FORMAT}".`,
    });
  }
  if (record.formatVersion !== FORMAT_VERSION) {
    throw new SerializationError({
      message: `Unsupported conversation formatVersion ${String(record.formatVersion)}; this version of Lyrionix reads ${FORMAT_VERSION}.`,
      details: { formatVersion: record.formatVersion },
    });
  }
  if (typeof record.conversation !== "object" || record.conversation === null) {
    throw new SerializationError({
      message: "Imported conversation is missing its conversation record.",
    });
  }
  if (!Array.isArray(record.messages)) {
    throw new SerializationError({
      message: "Imported conversation is missing its messages array.",
    });
  }
  for (const [index, entry] of record.messages.entries()) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof (entry as { role?: unknown }).role !== "string" ||
      !Array.isArray((entry as { parts?: unknown }).parts)
    ) {
      throw new SerializationError({
        message: `Imported conversation has an invalid message at index ${index}.`,
        details: { index },
      });
    }
  }
  return record as ConversationExport;
}
