# Local AI: implementation plan

- **Status: approved on 26 December 2026. Stage 1 is built. No code with AI is written.** It follows the [plan](AEGIS_INTELLIGENCE_PLAN.md) with the defaults A1 to A10. **Stage 0 is done:** the [measurements](LOCAL_AI_MEASUREMENTS.md) advise against stage 2 with the proposed model.
- Each stage ends with a decision to go on or to stop. **Stopping is a good result if the numbers are bad.**

## Stages

| Stage                    | What                                                                                                        | Ends with                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **0. Measure**           | A test page **outside** the app: the closed place with the real program and the real models, invented texts | Numbers for speed, memory and quality. Go on, change the model, or stop |
| **1. Search with rules** | People, kinds and times in the search field, such as `from Anna, photos, last week`. No model               | Useful by itself, also if everything after it is dropped                |
| **2. Search by meaning** | The closed place, the download, preparing chats, "Similar" results, deleting                                | Switched off until its tests pass on real devices                       |
| **3. Translation**       | Single messages, languages chosen by the user                                                               | The same                                                                |
| **4. Summaries**         | **Not planned.** A new decision with its own security model                                                 | –                                                                       |

**Stage 0 needs permission** to download: ONNX Runtime Web (15 MB) with its tokenizers, the two search models (135 MB and 24 MB), and for translation the two directions between English and German (74 MB) with Mozilla's program (5 MB).

### Stage 1: what was built

Built on 27 December 2026, in `apps/web/src/client/search.ts`. Fixed rules, no model, no download.

| Rule   | Examples                                                                                                    |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| People | `from anna`, `from Anna Smith`, `from me`. Contacts and members of groups                                   |
| Kinds  | `photos`, `videos`, `voice messages`, `audio`, `files`                                                      |
| Times  | `today`, `yesterday`, `monday`, `this week`, `last month`, `last year`, `in march`, `march 2025`, `in 2025` |
| Other  | Every other word has to be in the text or the name of the file                                              |

- **Nothing that the old search found is lost.** Messages that contain the whole text are still found, and counted apart. Words that are no rule stay text, such as "from scratch".
- **It shows how it understood the search,** with usernames, because anyone can choose any other name.
- **Limits:** English words only. Weeks start on Monday. No single dates such as "5 March", no "before" and "after". At most 50 messages for the rules and 50 for the text.

### Stage 0: when to go on

These limits are our proposal. They are not measured.

| Question                                                                            | Go on if                                                                                                 |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Does the real program run in the closed worker?                                     | Yes, in Chrome, Edge and Firefox                                                                         |
| Preparing 1,000 messages of normal length                                           | Under 2 minutes on this laptop, and the chat stays usable meanwhile                                      |
| Preparing one question                                                              | Under 0.5 seconds                                                                                        |
| Memory on top                                                                       | Under 600 MB                                                                                             |
| Quality: 50 invented questions about an invented chat, in English, German and Hindi | The right message is among the first 10 in at least 80%, and clearly more often than with today's search |
| Translating one message                                                             | Under 2 seconds after loading                                                                            |

**Only invented chats are used,** never real messages.

## Loading a model

