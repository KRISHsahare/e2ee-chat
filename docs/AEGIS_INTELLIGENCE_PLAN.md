# AEGIS Intelligence: plan

- **Status: approved by the owner on 26 December 2026, with the defaults A1 to A10. Only the search with rules is built, which has no AI.** Task: part 9A.
- Belongs to it: [security model](LOCAL_AI_SECURITY_MODEL.md), [compatibility](LOCAL_AI_COMPATIBILITY.md), [implementation plan](LOCAL_AI_IMPLEMENTATION_PLAN.md).
- **Stage 0 was measured on the same day, and changes the plan:** search by meaning did not pass with the proposed model, the closed place and the translation did. The [measurements](LOCAL_AI_MEASUREMENTS.md) count where this text says something else.

## Recommendation

**Start with search by meaning, then translation. Decide about summaries later, with measurements.**

1. **Both work with small models on the processor**, so they do not depend on WebGPU.
2. **Both can be shut in completely.** In our experiment, code in a closed place reached neither the network nor the stored messages, in Chrome, Firefox and WebKit.
3. **Both are easy to check.** A search result is a real message, and a translation stands next to its original. A summary can be wrong without anyone noticing.

Everything runs on the device, is off at the start, and is allowed chat by chat. **There is no cloud service, also not as a fallback.**

## The nine features

| #   | Feature                    | Needs                                                                    | Result                                                                                                                                      |
| --- | -------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 9   | **Search by meaning**      | A model of about 135 MB that turns text into numbers. No text is made up | **First.** Finds "when do we meet" for "the appointment is at 5"                                                                            |
| 3   | **Search in own words**    | Mostly none: "photos from Anna last week" is a person, a kind and a time | **First, with rules.** The rest of the words goes to the search by meaning                                                                  |
| 4   | **Translation**            | About 20 to 70 MB for each direction                                     | **Second.** One message at a time, on a press                                                                                               |
| 7   | **Reminder suggestions**   | None for clear dates and times                                           | **Rules, later.** The app has no reminders today, and a web page without push can only remind while it is open. That has to be solved first |
| 1   | **Summary of a chat**      | A model that writes text, 270 to 570 MB and more, and in practice WebGPU | **Later, own decision.** Only for strong computers                                                                                          |
| 6   | **Action items**           | The same model                                                           | Later. Each item has to link to its message                                                                                                 |
| 8   | **Summary of documents**   | The same model, and a reader for the file                                | Later, only for plain text. A reader for PDF is much new code that gets files from other people                                             |
| 2   | **Summary of long groups** | The same model, several times: parts first, then the parts together      | **Last.** Faults add up with each step                                                                                                      |
| 5   | **Smart replies**          | The same model                                                           | **Not recommended.** Little use for a large download, and the most likely to put words in someone's mouth                                   |

**What needs no model is not called AI** in the app.

## The options

