import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/storage/memory.js";
import { StorageConflictError, StorageError } from "../src/errors/index.js";
import { normalizeMessageInput } from "../src/model/parts.js";

const message = (text: string) => normalizeMessageInput({ role: "user", content: text }, 0);

describe("MemoryStore", () => {
  it("creates, reads, lists and deletes conversations", async () => {
    const store = new MemoryStore();
    const created = await store.createConversation({ title: "First" });
    expect(created.id).toMatch(/^conv_/);
    expect(created.revision).toBe(0);
    expect(created.formatVersion).toBe(1);

    expect(await store.getConversation(created.id)).toMatchObject({ title: "First" });

    const page = await store.listConversations({});
    expect(page.items).toHaveLength(1);

    await store.deleteConversation(created.id);
    expect(await store.getConversation(created.id)).toBeNull();
    await expect(store.deleteConversation(created.id)).rejects.toThrow(StorageError);
  });

  it("assigns contiguous, deterministic seq values", async () => {
    const store = new MemoryStore();
    const conversation = await store.createConversation({});
    const first = await store.appendMessages(conversation.id, [message("a"), message("b")]);
    expect(first.messages.map((m) => m.seq)).toEqual([1, 2]);

    const second = await store.appendMessages(conversation.id, [message("c")]);
    expect(second.messages[0]?.seq).toBe(3);
    expect(second.conversation.messageCount).toBe(3);
  });

  it("keeps ordering under concurrent appends", async () => {
    const store = new MemoryStore();
    const conversation = await store.createConversation({});
    await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        store.appendMessages(conversation.id, [message(`m${index}`)]),
      ),
    );
    const page = await store.listMessages(conversation.id, { limit: 100 });
    const seqs = page.items.map((item) => item.seq);
    expect(seqs).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));
  });

  it("rejects a stale expectedRevision with STORAGE_CONFLICT", async () => {
    const store = new MemoryStore();
    const conversation = await store.createConversation({});
    await store.appendMessages(conversation.id, [message("a")]);
    const current = await store.getConversation(conversation.id);

    await expect(
      store.appendMessages(conversation.id, [message("b")], { expectedRevision: 0 }),
    ).rejects.toBeInstanceOf(StorageConflictError);

    const ok = await store.appendMessages(conversation.id, [message("b")], {
      ...(current === null ? {} : { expectedRevision: current.revision }),
    });
    expect(ok.messages[0]?.seq).toBe(2);
  });

  it("paginates ascending and descending with stable cursors", async () => {
    const store = new MemoryStore();
    const conversation = await store.createConversation({});
    await store.appendMessages(
      conversation.id,
      Array.from({ length: 10 }, (_, index) => message(`m${index}`)),
    );

    const firstPage = await store.listMessages(conversation.id, { limit: 4 });
    expect(firstPage.items.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(firstPage.nextCursor).toBeDefined();

    const secondPage = await store.listMessages(conversation.id, {
      limit: 4,
      ...(firstPage.nextCursor === undefined ? {} : { cursor: firstPage.nextCursor }),
    });
    expect(secondPage.items.map((m) => m.seq)).toEqual([5, 6, 7, 8]);

    const descending = await store.listMessages(conversation.id, { limit: 3, order: "desc" });
    expect(descending.items.map((m) => m.seq)).toEqual([10, 9, 8]);

    const after = await store.listMessages(conversation.id, { after: 7 });
    expect(after.items.map((m) => m.seq)).toEqual([8, 9, 10]);
  });

  it("cascades message deletion with the conversation", async () => {
    const store = new MemoryStore();
    const conversation = await store.createConversation({});
    await store.appendMessages(conversation.id, [message("a")]);
    await store.deleteConversation(conversation.id);
    await expect(store.listMessages(conversation.id, {})).rejects.toThrow(StorageError);
  });

  it("updates and deletes individual messages", async () => {
    const store = new MemoryStore();
    const conversation = await store.createConversation({});
    const appended = await store.appendMessages(conversation.id, [message("a")]);
    const target = appended.messages[0]!;

    const updated = await store.updateMessage(conversation.id, target.id, { status: "failed" });
    expect(updated.status).toBe("failed");

    await store.deleteMessage(conversation.id, target.id);
    expect(await store.getMessage(conversation.id, target.id)).toBeNull();
    await expect(store.deleteMessage(conversation.id, target.id)).rejects.toThrow(StorageError);
  });

  it("rejects invalid page limits", async () => {
    const store = new MemoryStore();
    const conversation = await store.createConversation({});
    await expect(store.listMessages(conversation.id, { limit: 0 })).rejects.toThrow(StorageError);
  });

  it("isolates stored metadata and message parts from caller mutation", async () => {
    const store = new MemoryStore();
    const meta = { tag: "initial" };
    const conversation = await store.createConversation({ metadata: meta });
    meta.tag = "mutated";
    expect((await store.getConversation(conversation.id))?.metadata).toEqual({ tag: "initial" });

    const appended = await store.appendMessages(conversation.id, [message("a")]);
    const partsPatch = [{ type: "text" as const, text: "updated" }];
    await store.updateMessage(conversation.id, appended.messages[0]!.id, { parts: partsPatch });
    partsPatch[0]!.text = "mutated";

    const stored = await store.getMessage(conversation.id, appended.messages[0]!.id);
    expect(stored?.parts).toEqual([{ type: "text", text: "updated" }]);
  });
});
