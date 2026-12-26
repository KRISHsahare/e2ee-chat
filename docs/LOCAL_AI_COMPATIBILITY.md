# Local AI: browsers, devices and limits

- **Read and tried on 26 December 2026.** It was written before the [measurements](LOCAL_AI_MEASUREMENTS.md), which answer some of the open questions below.
- Browser versions are from [MDN's data](https://github.com/mdn/browser-compat-data), if nothing else is said.

## In short

| Device                   | Search by meaning                     | Translation          | Summaries                                |
| ------------------------ | ------------------------------------- | -------------------- | ---------------------------------------- |
| Computer, Chrome or Edge | **Expected to work**                  | **Expected to work** | Perhaps, with a good graphics chip       |
| Computer, Firefox        | Expected to work                      | Expected to work     | **No.** Far too slow in a published test |
| Mac, Safari              | Expected, not tried                   | Expected, not tried  | Perhaps                                  |
| Android, Chrome          | To be measured                        | To be measured       | Only strong devices                      |
| **iPhone and iPad**      | **Doubtful.** Perhaps the small model | To be measured       | **No**                                   |

## What browsers offer

| Technology                       | Chrome and Edge                                                                         | Firefox                                                         | Safari                           |
| -------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------- |
| **WebAssembly with SIMD**        | 91                                                                                      | 89                                                              | 16.4                             |
| Permission `wasm-unsafe-eval`    | 97                                                                                      | 102                                                             | 16                               |
| WebAssembly with several threads | 74, Android 88. **Only on a specially shut off page**                                   | 79, the same                                                    | 15.2, the same                   |
| **WebGPU**                       | 113 on Windows, macOS and ChromeOS. Linux only partly. Android from 121 on many devices | Windows 141, Apple chips from 145. **Not on Linux and Android** | 26, only with the newest systems |
| Browser's own translation        | 138, Android 161                                                                        | None                                                            | None                             |
| Browser's own summaries          | 138, not on Android                                                                     | None                                                            | None                             |
| Storage for large files          | Yes                                                                                     | Yes                                                             | Yes, but see below               |

More about WebGPU: [state of the browsers](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status), last changed on 2 October 2026.

**So WebAssembly with SIMD is what we can count on, and WebGPU is not.** Several threads would need another rule for the whole page (`Cross-Origin-Embedder-Policy`). We plan with one thread, and do not know yet if that is fast enough.

## What we saw on this computer

Windows 11, Chrome 159, no window shown:

| Question                                        | Answer                                                                                                                                                |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebAssembly and workers with today's page rules | **Both blocked.** The closed frame of the [security model](LOCAL_AI_SECURITY_MODEL.md#what-we-tried) gets around that without loosening the chat page |
| WebGPU                                          | There, from the Intel chip, also with 16-bit numbers. One buffer can have 2 GB                                                                        |
| WebGPU in the closed worker                     | **Missing**                                                                                                                                           |
| Browser's own summaries and language model      | "unavailable". The browser had an empty profile, so this says little about others                                                                     |
| Browser's own translation                       | "downloadable"                                                                                                                                        |

## Memory

**This is the hard limit, more than speed.** A model has to fit into memory as a whole, next to the working space.

- **iPhone:** the authors of [LlamaWeb](https://arxiv.org/abs/2605.20706) (May 2026) write that Safari allows a tab less than 500 MB. The search model alone has 135 MB, and copies while loading come on top.
- **One program on Safari** needed 10 GB for a file of 2.5 GB before the tab was closed, in the same paper.
- **Weak phones** could hold only the four smallest of ten models in that test.
- `navigator.deviceMemory` exists only in Chrome and Edge, and is rounded. **So it can rule a device out, but never promise that it works.**

## Speed

| Case                                             | Pieces of words a second | From               |
| ------------------------------------------------ | ------------------------ | ------------------ |
| Strong computers with WebGPU, small models       | About 100                | LlamaWeb           |
| Weak phones with WebGPU                          | 4 to 17                  | LlamaWeb           |
| The same computer, Chrome and Firefox (Apple M3) | About 52 and **about 1** | LlamaWeb           |
| Search and translation on the processor          | **Not known**            | We have to measure |

A short summary has about 150 pieces. At 4 a second, that is over half a minute, after the model has read the whole chat.

## Storage

- **Where:** the browser's cache for files (Cache API). Models hold no secrets, so they are not encrypted.
- **Chrome** offered 11 GB in our try. It depends on the free space.
- **Safari deletes stored data of a page after 7 days without a visit** ([WebKit](https://webkit.org/tracking-prevention/)), except for apps on the home screen. That is already true for the messages of AEGIS today. The model would then have to be loaded again.
- `persist()` asks the browser to keep the data. It may say no.

## Download

| Part                          | Size                                  | When                                     |
| ----------------------------- | ------------------------------------- | ---------------------------------------- |
| The chat today                | 357 KB of code, 91 KB when compressed | Always. **It may grow by 10 KB at most** |
| The program for search        | About 15 MB before compression        | After the first yes                      |
| The model for search          | 135 MB, or 24 MB for English only     | After the first yes                      |
| Each direction of translation | 15 to 70 MB                           | When a language is chosen                |
| A model for summaries         | 270 to 570 MB or more                 | Not planned now                          |

## How the app finds out what works

Never by the name of the browser. In this order, and it stops at the first "no":

1. Does the closed place start, with WebAssembly and SIMD inside? This is a small test without a model.
2. Does the browser report at least 4 GB of memory? If it says nothing, go on.
3. Is there twice the space of the download?
4. Is it a phone? Then not yet (A8).
5. After loading: does a fixed sentence give the expected result within 10 seconds? If not, the feature turns itself off and says so.

**Step 5 is the only one that proves anything.** The others only save a useless download.

## Not known, and has to be measured

- Speed and memory of the search model and the translation, with one thread
- Whether ONNX Runtime and Bergamot start in the closed worker, where every file has to be handed in. **If not, the design has to change**
- Real Safari, real phones, and what happens to the battery
- How good the results are in the languages that the users write, also in mixed ones such as Hinglish
