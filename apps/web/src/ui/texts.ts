import type {
  ChatEvent,
  ChatMessage,
  ConversationSummary,
  Notice,
  SecurityEvent,
} from '../client/key-store.ts';

/** What happened in a chat, as a sentence. */
export function describeEvent({ kind, by, ...rest }: ChatEvent, us: string): string {
  const who = by === us ? 'You' : by;
  const user = 'user' in rest ? rest.user : undefined;
  const whom = user === us ? 'you' : (user ?? '');
  switch (kind) {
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
      return `${who} took the administrator role from ${whom}`;
  }
}

/** The name of a chat. Usernames are unique, but anyone can choose any group name. */
export const chatName = ({ peer, group }: ConversationSummary) => group?.name ?? peer;

/** One line about the newest message, for the list of chats. */
export function preview({ lastMessage, person }: ConversationSummary, us: string): string {
  const { status, text, problem, event, isDeleted, from } = lastMessage;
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
export function describeNotice(notice: Notice, showsText: boolean) {
  const { kind, from, groupName, text, event } = notice;
  const title = groupName ?? from;
  switch (kind) {
    case 'message': {
      if (showsText) return { title, text: groupName === undefined ? text : `${from}: ${text}` };
      return { title, text: groupName === undefined ? 'Sent you a message' : `${from} wrote` };
    }
    case 'request':
      return { title, text: 'Wants to contact you' };
    case 'accepted':
      return { title, text: 'Accepted your request' };
    case 'group':
      return { title, text: `${from} ${text}` };
    case 'security':
      return event ? describeSecurityEvent(event) : { title: 'Security', text };
  }
}

/** What happened, what it can mean, and what to do about it. */
export function describeSecurityEvent({ kind, user = '', count = 1 }: SecurityEvent): {
  title: string;
  text: string;
} {
  switch (kind) {
    case 'keys-changed':
      return {
        title: `The keys for ${user} changed`,
        text: 'They may have a new account, or someone pretends to be them. Nothing is sent until you accept the new keys.',
      };
    case 'keys-accepted':
      return { title: `You accepted new keys for ${user}`, text: 'Compare the new safety number.' };
    case 'verified':
      return { title: `You compared keys with ${user}`, text: 'Both numbers were the same.' };
    case 'unverified':
      return {
        title: `${user} is no longer marked as compared`,
        text: 'You took the mark away yourself.',
      };
    case 'verification-failed':
      return {
        title: `The safety number of ${user} is different`,
        text: 'Check for a typing mistake. If there is none, someone may be reading along, so do not send anything private.',
      };
    case 'old-prekey':
      return {
        title: `The server offered an old key for ${user}`,
        text: `Your message waits until there is a newer one. Often ${user} was just away for long, but the server could also be repeating a stolen key.`,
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
    case 'wrong-passphrase':
      return {
        title:
          count === 1 ? 'A wrong passphrase was entered' : `${String(count)} wrong passphrases`,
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
    case 'backup-restored':
      return { title: 'You restored a backup', text: `${countOf(count, 'message')} were added.` };
  }
}

/** For quotes and pinned messages. */
export const excerpt = ({
  text,
  isDeleted,
}: Pick<ChatMessage, 'text'> & { isDeleted?: boolean }) => (isDeleted ? 'Message deleted' : text);

export const countOf = (count: number, one: string) =>
  `${String(count)} ${count === 1 ? one : `${one}s`}`;