1. The user turns the feature on and sees the size. On a connection that the browser reports as metered or as "save data", it asks again.
2. The app runs the checks 1 to 4 of [compatibility](LOCAL_AI_COMPATIBILITY.md#how-the-app-finds-out-what-works).
3. It loads from the own server, in parts of 8 MB, with progress and "Cancel". After an interruption it goes on with the next part.
4. It calculates the SHA-256 of the whole file and compares it with the one in the app. A wrong file is deleted.
5. The file goes into the browser's cache under its fingerprint. A new version of the app with another fingerprint loads anew and deletes the old one.
6. Before use, the page hands program and model into the closed place, which tests itself with a fixed sentence.
7. After 5 minutes without use, and on locking, the frame is removed. The next use starts it again from the cache.

**Models are not in the repository and not in the first download of the page.** The operator loads them once with a script that knows the fingerprints. Without them, the server says that the feature is not there, and nothing is shown.

## Preparing chats (stage 2)

- Newest messages first, a few at a time, only while the page is visible and the user is not typing.
- Text only. No files, no names of files, no system lines, no messages that disappear.
- 384 numbers of one byte each. **10,000 messages need about 4 MB.**
- A question is compared with all of them, one by one. For this amount no special index is needed.
- Stopped and continued at any time. It remembers how far it got in each chat.

## What would change

| Part                          | Change                                                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/crypto`             | **Nothing**                                                                                                                                                                                     |
| Message format, protocol      | **Nothing.** Contacts notice nothing, also with older apps                                                                                                                                      |
| Database of the server        | **Nothing**                                                                                                                                                                                     |
| Server                        | One page for the frame with its own strict rules, `frame-src` for the chat page, the model files, and `GET /api/ai` that says what is there. A setting `LOCAL_AI`, **off**                      |
| Database in the browser       | A new version with two stores: prepared data for each message, and the allowed chats. **Only added,** nothing existing is changed. Both belong into the list of encrypted stores in `sealed.ts` |
| `key-store.ts`                | Deleting a message, a chat or the account also deletes the prepared data, in the same transaction                                                                                               |
| `chat-client.ts`              | The only door to the texts: it gives out allowed chats only                                                                                                                                     |
| New folder `apps/web/src/ai/` | The page's side of the closed place, loading, checking. A new ESLint boundary: it may not import the connection, the keys or the sending                                                        |
| New entry `ai-frame`          | The few lines in the frame, and the worker. The only place where the foreign program is bundled                                                                                                 |
| Backups and linked devices    | Nothing. Prepared data stays on its device                                                                                                                                                      |
| New packages                  | One program for search, and later Bergamot. **Only in the worker**                                                                                                                              |

**Risks of the change to the database:** someone who goes back to an older version of the app cannot open the newer database. That is so with every version until now. The prepared data can always be made again, so a failed step may delete it, but never a message.

## Tests

As before: the test first, and every protection is removed once to see its test fail.

| What                       | Test                                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The closed place**       | In Chrome, Firefox and WebKit: code inside tries our server, another server, the database, WebRTC, more code and another address. All have to fail. **These tests come before everything else in stage 2** |
| **Rules of the chat page** | WebAssembly stays blocked there, and only this one frame is allowed                                                                                                                                        |
| **Allowed chats**          | A chat that is not allowed never reaches the closed place, also after changing the setting in the middle                                                                                                   |
| **Deleting**               | Message, message for everyone, chat, account, turning off: nothing is left. Messages that disappear never get in                                                                                           |
| **Encryption**             | With a passphrase, no prepared number is readable in the database. Without one, nothing is stored                                                                                                          |
| **Loading**                | Interrupted, wrong fingerprint, no space, cancelled, offline                                                                                                                                               |
| **Bad answers**            | Too long, of the wrong kind, never, a crash                                                                                                                                                                |
| **Never sent**             | After every action, the server got no new message, and no request contains a word from the chat                                                                                                            |
| **First download**         | The chat's own code grew by 10 KB at most                                                                                                                                                                  |
| **Quality**                | The 50 questions, with a fixed smallest result, run by hand because of the download                                                                                                                        |

A very small invented model stands in for the real one in the automatic tests, so that GitHub does not load 135 MB each time. **The real one is tried by hand before each release.**

## Gates before anyone gets it

1. Stage 0 has passed, with its numbers written down.
2. All tests above are green in the three browsers.
3. It was tried on at least two real computers and, before phones are offered, on real phones.
4. Someone outside has looked at the closed place. The [questions](LOCAL_AI_SECURITY_MODEL.md#questions-for-a-reviewer) are ready.
5. The licenses of program and models are named in the app and in the repository.

## Effort

Stage 0 is small, and it decides about the rest. Stage 1 is small. **Stage 2 is large,** mostly because of deleting, the closed place and the download, not because of the model. Stage 3 is medium, if Mozilla's finished program runs in the closed place.
