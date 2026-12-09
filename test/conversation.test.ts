import { describe, expect, it } from "vitest";
import { Lyrionix, InvalidRequestError, StorageError } from "../src/index.js";
import { mockProvider } from "../src/testing.js";
import { MemoryStore } from "../src/storage/memory.js";
import type { ConversationStore } from "../src/storage/contract.js";

function setup(scripts: NonNullable<NonNullable<Parameters<typeof mockProvider>[0]>["scripts"]>) {
  const provider = mockProvider({ scripts });
  const ai = new Lyrionix({ providers: { mock: provider } });
  return { provider, ai };
}

describe("conversations and chat", () => {
  it("persists a multi-turn conversation", async () => {
    const { ai } = setup([{ text: "first answer" }, { text: "second answer" }]);
    const conversation = await ai.conversations.create({ title: "Chat" });

    const first = await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "hello" },
    });
    expect(first.persisted).toBe(true);
    expect(first.message.status).toBe("complete");

    const second = await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "again" },
    });
    expect(second.text).toBe("second answer");

    const history = await ai.conversations.history(conversation.id);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(history.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  it("sends prior turns as context", async () => {
    const { ai, provider } = setup([{ text: "a1" }, { text: "a2" }]);
    const conversation = await ai.conversations.create({});
    await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "one" },
    });
    await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "two" },
    });

    const secondCall = provider.calls[1];
    expect(secondCall?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("requires an existing conversation", async () => {
    const { ai } = setup([{ text: "x" }]);
    await expect(
      ai.chat({
        conversationId: "conv_missing",
        model: "mock/mock-model",
        message: { role: "user", content: "hi" },
      }),
    ).rejects.toThrow(StorageError);
  });

  it("refuses a blind new turn after an incomplete assistant message", async () => {
    const { ai } = setup([{ text: "partial" }]);
    const conversation = await ai.conversations.create({});
    await ai.conversations.appendMessages(conversation.id, [
      {
        id: "msg_partial",
        conversationId: conversation.id,
        seq: 0,
        role: "assistant",
        parts: [{ type: "text", text: "half" }],
        status: "incomplete",
        createdAt: new Date().toISOString(),
      },
    ]);

    await expect(
      ai.chat({
        conversationId: conversation.id,
        model: "mock/mock-model",
        message: { role: "user", content: "next" },
      }),
    ).rejects.toThrow(/incomplete/);

    const continued = await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "next" },
      recovery: "continue",
    });
    expect(continued.text).toBe("partial");
  });

  it("discards an incomplete message when asked", async () => {
    const { ai, provider } = setup([{ text: "fresh" }]);
    const conversation = await ai.conversations.create({});
    await ai.conversations.appendMessages(conversation.id, [
      {
        id: "msg_partial",
        conversationId: conversation.id,
        seq: 0,
        role: "assistant",
        parts: [{ type: "text", text: "half" }],
        status: "incomplete",
        createdAt: new Date().toISOString(),
      },
    ]);

    await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "next" },
      recovery: "discard",
    });
    expect(provider.calls[0]?.messages.map((m) => m.role)).toEqual(["user"]);
  });

  it("marks the assistant message failed when generation throws", async () => {
    const { ai } = setup([{ error: new InvalidRequestError({ message: "provider said no" }) }]);
    const conversation = await ai.conversations.create({});
    await expect(
      ai.chat({
        conversationId: conversation.id,
        model: "mock/mock-model",
        message: { role: "user", content: "hi" },
      }),
    ).rejects.toThrow(/provider said no/);

    const history = await ai.conversations.history(conversation.id, { includeFailed: true });
    expect(history.map((m) => m.status)).toEqual(["complete", "failed"]);
  });

  it("reports persisted: false when storage fails after generation", async () => {
    const store = new MemoryStoreWithFailingUpdate();
    const provider = mockProvider({ scripts: [{ text: "answer" }] });
    const ai = new Lyrionix({ providers: { mock: provider }, storage: store });
    const conversation = await ai.conversations.create({});

    const result = await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "hi" },
    });
    expect(result.text).toBe("answer");
    expect(result.persisted).toBe(false);
    expect(result.storageError?.code).toBe("STORAGE_FAILED");
  });

  it("edits a message without deleting history", async () => {
    const { ai } = setup([{ text: "a1" }, { text: "a2" }]);
    const conversation = await ai.conversations.create({});
    const first = await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "original" },
    });

    const userMessage = (await ai.conversations.history(conversation.id))[0]!;
    const edited = await ai.conversations.editMessage(conversation.id, userMessage.id, {
      role: "user",
      content: "edited",
    });

    expect(edited.message.supersedes).toBe(userMessage.id);
    expect(edited.superseded).toContain(first.message.id);

    const history = await ai.conversations.history(conversation.id);
    expect(history.map((m) => m.parts[0])).toEqual([{ type: "text", text: "edited" }]);
  });

  it("regenerates an assistant message with supersession", async () => {
    const { ai } = setup([{ text: "first" }, { text: "second" }]);
    const conversation = await ai.conversations.create({});
    const first = await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "hi" },
    });

    const regenerated = await ai.regenerate({
      conversationId: conversation.id,
      messageId: first.message.id,
      model: "mock/mock-model",
    });

    expect(regenerated.text).toBe("second");
    const history = await ai.conversations.history(conversation.id);
    expect(history).toHaveLength(2);
    expect(history[1]?.parts).toEqual([{ type: "text", text: "second" }]);

    const original = await ai.conversations.getMessage(conversation.id, first.message.id);
    expect(original?.supersededBy).toBeDefined();
    expect(regenerated.message.supersedes).toBe(first.message.id);
  });

  it("keeps the original message active if regenerate() fails", async () => {
    const { ai } = setup([
      { text: "first" },
      { error: new InvalidRequestError({ message: "provider failed" }) },
    ]);
    const conversation = await ai.conversations.create({});
    const first = await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "hi" },
    });

    await expect(
      ai.regenerate({
        conversationId: conversation.id,
        messageId: first.message.id,
        model: "mock/mock-model",
      }),
    ).rejects.toThrow(/provider failed/);

    const original = await ai.conversations.getMessage(conversation.id, first.message.id);
    expect(original?.supersededBy).toBeUndefined();
    const history = await ai.conversations.history(conversation.id);
    expect(history).toHaveLength(2);
    expect(history[1]?.id).toBe(first.message.id);
  });

  it("does not persist user message if chat() fails validation when both message and prompt are passed", async () => {
    const { ai } = setup([{ text: "never" }]);
    const conversation = await ai.conversations.create({});

    await expect(
      ai.chat({
        conversationId: conversation.id,
        model: "mock/mock-model",
        message: { role: "user", content: "hi" },
        prompt: "duplicate",
      }),
    ).rejects.toThrow(/not both/);

    const history = await ai.conversations.history(conversation.id, {
      includeFailed: true,
      includeIncomplete: true,
    });
    expect(history).toHaveLength(0);
  });

  it("round-trips an exported conversation", async () => {
    const { ai } = setup([{ text: "answer" }]);
    const conversation = await ai.conversations.create({
      title: "Portable",
      metadata: { tenant: "t1" },
    });
    await ai.chat({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "hi" },
    });

    const exported = await ai.conversations.exportConversation(conversation.id);
    expect(exported.format).toBe("lyrionix.conversation");
    expect(exported.formatVersion).toBe(1);

    const imported = await ai.conversations.importConversation(exported);
    expect(imported.conversation.title).toBe("Portable");
    expect(imported.messages.map((m) => m.parts)).toEqual(exported.messages.map((m) => m.parts));
    expect(imported.messages.map((m) => m.id)).toEqual(exported.messages.map((m) => m.id));
  });

  it("rejects an unsupported export format version", async () => {
    const { ai } = setup([{ text: "x" }]);
    await expect(
      ai.conversations.importConversation({
        format: "lyrionix.conversation",
        formatVersion: 99,
        conversation: {},
        messages: [],
      }),
    ).rejects.toThrow(/formatVersion/);
  });
});

