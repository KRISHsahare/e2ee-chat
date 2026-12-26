# Group calls: threat model

- **Status: written on 26 December 2026 for a [design](GROUP_CALLING_DECISION.md) that is not built.** Nobody outside the project has reviewed it.
- It adds to the [threat model of calls](CALLING_THREAT_MODEL.md). Everything there also holds for each pair in a group call. It replaces the short part "Groups (stage 3)" there.

## What we protect

**Sound and picture between the participants, and that each one is the member whose name is shown.** No server may have them in a readable form.

**We do not protect** that a group has a call, who takes part, when, and for how long. We also do not protect against a participant who passes on what they hear.

## What gets worse than with two people

1. **More people hear everything.** One infected device or one dishonest person is enough, and there are up to four.
2. **You may talk to people whom you never accepted as a contact.** The person who invited them decided which keys count for them.
3. **People can see different calls.** If one pair cannot connect, two people are in the same call and do not hear each other.
4. **The server learns more.** Many small messages between the same few people at the same moment look like a group call, and show who belongs together.
5. **Removing someone takes effect in each app separately,** when it gets the news.

## Who sees what

| Who                         | Sees                                                                                                                                                   | Does not see                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| **AEGIS server**            | Who writes to whom, how much and when. From that it can guess the group, the call, and who joins or leaves                                             | The group's name, call messages, media                            |
| **Relay**                   | The addresses of all participants, which connections belong together, when, how long, how much. The logins of one account look alike for up to 6 hours | Usernames, media                                                  |
| **Both together**           | Which usernames had a call with each other                                                                                                             | Media                                                             |
| **A participant**           | The sound and picture of everyone they are connected to. The keys of all members, which they already have from the group                               | The network address of the others                                 |
| **A member who stays out**  | That a call goes on, and who said that they joined                                                                                                     | Media                                                             |
| **Someone who was removed** | Nothing new, once each app knows                                                                                                                       | Media from then on, and anything from before they joined the call |

## Threats

"Rest" is what stays possible.

### Who takes part

| ID  | Threat                                                                            | Protection                                                                                                               | Rest                                                                                                                                              |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-1 | The server adds a secret listener                                                 | It cannot sign a change of the group, and every connection is checked against the signed list                            | A server that lied to the person who invited, so that false keys are in the list. Comparing safety numbers shows it. The tile says "not compared" |
| G-2 | A participant connects two others who both believe they talk to them (V3)         | The identity check for each pair                                                                                         | **Our own step, not reviewed**                                                                                                                    |
| G-3 | A participant speaks or shows a picture as somebody else                          | Every pair has keys of its own, and the tile belongs to the connection                                                   | They can play a recording or a copied voice **as themselves**                                                                                     |
| G-4 | A participant says that someone is there, or not                                  | Each app shows only whom it is connected to itself                                                                       | None for the display. People can still lie in words                                                                                               |
| G-5 | Messages of a call between two people, or of another group, are used in this call | Each message is encrypted for one person and names the group, the call and the pair. A pair that does not fit is dropped | The check on the connection does not name the group. **Question for the reviewer (G9)**                                                           |
| G-6 | A former member joins with old messages                                           | They are not in the signed list, and old messages work once                                                              | See G-7                                                                                                                                           |

### Removing and joining

| ID   | Threat                                                  | Protection                                                                                                                                    | Rest                                                                                                                                                |
| ---- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-7  | The server holds back the news that someone was removed | Participants tell each other over their own connections which change is their newest. Whoever is behind asks for the list and shows a warning | **Until the list arrives, that one connection goes on.** If the server holds the news back from everyone, only the person who removed them knows it |
| G-8  | The removed person tells the others a false state       | Changes are signed. A number alone changes nothing, it only makes the app ask                                                                 | A needless question, limited in number                                                                                                              |
| G-9  | The removed person keeps keys and reads on              | They only have the keys of their own connections, and those end                                                                               | What they already recorded                                                                                                                          |
| G-10 | Someone who joins late reads what was said before       | There was no connection to them before                                                                                                        | None known                                                                                                                                          |
| G-11 | Joining and leaving again and again, to disturb         | A limit for each person. Whoever goes over it is ignored for a while                                                                          | Some disturbance. An administrator can remove them                                                                                                  |
| G-12 | Someone keeps the last place occupied                   | None in the call. Removing them from the group                                                                                                | Possible until then                                                                                                                                 |