| Way                                   | For                                                                     | Against                                                                                                                                                                                                                                                                                                                                    | Result                     |
| ------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| **A. WebAssembly, in a closed place** | Works in all current browsers, and can be shut in completely            | Runs on the processor, with one thread there. Too slow for long texts                                                                                                                                                                                                                                                                      | **Recommended**            |
| **B. WebGPU**                         | Many times faster for models that write                                 | Not in every browser and device. In Chrome it is missing in the closed place, so the code would need a place with ways out ([details](LOCAL_AI_SECURITY_MODEL.md#what-we-tried))                                                                                                                                                           | Later, only for summaries  |
| **C. The browser's own AI**           | No download by us, Chrome's texts say that no data is sent when it runs | **The draft standard allows the browser to use a cloud service, and a page cannot tell** ([section 6.5](https://webmachinelearning.github.io/writing-assistance-apis/#privacy-cloud-implementations)). Missing in Firefox and Safari. Chrome needs 22 GB of free space for the large model, and Edge marks its text with an invisible sign | **Not used**               |
| **D. A cloud service**                | Best quality                                                            | Sends messages away                                                                                                                                                                                                                                                                                                                        | **Excluded** by the task   |
| **E. No AI**                          | No new risk, no work                                                    | Search only finds exact words                                                                                                                                                                                                                                                                                                              | Always possible: it is off |

## Which models

Sizes are from the file lists on Hugging Face and from Mozilla's list, read on 26 December 2026.

| Model                                                                                                                                                       | For                    | Download                                                                              | License                    | Fits                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small)                                                                              | Search, many languages | **135 MB**: 118 for the model in 8 bit, and 17 for its list of words                  | MIT                        | **Proposed**                                                                                                      |
| [all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2)                                                                                          | Search, only English   | 23 MB, 8 bit                                                                          | Apache 2.0                 | The small choice, and for phones                                                                                  |
| [Firefox Translations](https://github.com/mozilla/translations)                                                                                             | Translation            | For each direction 15 to 70 MB. English to German 22 or 37 MB, English to Hindi 22 MB | MPL 2.0                    | **Proposed.** Most pairs go through English, which means two models                                               |
| [Qwen3 0.6B](https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX)                                                                                         | Summaries              | 570 MB, 4 bit                                                                         | Apache 2.0                 | To be measured                                                                                                    |
| [Granite 4.0 350M](https://huggingface.co/onnx-community/granite-4.0-350m-ONNX), [SmolLM2 360M](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct) | Summaries              | 350 MB and 273 MB, 4 bit                                                              | Apache 2.0                 | To be measured. Small models get facts wrong more often                                                           |
| Gemma 3, Llama 3.2, LFM2                                                                                                                                    | Summaries              | 273 MB to 1.1 GB                                                                      | **Terms of their own**     | Avoided. [Gemma's](https://ai.google.dev/gemma/terms) rules would have to be passed on to everyone who uses AEGIS |
| NLLB 200                                                                                                                                                    | Translation            | Over 850 MB                                                                           | **Not for commercial use** | Excluded                                                                                                          |

**Quantization** stores each number of a model in 8 or 4 bits instead of 32 or 16. It makes a model several times smaller and a little worse. For search we take 8 bit, and for text 4 bit. It has to be measured, because a file with fewer bits is not always smaller: for the search model, 8 bit is 118 MB and "4 bit" is 399 MB.

The licenses are those of the original models. Some of the converted files name none, so we would convert them ourselves or ask.

**Which program runs them** is decided in stage 0:

| Program                                                                      | License         | Note                                                                                                                                                         |
| ---------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/) 1.31.1        | MIT             | For search. 14.8 MB of WebAssembly. Needs something to cut text into pieces beside it                                                                        |
| [Transformers.js](https://huggingface.co/docs/transformers.js) 4.3.2         | Apache 2.0      | Contains the one above and the cutting. **By default it loads from other servers.** That has to be turned off                                                |
| Bergamot, in [mozilla/translations](https://github.com/mozilla/translations) | MPL 2.0         | For translation, made for the processor. The npm package is from 2022. Mozilla has a newer finished file (3.0, 5 MB) in the list from which Firefox loads it |
| [wllama](https://github.com/ngxson/wllama), [WebLLM](https://webllm.mlc.ai/) | MIT, Apache 2.0 | For models that write. Only for stage 4                                                                                                                      |

## How the user meets it

- **Settings → Smart search and translation.** One page: what it does, how large the download is, that nothing is sent away, and what the server can notice. Off until someone turns it on.
- **Two yeses.** One for the download, and one for each chat. A new chat is never included by itself.
- **Search** shows "Exact" results first and then "Similar". "Similar" results are real messages, with sender and time, never a written answer.
- **Translate** is in the menu of a message. The translation stands below the original and says "Translated on this device. It can be wrong."
- **Delete** is on the same page: the prepared search data, the models, or both, with their sizes.
- **Nothing is ever sent by itself.** There is no path from this part to the sending of messages.

## Fallback

| If                                                               | Then                                                                        |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| The feature is off, or a chat is not allowed                     | The search of today, unchanged                                              |
| The browser lacks something, or the device has too little memory | No switch, and one sentence that says why                                   |
| No space, or the download breaks off                             | It says so. What was complete stays, the rest can be loaded again           |
| The file is not the expected one                                 | It is deleted and not used                                                  |
| The model crashes or takes too long                              | It is ended. The search shows exact results. After three times it turns off |
| No network                                                       | Works, once the model is there                                              |

**No case ever leads to a server.**

## Points that were decided

All ten recommended defaults were approved on 26 December 2026. Stage 0 can still stop the plan.

| #   | Point                              | Recommended default                                                                                 | Alternative                                                  |
| --- | ---------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| A1  | What comes first                   | **Search by meaning**, with rules for people, kinds and times                                       | Translation first, or nothing                                |
| A2  | Where the code runs                | **In the closed place, without WebGPU**                                                             | A place with WebGPU and ways out                             |
| A3  | The browser's own AI               | **Not used,** as long as a page cannot insist on the device                                         | Offer it with a clear warning                                |
| A4  | Where models come from             | **From the own AEGIS server,** with a fixed fingerprint in the app                                  | From Hugging Face, which then learns the address of the user |
| A5  | Which chats                        | **Each chat is allowed on its own**                                                                 | All chats with one press                                     |
| A6  | Prepared search data               | **Stored only if a passphrase is set,** because only then is it encrypted. Otherwise only in memory | Store it always                                              |
| A7  | Messages that disappear            | **Never included**                                                                                  | Include them, and delete with them                           |
| A8  | Phones                             | **Not at first.** Measure, then perhaps the small model                                             | From the start                                               |
| A9  | Summaries, action items, documents | **A decision of its own** after stage 3, with measurements                                          | Plan them now                                                |
| A10 | Smart replies                      | **Left out**                                                                                        | Together with summaries                                      |

## What we must not say

- "AI that never makes mistakes", or "understands your chats".
- "Nobody can know that you use it." The server sees that a model is downloaded.
- "Your contacts agreed." We cannot ask them.
- "Secure", before someone outside has looked at the closed place.
