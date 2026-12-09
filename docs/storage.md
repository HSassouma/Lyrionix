# Storage

Lyrionix ships storage *behaviour*, not a database. The default is an in-memory store that dies with your process. For anything durable you implement a small interface over your own database, filesystem or data layer.

```ts
import { Lyrionix, MemoryStore } from "lyrionix";

const ai = new Lyrionix({
  providers: { … },
  storage: new MemoryStore(), // the default
});
```

## Semantics

| Property | `MemoryStore` | Custom store |
| --- | --- | --- |
| `durable` | `false` | your call — be honest |
| `atomicAppend` | `true` | set what is true |
| `transactions` | `true` | set what is true |
| `listing` | `cursor` | `cursor` or `offset` |

`chat()` and `stream()` report `persisted: false` with a `storageError` when generation succeeded but the write failed. The library never pretends data was saved.

## The contract

```ts
import type { ConversationStore, Conversation, Message, Page } from "lyrionix";

class MySqlStore implements ConversationStore {
  readonly capabilities = {
    atomicAppend: true,
    transactions: true,
    listing: "cursor" as const,
    durable: true,
  };

  createConversation(input) { … }
  getConversation(id) { … }
  listConversations({ ownerId, limit, cursor }) { … }
  updateConversation(id, patch, options) { … }   // honour options.expectedRevision
  deleteConversation(id) { … }                    // must cascade to messages

  appendMessages(conversationId, messages, options) { … } // assign seq
  getMessage(conversationId, messageId) { … }
  listMessages(conversationId, { limit, cursor, before, after, order }) { … }
  updateMessage(conversationId, messageId, patch) { … }
  deleteMessage(conversationId, messageId) { … }
}
```

Rules that matter:

1. **You assign `seq`.** Append assigns the next per-conversation integer, atomically. Ordering must not depend on `createdAt`.
2. **`revision` is the concurrency token.** Increment it on every write; reject a write whose `expectedRevision` does not match with `STORAGE_CONFLICT`.
3. **Deleting a conversation cascades** to its messages.
4. **Return clones, not internal references**, so callers cannot mutate stored state.
5. **Throw `StorageError`** with a code; do not swallow failures.

A complete, dependency-free JSON-file store is roughly 120 lines and is shown in `examples/` guidance below.

## Concurrency

```ts
const conversation = await ai.conversations.get(id);
await ai.conversations.appendMessage(id, message, { expectedRevision: conversation.revision });
```

A mismatch throws `StorageConflictError` carrying the current revision in `details.revision`, so the caller can retry with fresh state. Stores with `atomicAppend: false` should be treated as single-writer; the library documents rather than hides that.

## What is deliberately absent

No `search`, no full-text index, no vector storage, no user table, no migrations. Those belong to your application or to a dedicated integration package, not to the storage contract every adapter must implement.

## Stream event store

`EventStore` is defined for durable stream resumption but is not wired into the MVP streaming path. Resuming delivery of already-generated events is also not the same as resuming generation at the provider; both facts are documented rather than implied.
