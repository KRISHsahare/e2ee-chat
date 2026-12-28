import type { LinkProblem } from '../client/linking.ts';
import type { FileKind } from '../client/content.ts';
import type { SearchRules } from '../client/search.ts';
import type {
  ChatEvent,
  ConversationSummary,
  Notice,
  SecurityEvent,
  Settings,
} from '../client/key-store.ts';
import { APP_NAME } from './Brand.tsx';
import { formatDates } from './format.ts';

/** What happened in a chat, as a sentence. */
export function describeEvent(event: ChatEvent, us: string): string {
  const { by } = event;
  const who = by === us ? 'You' : by;
  const user = 'user' in event ? event.user : undefined;
  const whom = user === us ? 'you' : (user ?? '');
  switch (event.kind) {
    case 'timer':
      return event.expiresIn === null
        ? `${who} turned off disappearing messages`
        : `${who} set new messages to disappear after ${describeTime(event.expiresIn)}`;
    case 'call':
      return describeCall(event, us);
    case 'contact-request':
      return by === us ? 'You asked to be contacts' : `${by} asked to be your contact`;
    case 'contact-accepted':
      return by === us ? 'You accepted the request' : `${by} accepted your request`;
    case 'created':
      return `${who} created the group`;
    case 'invited':
      return `${who} invited ${whom}`;
    case 'joined':
      return `${who} joined`;
    case 'left':
      return `${who} left`;
    case 'removed':
      return `${who} removed ${whom}`;
    case 'info':
      return `${who} changed the name or description`;
    case 'admin':
      return `${who} made ${whom} an administrator`;
    case 'not-admin':
      return `${who} removed ${whom} as administrator`;
    case 'device-added':
      return `${by} linked another device`;
    case 'device-removed':
      return `${by} removed a device`;
  }
}

/** For example "Voice call, 12 minutes" or "Missed video call". */
function describeCall(
  { by, media, result, seconds = 0 }: Extract<ChatEvent, { kind: 'call' }>,
  us: string,
): string {
  const call = `${media} call`;
  const isOurs = by === us;
  switch (result) {
    case 'answered': {
      const time =
        seconds < 60 ? countOf(seconds, 'second') : countOf(Math.round(seconds / 60), 'minute');
      return `${isOurs ? 'You called' : `${by} called`}: ${call}, ${time}`;
    }
    case 'missed':
      return `Missed ${call} from ${by}`;
    case 'unanswered':
      return `Your ${call} was not answered`;
    case 'declined':
      return isOurs ? `Your ${call} was not taken` : `You declined a ${call} from ${by}`;
    case 'failed':
      return `The ${call} could not be connected`;
  }
}

/** The name of a chat. Usernames are unique, but anyone can choose any group name. */
export const chatName = ({ peer, group }: ConversationSummary) => group?.name ?? peer;

/** One line about the newest message, for the list of chats. */
export function preview({ lastMessage, person }: ConversationSummary, us: string): string {
  const { status, problem, event, isDeleted, from } = lastMessage;
  const text = excerpt(lastMessage);
  if (person?.isBlocked) return 'Blocked';
  if (event) return describeEvent(event, us);
  if (status === 'unreadable') {
    return problem === 'identity_changed' ? 'Blocked, the keys changed' : 'Could not decrypt';
  }
  if (status === 'unsupported') return 'Needs a newer version of the app';
  if (isDeleted) return 'Message deleted';
  if (status === 'received') return from === undefined ? text : `${from}: ${text}`;
  if (lastMessage.isUndelivered) return `Not delivered: ${text}`;
  return status === 'failed' ? `Not sent: ${text}` : `You: ${text}`;
}

/** The text is left out unless the user wants it, because others may see the screen. */
export function describeNotice(
  notice: Notice,
  { showsText, showsName }: Pick<Settings, 'showsText' | 'showsName'>,
) {
  const { kind, from, groupName, event } = notice;
  // About security the name is what matters. Outside the app, describeForSystem leaves it out.
  if (!showsName && kind !== 'security') return { title: APP_NAME, text: 'Something new' };
  const text = excerpt(notice);
  const title = groupName ?? from;
  switch (kind) {
    case 'message': {
      if (showsText && text !== '')
        return { title, text: groupName === undefined ? text : `${from}: ${text}` };
      return { title, text: groupName === undefined ? 'Sent you a message' : `${from} wrote` };
    }
    case 'request':
      return { title, text: 'Wants to contact you' };
    case 'accepted':
      return { title, text: 'Accepted your request' };
    case 'group':
      return { title, text: `${from} ${notice.text}` };
    case 'security':
      return event ? describeSecurityEvent(event) : { title: 'Security', text };
  }
}

/** The same outside the app, where others may see it and the system may keep it. */
export const describeForSystem = (
  notice: Notice,
  settings: Pick<Settings, 'showsText' | 'showsName'>,
) =>
  notice.kind === 'security' && !settings.showsName
    ? { title: APP_NAME, text: 'There is a security warning. Open the app to see it.' }
    : describeNotice(notice, settings);

