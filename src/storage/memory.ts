import { nowIso, newId } from "../model/parts.js";
import type {
  Conversation,
  ConversationPatch,
  Message,
  MessagePatch,
  NewConversation,
} from "../model/types.js";
import { StorageConflictError, StorageError } from "../errors/index.js";
import type {
  AppendResult,
  ConversationStore,
  ListConversationsQuery,
  ListMessagesQuery,
  Page,
  StorageCapabilities,
  WriteOptions,
} from "./contract.js";

const DEFAULT_PAGE_SIZE = 50;

/**
 * The default, non-durable store. Conversation data is held in the current
 * process only and dies with it — documented, and reported through
 * `capabilities.durable`.
 */
export class MemoryStore implements ConversationStore {
  readonly capabilities: StorageCapabilities = {
    atomicAppend: true,
    transactions: true,
    listing: "cursor",
    durable: false,
  };

  readonly #conversations = new Map<string, Conversation>();
  readonly #messages = new Map<string, Message[]>();

  async createConversation(input: NewConversation): Promise<Conversation> {
    const id = input.id ?? newId("conv");
    if (this.#conversations.has(id)) {
      throw new StorageConflictError({
        message: `Conversation "${id}" already exists.`,
        details: { id },
      });
    }
    const timestamp = nowIso();
    const conversation: Conversation = {
      id,
      createdAt: timestamp,
      updatedAt: timestamp,
      revision: 0,
      messageCount: 0,
      formatVersion: 1,
    };
    if (input.ownerId !== undefined) conversation.ownerId = input.ownerId;
    if (input.title !== undefined) conversation.title = input.title;
    if (input.metadata !== undefined) conversation.metadata = structuredClone(input.metadata);
    this.#conversations.set(id, conversation);
    this.#messages.set(id, []);
    return cloneConversation(conversation);
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const conversation = this.#conversations.get(id);
    return conversation ? cloneConversation(conversation) : null;
  }

