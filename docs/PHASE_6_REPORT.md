# Phase 6: security center, visualizer and Security Lab

23 December 2026. It covers the owner's phase 6 and is based on the code after phase 5.

> AEGIS is an educational project. Nobody independent has reviewed it, and this report does not replace that.

## 1. What was built

| Module                      | Built                                                                                                                                                                                         | Not built, or different                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1. Security Center          | The page `#security` has three parts now. The overview shows open warnings, what to improve, stored data, own keys, contacts, logins, sessions and backup. The privacy settings are there too | Linked devices. An account works in one browser, and the page says so        |
| 2. Event timeline           | 22 kinds of events, each with a source, a time, a severity and a topic. Filters, and a chart of the last 14 days in which each day is a button                                                | "Device linked" and "device revoked". See below                              |
| 3. Cryptographic visualizer | Eight topics in the lab under "How it works", step by step, with sample users                                                                                                                 | Device linking is shown as a plan, with a notice that AEGIS does not have it |
| 4. Security Lab             | Eight attacks, each with the views of sender, attacker and receiver, once with the protection and once without. The five older experiments stay                                               |                                                                              |
| 5. Security reports         | A report made in the browser, to read or download as text. Names of contacts are left out unless the user adds them                                                                           | A score. No number could be honest                                           |

No package was added. The server, the encryption and the message format are unchanged.

## 2. Events and where they come from

| Event of the request         | In AEGIS                                                                                                                          | Severity              | Source              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------- |
| Device linked                | Does not exist. The nearest real event is another login to the account                                                            | Serious               | The server's list   |
| Device revoked               | Does not exist. "You ended another login" is recorded after the server confirmed it (new)                                         | Normal                | The user            |
| Contact verified             | Compared, comparison removed, or numbers different                                                                                | Normal, serious       | The user, the app   |
| Identity key changed         | Keys of a contact changed or accepted, own keys replaced on the server                                                            | Serious, normal       | The app             |
| Secure session established   | A new session, once on each side (new)                                                                                            | Normal                | The app             |
| Encryption failure           | A message that could not be decrypted (new)                                                                                       | Worth a look          | The app             |
| Authentication failure       | The server does not know the account (new), a wrong passphrase, or a login that fails because the keys on the server are not ours | Worth a look, serious | The server, the app |
| Suspicious delivery behavior | Missing messages, a repeated old message, an old key for new chats                                                                | Worth a look          | The app             |

The weekly change of the key for new chats is also recorded (new). The texts never say that something was an attack, only what was seen and what it can mean.

**Integrity.** An event is only written where its cause is found in the client. The server can invent senders, so a message that cannot be decrypted names only
people the user knows. The list keeps 500 events, and everyday ones are deleted first, so nobody can push out a warning by causing many others. It is not signed:
whoever controls the unlocked browser can change it, and the page says so.

**Privacy.** An event has a kind, a time, perhaps a username and a number, and nothing else. With a passphrase it is stored encrypted. It is never sent.

## 3. Decisions

- **Warnings follow from the state, not from the list.** A warning disappears when its cause is gone, not when somebody has read it.
- **Unknown is not good.** If the server did not answer, the page says that logins or keys were not checked.
- **A backup asks for the passphrase again,** because it takes out everything at once. Setting, changing and removing the passphrase already worked that way.
- **Ending a login needs no passphrase,** because it only takes access away. The server allows it only for the own account. A locked app can do neither.
- **The lab computes its results.** Whether an attack is blocked comes from the crypto code of the chat, and the page shows what came out. Three things are only
  simulated, and named as samples: the stock of one-time keys, the limit of the server, and the plan for linking devices.
- **"Without the protection"** is a weaker app built only for comparison, with standard functions of the browser, for example encryption without a seal.
- **Several attacks also show what still works,** such as holding back the newest message, or reading along right after a theft.
- **The lab stays isolated.** It may now also use the rules for groups, which have no storage and no network. ESLint and a browser test check that it touches no account and
  no server.

## 4. The security rules of the request

| Rule                                           | How it is met and tested                                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| No plaintext, private keys or session secrets  | Tests search the events for a text and the safety number, allow only six fields, and check the downloaded report |
| Do not imply that the server can read messages | Every event says whether the user, this browser or the server is its source                                      |
| Separate real events from simulations          | The lab is its own page with sample users. The security page says that nothing from it appears there             |
| Simulated attacks are not real ones            | The lab says so at the top                                                                                       |
| No false scores                                | There is none, and a test checks the report for it                                                               |
| Only sample data in the visualizer             | New sample users for every run. Keys appear as short hashes                                                      |
| Access control                                 | Tests: a wrong or missing passphrase gives no backup, and a locked app shows no events and ends no login         |

## 5. Checks

All on the finished code, on Windows with Chrome:

| Check                                                                            | Result                 |
| -------------------------------------------------------------------------------- | ---------------------- |
| Unit and integration tests, with the real client and server                      | 503 passed, 17 skipped |
| Browser tests, with accessibility rules for the new pages at 320 and 1280 pixels | 59 passed              |
| Types, ESLint, Prettier and build                                                | No problem             |
| `npm audit`                                                                      | No known weakness      |
| Search for secrets and databases in files and history                            | Nothing found          |

The 17 skipped tests set or inspect the passphrase themselves, and only make sense in the round without one. They run there.

Problems that were found and fixed:

- A repeated old message was also recorded as "could not be decrypted". It is only one event now.
- A first text about the safety number claimed 5,200 rounds of hashing, as in Signal. The code hashes once, and the texts say so now.
- The events page opened in the middle, because it kept the scroll position of the overview.
- Two older tests found a text twice, so the overview got another word.
- The tests that make a backup now give the passphrase, because the app asks for it.

The colours of the chart were checked for colour blindness. In the dark theme, red and yellow are close for some people. Therefore each part is also named in the legend, in the text on
hover and in the list below.

## 6. What was not tested

- Firefox and Safari, real phones and screen readers.
- An independent review of the texts in the lab. They explain the code as its authors understand it.
- A list of 500 events on a slow device.

## 7. What remains open

- Several devices for each user (phase 7, not started). Then "device linked" and "device revoked" can become real events.
- The app can only record what it sees. A server that holds back everything, or hides a login, leaves no event.
- The list of events cannot prove anything to others, because it is not signed.
- A demonstration of a key log, as the master plan names it for the lab.