/** What happened, what it can mean, and what to do about it. */
export function describeSecurityEvent({ kind, user = '', count = 1 }: SecurityEvent): {
  title: string;
  text: string;
} {
  switch (kind) {
    case 'keys-changed':
      return {
        title: `The keys for ${user} changed`,
        text: 'They may have a new account, or someone may be pretending to be them. Nothing is sent until you accept the new keys.',
      };
    case 'keys-accepted':
      return { title: `You accepted new keys for ${user}`, text: 'Compare the new safety number.' };
    case 'verified':
      return {
        title: `You compared keys with ${user}`,
        text: 'You marked the numbers as the same, or entered one that fits.',
      };
    case 'unverified':
      return {
        title: `${user} is no longer marked as compared`,
        text: 'You removed the mark yourself.',
      };
    case 'verification-failed':
      return {
        title: `The safety number of ${user} is different`,
        text: 'Check for a typing mistake. If there is none, someone may be reading your messages, so do not send anything private.',
      };
    case 'old-prekey':
      return {
        title: `The server offered an old key for ${user}`,
        text: `Your message waits until there is a newer one. Often ${user} was just offline for a long time, but the server could also be repeating a stolen key.`,
      };
    case 'no-one-time-prekey':
      return {
        title: `A chat with ${user} started without a one-time key`,
        text: 'The server had none left, or kept it back. The first message is protected a little less until they answer.',
      };
    case 'messages-missing':
      return {
        title: `${countOf(count, 'message')} from ${user} did not arrive`,
        text: 'Later ones did. They may have waited on the server for too long, or it holds them back. Ask what you missed.',
      };
    case 'replay-refused':
      return {
        title: `An old message in the name of ${user} was refused`,
        text: 'It belongs to a session that has ended. The server delivered it again.',
      };
    case 'contact-device-added':
      return {
        title: `${user} linked ${count === 1 ? 'a device' : countOf(count, 'device')}`,
        text: `What you write to ${user} goes there too. Their first device confirmed it, so the safety number stays the same. Ask them if you are not sure.`,
      };
    case 'contact-device-removed':
      return {
        title: `${user} removed ${count === 1 ? 'a device' : countOf(count, 'device')}`,
        text: 'New messages no longer go there. It may still have the old ones.',
      };
    case 'contact-list-wrong':
      return {
        title: `The devices of ${user} could not be checked`,
        text: 'The server offered an old or wrong list, or kept a newer one back. The last list that was right still counts.',
      };
    case 'call-refused':
      return {
        title: `A call with ${user} was ended for your safety`,
        text: 'Whoever was at the other end did not have the keys of this contact. Nothing was heard or seen. Ask them in another way what happened.',
      };
    case 'history-sent':
      return {
        title: 'Your chats were sent to your new device',
        text: 'They went through the server encrypted. The new device deletes them there after it has them.',
      };
    case 'history-received':
      return {
        title: 'Your earlier chats arrived',
        text: `${countOf(count, 'message')} came from your first device. Photos and other files are not included.`,
      };
    case 'history-failed':
      return {
        title: 'Your earlier chats could not be copied',
        text: 'New messages are not affected. To try again, remove the new device and link it again.',
      };
    case 'recovery-made':
      return {
        title: 'You made a recovery file',
        text: 'With the file and its code, you can move this account to a new device. An older file no longer works.',
      };
    case 'account-recovered':
      return {
        title: 'You recovered this account',
        text: 'It has new keys. Your contacts have to accept them and compare the safety number again.',
      };
    case 'other-login':
      return {
        title: 'There is another login to your account',
        text: 'It can be your own from before a crash. If not, someone has your keys. Check the logins.',
      };
    case 'own-keys-replaced':
      return {
        title: 'The server has other keys for your account',
        text: 'Whoever starts a chat with you may reach someone else. Warn your contacts outside this app, and do not use this account for anything private.',
      };
    case 'device-linked':
      return {
        title: 'You linked a device',
        text: 'It answered with its own key, so it is ready. If this was not you, remove it under Security.',
      };
    case 'link-refused':
      return {
        title: 'A device was not linked',
        text: 'The number did not fit. Check for a typing mistake. If there is none, someone else may have seen the code. That device got nothing.',
      };
    case 'device-added':
      return {
        title: `${countOf(count, 'device')} joined your account`,
        text: 'Your first device approved this. If it was not you, remove it there, and check who can use that device.',
      };
    case 'device-removed':
      return {
        title: count === 1 ? 'A device was removed' : `${String(count)} devices were removed`,
        text: 'It can no longer log in. What is stored on it stays there.',
      };
    case 'device-list-wrong':
      return {
        title: 'The server has a wrong list of your devices',
        text: 'It is old, changed, or not signed by your first device, so it was ignored. Do not link devices on this server until you know why.',
      };
    case 'wrong-passphrase':
      return {
        title:
          count === 1
            ? 'A wrong passphrase was entered'
            : `A wrong passphrase was entered ${String(count)} times`,
        text: 'This was before you unlocked the app. If it was not you, someone else tried.',
      };
    case 'vault-on':
      return { title: 'You set a passphrase', text: 'What this browser stores is now encrypted.' };
    case 'vault-off':
      return {
        title: 'You removed the passphrase',
        text: 'Anybody who can use this browser can read your messages.',
      };
    case 'passphrase-changed':
      return { title: 'You changed the passphrase', text: 'The old one no longer works.' };
    case 'backup-made':
      return { title: 'You made a backup', text: 'Only its recovery code opens it.' };
    case 'session-started':
      return {
        title: `A new encrypted session with ${user}`,
        text: 'Your browser made fresh keys for it. This is normal, and can happen more than once.',
      };
    case 'decryption-failed':
      return {
        title:
          user === ''
            ? 'A message from someone unknown could not be decrypted'
            : `A message from ${user} could not be decrypted`,
        text: 'It was damaged, changed or made up on the way, or its key is gone. None of it is shown.',
      };
    case 'prekey-renewed':
      return {
        title: 'Your key for new chats was replaced',
        text: 'This happens every week. The old one is deleted after 30 days.',
      };
    case 'login-ended':
      return { title: 'You ended another login', text: 'The server confirmed it.' };
    case 'login-refused':
      return {
        title: 'The server does not know your account',
        text: 'It may have lost its data. You can still read what is stored here, but nothing is sent.',
      };
    case 'backup-restored':
      return { title: 'You restored a backup', text: `It added ${countOf(count, 'message')}.` };
  }
}