class MemoryStoreWithFailingUpdate implements ConversationStore {
  readonly #store = new MemoryStore();
  readonly capabilities = this.#store.capabilities;

  createConversation: ConversationStore["createConversation"] = (input) =>
    this.#store.createConversation(input);
  getConversation: ConversationStore["getConversation"] = (id) => this.#store.getConversation(id);
  listConversations: ConversationStore["listConversations"] = (query) =>
    this.#store.listConversations(query);
  updateConversation: ConversationStore["updateConversation"] = (id, patch, options) =>
    this.#store.updateConversation(id, patch, options);
  deleteConversation: ConversationStore["deleteConversation"] = (id) =>
    this.#store.deleteConversation(id);
  appendMessages: ConversationStore["appendMessages"] = (id, messages, options) =>
    this.#store.appendMessages(id, messages, options);
  getMessage: ConversationStore["getMessage"] = (id, messageId) =>
    this.#store.getMessage(id, messageId);
  listMessages: ConversationStore["listMessages"] = (id, query) =>
    this.#store.listMessages(id, query);
  updateMessage: ConversationStore["updateMessage"] = async () => {
    throw new StorageError({ message: "disk full", code: "STORAGE_FAILED" });
  };
  deleteMessage: ConversationStore["deleteMessage"] = (id, messageId) =>
    this.#store.deleteMessage(id, messageId);
}