  async listConversations(query: ListConversationsQuery): Promise<Page<Conversation>> {
    const all = [...this.#conversations.values()]
      .filter(
        (conversation) => query.ownerId === undefined || conversation.ownerId === query.ownerId,
      )
      .sort((a, b) =>
        a.createdAt === b.createdAt
          ? a.id.localeCompare(b.id)
          : a.createdAt.localeCompare(b.createdAt),
      );

    const start = decodeOffset(query.cursor, "conversation");
    const limit = normalizeLimit(query.limit);
    const page = all.slice(start, start + limit);
    const nextCursor = start + limit < all.length ? encodeOffset(start + limit) : undefined;
    return {
      items: page.map(cloneConversation),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
  }

  async updateConversation(
    id: string,
    patch: ConversationPatch,
    options?: WriteOptions,
  ): Promise<Conversation> {
    const conversation = this.#requireConversation(id);
    this.#assertRevision(conversation, options?.expectedRevision);

    if (patch.title !== undefined) conversation.title = patch.title;
    if (patch.ownerId !== undefined) conversation.ownerId = patch.ownerId;
    if (patch.metadata !== undefined) conversation.metadata = structuredClone(patch.metadata);
    conversation.updatedAt = nowIso();
    conversation.revision += 1;
    return cloneConversation(conversation);
  }

  async deleteConversation(id: string): Promise<void> {
    this.#requireConversation(id);
    this.#conversations.delete(id);
    this.#messages.delete(id);
  }

  async appendMessages(
    conversationId: string,
    messages: Message[],
    options?: WriteOptions,
  ): Promise<AppendResult> {
    const conversation = this.#requireConversation(conversationId);
    this.#assertRevision(conversation, options?.expectedRevision);
    const existing = this.#messages.get(conversationId) ?? [];

    const assigned: Message[] = [];
    let nextSeq = existing.length === 0 ? 1 : (existing[existing.length - 1]?.seq ?? 0) + 1;
    for (const message of messages) {
      const stored: Message = { ...cloneMessage(message), conversationId, seq: nextSeq };
      nextSeq += 1;
      assigned.push(stored);
    }

    existing.push(...assigned);
    this.#messages.set(conversationId, existing);
    conversation.messageCount = existing.length;
    conversation.updatedAt = nowIso();
    const lastCreatedAt = assigned[assigned.length - 1]?.createdAt;
    if (lastCreatedAt !== undefined) conversation.lastMessageAt = lastCreatedAt;
    conversation.revision += 1;
    return { messages: assigned.map(cloneMessage), conversation: cloneConversation(conversation) };
  }

  async getMessage(conversationId: string, messageId: string): Promise<Message | null> {
    const found = (this.#messages.get(conversationId) ?? []).find(
      (message) => message.id === messageId,
    );
    return found ? cloneMessage(found) : null;
  }

  async listMessages(conversationId: string, query: ListMessagesQuery): Promise<Page<Message>> {
    this.#requireConversation(conversationId);
    const all = [...(this.#messages.get(conversationId) ?? [])].sort((a, b) => a.seq - b.seq);
    const filtered = all.filter(
      (message) =>
        (query.after === undefined || message.seq > query.after) &&
        (query.before === undefined || message.seq < query.before),
    );
    const ordered = query.order === "desc" ? filtered.reverse() : filtered;
    const start = decodeOffset(query.cursor, "message");
    const limit = normalizeLimit(query.limit);
    const page = ordered.slice(start, start + limit);
    const nextCursor = start + limit < ordered.length ? encodeOffset(start + limit) : undefined;
    return {
      items: page.map(cloneMessage),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
  }

  async updateMessage(
    conversationId: string,
    messageId: string,
    patch: MessagePatch,
  ): Promise<Message> {
    const list = this.#messages.get(conversationId);
    const index = list?.findIndex((message) => message.id === messageId) ?? -1;
    if (!list || index < 0) {
      throw new StorageError({
        message: `Message "${messageId}" was not found in conversation "${conversationId}".`,
        code: "STORAGE_NOT_FOUND",
        details: { conversationId, messageId },
      });
    }
    const current = list[index];
    if (!current) {
      throw new StorageError({ code: "STORAGE_NOT_FOUND", message: "Message disappeared." });
    }
    const updated: Message = { ...current };
    if (patch.parts !== undefined) updated.parts = structuredClone(patch.parts);
    if (patch.status !== undefined) updated.status = patch.status;
    if (patch.metadata !== undefined) updated.metadata = structuredClone(patch.metadata);
    if (patch.providerMetadata !== undefined) {
      updated.providerMetadata = structuredClone(patch.providerMetadata);
    }
    if (patch.supersededBy !== undefined) updated.supersededBy = patch.supersededBy;
    updated.updatedAt = nowIso();
    list[index] = updated;
    return cloneMessage(updated);
  }

  async deleteMessage(conversationId: string, messageId: string): Promise<void> {
    const list = this.#messages.get(conversationId);
    const index = list?.findIndex((message) => message.id === messageId) ?? -1;
    if (!list || index < 0) {
      throw new StorageError({
        message: `Message "${messageId}" was not found in conversation "${conversationId}".`,
        code: "STORAGE_NOT_FOUND",
        details: { conversationId, messageId },
      });
    }
    list.splice(index, 1);
    const conversation = this.#requireConversation(conversationId);
    conversation.messageCount = list.length;
    conversation.updatedAt = nowIso();
    conversation.revision += 1;
  }

  #requireConversation(id: string): Conversation {
    const conversation = this.#conversations.get(id);
    if (!conversation) {
      throw new StorageError({
        message: `Conversation "${id}" was not found.`,
        code: "STORAGE_NOT_FOUND",
        details: { id },
      });
    }
    return conversation;
  }

  #assertRevision(conversation: Conversation, expected: number | undefined): void {
    if (expected !== undefined && conversation.revision !== expected) {
      throw new StorageConflictError({
        message: `Conversation "${conversation.id}" was modified concurrently (expected revision ${expected}, found ${conversation.revision}).`,
        details: {
          conversationId: conversation.id,
          expectedRevision: expected,
          revision: conversation.revision,
        },
      });
    }
  }
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new StorageError({
      code: "STORAGE_FAILED",
      message: `Invalid page limit ${String(limit)}: expected a positive integer.`,
    });
  }
  return Math.min(limit, 500);
}

function encodeOffset(offset: number): string {
  return `off:${offset}`;
}

function decodeOffset(cursor: string | undefined, kind: string): number {
  if (cursor === undefined) return 0;
  const match = /^off:(\d+)$/.exec(cursor);
  if (!match?.[1]) {
    throw new StorageError({
      code: "STORAGE_FAILED",
      message: `Invalid ${kind} cursor "${cursor}".`,
      details: { cursor },
    });
  }
  return Number.parseInt(match[1], 10);
}

function cloneConversation(conversation: Conversation): Conversation {
  return structuredClone(conversation);
}

function cloneMessage(message: Message): Message {
  return structuredClone(message);
}
