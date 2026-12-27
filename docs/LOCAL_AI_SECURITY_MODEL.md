# Local AI: security and privacy model

- **Status: written on 26 December 2026 for a [plan](AEGIS_INTELLIGENCE_PLAN.md) that is not built.** Nobody outside the project has reviewed it.
- It adds to the [threat model](THREAT_MODEL.md) of the app.

## The rules

| #   | Rule                                      | How it is kept                                                                                                        |
| --- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | **Everything runs on the device**         | The code runs in a place without a network. There is no code for a cloud service                                      |
| 2   | **No readable message leaves the device** | As 1. The browser's own AI is not used, because it may use a cloud service without telling the page                   |
| 3   | **Off until the user turns it on**        | Nothing is downloaded, prepared or shown as active before                                                             |
| 4   | **Only chats that the user allowed**      | The app checks this where it reads the messages, not only on the screen. Turning a chat off deletes its data at once  |
| 5   | **What is stored is encrypted**           | Prepared data is stored only with a passphrase, in the same encrypted way as messages. Without one it stays in memory |
| 6   | **It can be deleted**                     | One button. It also disappears together with its message, its chat and the account                                    |
| 7   | **No training**                           | The programs only run finished models. Nothing is written back, collected or sent, also no numbers about use          |
| 8   | **It is marked**                          | "Similar" and "Translated on this device. It can be wrong." Never mixed with what a person wrote                      |
| 9   | **Nothing is sent by itself**             | The AI part has no access to sending. It gets text and gives back text or numbers                                     |

## What we tried

On 26 December 2026, with a small test page outside the project, in Chrome 159, Firefox 162 and Playwright's WebKit 27.2 on Windows. The code in each place tried to get out. **"Closed" means that the attempt failed.**

| Way out                                 | A worker with its own strict rules | A closed frame (`sandbox`)                                                   | **A worker inside the closed frame** |
| --------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------ |
| Request to our server                   | Closed                             | Closed                                                                       | **Closed**                           |
| Request to another server               | Closed                             | Closed                                                                       | **Closed**                           |
| Load more code                          | Closed                             | Closed                                                                       | **Closed**                           |
| **Database with the messages and keys** | **OPEN in all three**              | Closed                                                                       | **Closed**                           |
| WebRTC                                  | Not tried                          | **OPEN in Chrome,** a packet arrived. Firefox let the page make a connection | **Does not exist there**             |
| Load another address in the frame       | Does not exist there               | **OPEN in all three,** with data in the address                              | Does not exist there                 |
| WebAssembly                             | Works                              | Works                                                                        | **Works**                            |
| WebGPU                                  | Works in Chrome                    | Works in Chrome                                                              | **Missing in Chrome**                |

What follows:

- **A worker alone is not enough.** Code in it could read the whole database of the app, and use the keys that lie there.
- **A closed frame alone is not enough.** A rule against WebRTC (`webrtc 'block'`) changed nothing.
- **The worker inside the closed frame is what we propose.** The price is that WebGPU is missing there, at least in Chrome. In Firefox and WebKit we could not see WebGPU work anywhere on this computer.
- Later that day the real programs ran in this place, also in Edge, and the ways out stayed closed. WebSocket was tried too ([measurements](LOCAL_AI_MEASUREMENTS.md)).
- Real Safari was not tried.

**Something good came out too:** the rules of the chat page hardly change. It needs one permission for this one frame (`frame-src`). It does **not** need the permission for WebAssembly, which stays inside. Today the page blocks WebAssembly and workers completely.

## The design

```
chat page                         closed frame                worker inside
(messages, keys, network)         (our code only,             (the foreign program
                                   a few lines)                and the model)
      │  model, checked before  ──────►  starts the worker ──────►  │
      │  text of allowed chats  ─────────────────────────────────►  │
      │  ◄─────────────────────────────  numbers or text  ────────  │
```