/** For quotes and pinned messages. */
export const excerpt = ({
  text,
  isDeleted,
  file,
}: {
  text: string;
  isDeleted?: boolean;
  file?: { kind: FileKind };
}) => {
  if (isDeleted) return 'Message deleted';
  if (!file) return text;
  return text === '' ? KIND_NAMES[file.kind] : `${KIND_NAMES[file.kind]}: ${text}`;
};

export const KIND_NAMES: Record<FileKind, string> = {
  image: 'Photo',
  video: 'Video',
  audio: 'Audio',
  voice: 'Voice message',
  document: 'File',
};

export const UNITS = [
  ['week', 7 * 24 * 60 * 60],
  ['day', 24 * 60 * 60],
  ['hour', 60 * 60],
  ['minute', 60],
  ['second', 1],
] as const;

/** For example "1 day" or "90 minutes". Always exact. */
export function describeTime(seconds: number): string {
  const [name, length] = UNITS.find(([, size]) => seconds % size === 0) ?? ['second', 1];
  return countOf(seconds / length, name);
}

export function describeSize(bytes: number): string {
  if (bytes < 1000) return `${String(bytes)} bytes`;
  const isLarge = bytes >= 999_500;
  const value = bytes / (isLarge ? 1_000_000 : 1000);
  return `${value.toFixed(isLarge && value < 10 ? 1 : 0)} ${isLarge ? 'MB' : 'KB'}`;
}

export const countOf = (count: number, one: string) =>
  `${String(count)} ${count === 1 ? one : `${one}s`}`;

/** Why a device was not linked, for both sides. */
/** For what only the first device can sign. */
export const GROUPS_ELSEWHERE =
  'Groups are managed on your first device. Here you can read and write in them.';

export const LINK_PROBLEMS: Record<LinkProblem, string> = {
  wrong_code: 'That is not a linking code. It has 32 letters and digits.',
  ended:
    'The code no longer works. It ends after five minutes, when someone cancels, and when the server restarts. Show a new one on your first device.',
  already_used:
    'Another device has used this code already. If it was not yours, choose “It is different” on your first device, or cancel there.',
  not_genuine:
    'Something in the answer of the other device is not genuine, so nothing was accepted. Try again with a new code. If it happens again, do not use this server for linking.',
  numbers_differ:
    'The numbers were not the same. The other device got nothing. If it was no typing mistake, someone else may have seen the code.',
  too_many_devices: 'This server allows no more devices for one account. Remove one first.',
  server_full: 'The server has no room for this now. Try again later.',
  already_here: 'This account is in this browser already, so there is nothing to link.',
  removed: 'Your first device removed this one before it was ready.',
  not_confirmed:
    'The new device is on your list, but it never confirmed that it is ready. Remove it from the list, unless it says that it is linked.',
  failed:
    'Something unexpected went wrong. Look at your list of devices and remove any that you do not know. Then try again.',
};

/** How a search was understood. Usernames, because anyone can choose any other name. */
export function describeRules({ kinds, from, since, until, words }: SearchRules, us: string) {
  return [
    kinds?.map((kind) => KIND_NAMES[kind]).join(' or '),
    from && `from ${from.map((name) => (name === us ? 'you' : name)).join(' or ')}`,
    since !== undefined && until !== undefined && formatDates(since, until),
    words.length > 0 && `with “${words.join('” and “')}”`,
  ]
    .filter(Boolean)
    .join(' · ');
}