### Privacy and devices

| ID   | Threat                                               | Protection                                                                       | Rest                                              |
| ---- | ---------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------- |
| G-13 | Members learn each other's network address           | Always the relay                                                                 | The relay knows all of them                       |
| G-14 | Guessing who speaks from the size of packets         | Constant size of sound, no pauses, loudness is not sent                          | Video follows movement, now in up to three copies |
| G-15 | A member turns on the microphone or camera of others | No message can do it. Joining is always a press of one's own                     | A fault in our code. Needs its own tests          |
| G-16 | Something stays on after leaving                     | One function ends all connections and stops the devices first, as today          | The browser's sign shows it                       |
| G-17 | Someone does not notice who can hear them            | All connected people are always on the screen, also in the small bar as a number | People do not look                                |
| G-18 | A participant records or passes on the call          | **None.** The app must never suggest that there is one                           | Always possible                                   |

### Overload

| ID   | Threat                              | Protection                                                                         | Rest                                     |
| ---- | ----------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------- |
| G-19 | A group call uses up the relay      | Limits for each account and in total. More ports than today                        | A few such calls can fill a small relay  |
| G-20 | A weak phone cannot keep up         | At most 4 people, less picture before less sound. Measured before video is offered | Heat and battery                         |
| G-21 | Members start calls again and again | The limit of calls between two people, for each member. Muting the group           | Annoying until they are muted or removed |

## A participant who is dishonest or infected

| They can                                                   | They cannot                                               |
| ---------------------------------------------------------- | --------------------------------------------------------- |
| Hear and see everyone they are connected to, and record it | Speak as another participant                              |
| Pass it on to somebody outside, live and without a trace   | Hear a pair of others with whom they are not connected    |
| Learn who takes part and when                              | Read earlier calls, or later ones after they were removed |
| Tell others false things, also about who is there          | Change who your app shows as connected                    |
| Leave, come back, and send a bad picture                   | Turn on your microphone or camera, or learn your address  |

**If the keys of a member are stolen before a call,** the thief can take part as that member, if they also control the server or the network. The others see the right name. New keys for the member and a new safety number end that.

## With a media server instead

Not planned now. These threats would come on top, and each needs an answer before that decision:

- **The server could read everything** if our own frame encryption has a fault or is not running. A call without it must not start.
- **Participants could imitate each other,** because everyone has the key of everyone (RFC 9605, section 7.2).
- **After a removal there is a time** in which the old keys still work.
- **The server sees more:** who sends when, the size of each frame, how often keys change. It can hold back or repeat frames, and refusing repeated ones is up to us (sections 7.1, 7.4, 9.3).
- **A key that never changes** was the serious fault found in an audit of such a design ([Trail of Bits](https://trailofbits.com/library/discord-dave/)).

## What we must not say

- "Secure group calls", before someone outside has reviewed this design **and** the calls between two people.
- "Only members can hear this." A member can pass it on.
- "Removed immediately." Each app has to get the news first.
- "Everyone hears everyone." Pairs can be missing.

## Questions for a reviewer

1. Is the identity check of calls between two people enough for pairs in a group, or does it have to name the group and the call (G-5)?
2. Is telling each other the newest change enough against a server that holds back a removal (G-7)? Should the connection stop until the list has arrived?
3. Can fixed roles (the lower username offers) be used against somebody?
4. Can a member bring two others to accept different calls as the same one?
