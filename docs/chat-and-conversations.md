# Chat and conversations

A conversation is a durable application resource — not an array you rebuild on every request. Lyrionix stores messages with stable ids and a per-conversation ordering, and hands the model the right history.

```ts
const conversation = await ai.conversations.create({
  title: "Support chat",
  ownerId: user.id,          // opaque to Lyrionix; your authorization stays yours
  metadata: { tenant: "acme" },
});

const first = await ai.chat({
  conversationId: conversation.id,
  model: "openai/gpt-4.1-mini",
  message: { role: "user", content: "My invoice looks wrong." },
});

const second = await ai.chat({
  conversationId: conversation.id,
  model: "openai/gpt-4.1-mini",
  message: { role: "user", content: "It is invoice 1234." },
});
```

`chat()` persists the user message **before** the provider call, creates a placeholder assistant message with `status: "incomplete"`, then finalizes it to `complete`, `failed` or `cancelled`. A crash therefore leaves an inspectable record instead of losing the turn.

## Conversation operations

```ts
await ai.conversations.get(id);            // Conversation | null
await ai.conversations.list({ limit: 20, ownerId });
await ai.conversations.update(id, { title: "Renamed" });
await ai.conversations.delete(id);         // cascades to messages
await ai.conversations.history(id);        // messages, ascending, superseded removed
await ai.conversations.listMessages(id, { limit: 50, order: "desc" });
await ai.conversations.getMessage(id, messageId);
await ai.conversations.deleteMessage(id, messageId);
```

Pagination uses opaque cursors:

```ts
let cursor: string | undefined;
do {
  const page = await ai.conversations.listMessages(id, { limit: 50, cursor });
  cursor = page.nextCursor;
} while (cursor);
```

Ordering is by `seq`, assigned by the store, never by `createdAt` — clock skew between writers cannot reorder history.

## Message status

| Status | Meaning | Used as context by default |
| --- | --- | --- |
| `complete` | finished normally | yes |
| `incomplete` | interrupted but recoverable | yes, and `chat()` asks you to decide |
| `cancelled` | aborted by the caller | yes |
| `failed` | provider or library error | no |

If the last assistant message is `incomplete`, the next `chat()` throws instead of silently continuing on a broken turn. Choose explicitly:

```ts
await ai.chat({ conversationId, model, message, recovery: "continue" }); // keep it as context
await ai.chat({ conversationId, model, message, recovery: "discard" });  // exclude it
```

## Editing and regeneration

Both are non-destructive: history is linear with an audit trail, and the original message is retained.

```ts
// Replace a user message; later turns are marked superseded.
const { message, superseded } = await ai.conversations.editMessage(id, userMessageId, {
  role: "user",
  content: "Corrected text",
});

// Re-run the model from the same history and replace one assistant message.
const regenerated = await ai.regenerate({
  conversationId: id,
  messageId: assistantMessageId,
  model: "openai/gpt-4.1-mini",
});
```

Superseded messages are excluded from `history()` and from the context sent to the model. Deletion happens only when you delete.

## Persistence outcome

`chat()` distinguishes "the model answered" from "we saved it":

```ts
const result = await ai.chat({ … });
if (result.persisted === false) {
  // result.storageError has the code and message; the text is still valid.
}
```

## Export and import

```ts
const exported = await ai.conversations.exportConversation(id);
await ai.conversations.importConversation(exported);              // new conversation id
await ai.conversations.importConversation(exported, { conversationId: "conv_target" });
```

The export carries `format: "lyrionix.conversation"` and `formatVersion: 1`. Importing a different `formatVersion` throws `SERIALIZATION_FAILED` instead of partially parsing. Message ids and content parts round-trip unchanged; the conversation id is remapped to the target.

## Context management today

Lyrionix does not silently truncate history, and it does not guess token counts. If a conversation exceeds the model's window, the provider error surfaces as `CONTEXT_LENGTH_EXCEEDED`. Trimming, summarisation and token estimation are deliberately not implemented yet (see [Known limitations](./limitations.md)).