1. **The page** is the only one with a network. It loads the program and the model from its own server, checks their fingerprints (SHA-256, fixed in the app), and hands them in.
2. **The frame** contains only our own few lines. It starts the worker and passes messages on. **Foreign code never runs in the frame itself,** because the frame has two ways out.
3. **The worker** contains the foreign program. It gets text without names, numbers of messages or keys, and gives back an answer.
4. **The page trusts no answer.** It checks kind, length and count, and shows text only as plain text, without links that can be pressed.
5. **Locking, signing out and turning off** remove the frame at once. That frees its memory.

## Who learns what

| Who                                  | Learns                                                                                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AEGIS server**                     | That this address, and probably this account, downloaded a program and a model, and which languages. **Not** the texts, the chats, or how it is used |
| **Hugging Face, Mozilla**            | Nothing from users. Only the operator loads the files from there, once                                                                               |
| **The contact**                      | Nothing. **The app should say so:** it reads their messages on your device, and they do not notice                                                   |
| **Someone with the unlocked device** | Prepared data says nothing more than the messages, which they can read anyway                                                                        |

## Prepared data is as private as messages

For search, each message becomes a row of 384 numbers. **That is not anonymous.** Research has shown that much of a text can be guessed from such numbers ([Morris and others, 2023](https://arxiv.org/abs/2310.06816)). So the numbers are treated like the messages:

- Encrypted together with them, and only stored if there is a passphrase
- Deleted **in the same step** as the message, also when it is deleted for everyone
- **Never made** for messages that disappear
- Not in backups, and not sent to other devices of the same user. They can be made again

## Threats

| ID    | Threat                                                       | Protection                                                                                                         | Rest                                                                                                                                                                 |
| ----- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI-1  | The foreign program or one of its packages is malicious      | The closed place. A fixed version and fingerprint. No package runs in the chat page                                | It can give wrong answers. A fault in the browser could open the closed place                                                                                        |
| AI-2  | A changed model                                              | Fingerprint in the app                                                                                             | A model that is bad from the start. **A malicious server can change the whole app anyway,** as the threat model says                                                 |
| AI-3  | A model file that breaks the program that reads it           | As AI-1 and AI-2. It runs in WebAssembly, in the closed place                                                      | A crash                                                                                                                                                              |
| AI-4  | **A contact writes text that gives the model orders**        | Search and translation have nothing to give orders to: no tools, no sending. Answers are plain text                | A translation can be led astray. **For summaries this is a real problem without a full solution** ([OWASP](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)) |
| AI-5  | A wrong translation or summary is believed                   | It is marked, the original stays visible, and a summary would have to link each sentence to its message            | People trust what is written well                                                                                                                                    |
| AI-6  | A chat is included that the user did not allow               | Checked where messages are read. Has its own tests                                                                 | A fault in our code                                                                                                                                                  |
| AI-7  | Prepared data stays behind after the message is deleted      | The same step deletes both. A test looks for leftovers                                                             | Memory of the computer until the program is ended                                                                                                                    |
| AI-8  | The browser writes data to the disk while it calculates      | None from us. The same is true for the messages themselves                                                         | Known limit of every web app                                                                                                                                         |
| AI-9  | A message is so long or strange that the device hangs        | Limits for length and time, one task at a time. The worker is ended from outside                                   | Battery and heat                                                                                                                                                     |
| AI-10 | A later version sends data after all                         | A test in the browser that fails if the closed place reaches the network. Rules of the page as a second protection | The operator can deliver other code                                                                                                                                  |
| AI-11 | The server learns the languages of a user from the downloads | It is said before the download                                                                                     | The server learns them                                                                                                                                               |
| AI-12 | A contact does not want their messages used like this        | We say it honestly in the app. Messages that disappear are left out                                                | We cannot give them a say. A setting for that would be a promise that another app can break                                                                          |

## If summaries come later

They would need WebGPU, and with it the frame that has ways out. Before that decision:

- Is WebGPU available in the closed worker by then? That would settle it.
- If not: is a fixed, checked program with a way out acceptable, if it sees whole conversations? **Our answer today is no.**
- How is a text handled that gives the model orders (AI-4)?

## Questions for a reviewer

1. Is there a way out of the worker inside the closed frame that we did not try?
2. Can the foreign program reach the frame around it, other than with messages?
3. Is it right to check the fingerprint in the page, and not again inside?
