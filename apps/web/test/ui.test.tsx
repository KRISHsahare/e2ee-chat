import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ChatMessage } from '../src/client/key-store.ts';
import { isUsername } from '../src/client/username.ts';
import { Message } from '../src/ui/Message.tsx';
import { withNotice } from '../src/ui/Notices.tsx';
import { SignUpScreen } from '../src/ui/SignUpScreen.tsx';
import { SECURITY_LINK, parseRoute } from '../src/ui/hooks.ts';
import { cleanUsername } from '../src/ui/usernames.ts';

const onSignUp = () => Promise.resolve();

it('warns that clearing browser data loses the account', () => {
  const html = renderToStaticMarkup(
    <SignUpScreen
      lostUsername={null}
      isLinkingOn={() => Promise.resolve(false)}
      onLink={() => undefined}
      onRecover={() => Promise.resolve()}
      onSignUp={onSignUp}
    />,
  );
  expect(html).toContain('you lose your account and all your messages');
});

it('explains when the keys of an account are gone', () => {
  const html = renderToStaticMarkup(
    <SignUpScreen
      lostUsername="alice"
      isLinkingOn={() => Promise.resolve(false)}
      onLink={() => undefined}
      onRecover={() => Promise.resolve()}
      onSignUp={onSignUp}
    />,
  );
  expect(html).toContain('The keys for alice are no longer in this browser');
});

it('accepts the same usernames as the server', () => {
  for (const name of ['bob', 'a_1', 'x'.repeat(32)]) expect(isUsername(name)).toBe(true);
  for (const name of ['ab', 'x'.repeat(33), 'Bob', 'bo b', 'bób']) {
    expect(isUsername(name)).toBe(false);
  }
  expect(cleanUsername(' Bob ')).toBe('bob');
});

it('shows message text as plain text', () => {
  const html = renderToStaticMarkup(
    <Message
      startsGroup
      message={{
        seq: 1,
        peer: 'bob',
        id: '00',
        status: 'received',
        text: '<img src=x onerror=alert(1)> https://example.com',
        sentAt: 0,
        problem: null,
      }}
    />,
  );
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; https://example.com');
  expect(html).not.toMatch(/<img|<a /);
});

const failed: ChatMessage = {
  seq: 1,
  peer: 'bob',
  id: null,
  status: 'failed',
  text: 'Hello',
  sentAt: 0,
  problem: 'unknown_user',
};

it('offers to send a failed message again, unless sending is blocked', () => {
  const withAction = renderToStaticMarkup(
    <Message startsGroup message={failed} onSendAgain={() => undefined} />,
  );
  expect(withAction).toContain('Send again');
  const blocked = renderToStaticMarkup(<Message startsGroup message={failed} />);
  expect(blocked).toContain('Not sent');
  expect(blocked).not.toContain('Send again');
});

it('says that a message was blocked, not that it could not be decrypted', () => {
  const message: ChatMessage = { ...failed, status: 'unreadable', problem: 'identity_changed' };
  const html = renderToStaticMarkup(<Message startsGroup message={message} />);
  expect(html).toContain('Blocked, the keys changed');
  expect(html).not.toContain('Could not decrypt');
});

it('reads the open screen from the address', () => {
  expect(parseRoute('')).toEqual({ name: 'home' });
  expect(parseRoute('#settings')).toEqual({ name: 'settings', view: 'account' });
  expect(parseRoute('#settings-privacy')).toEqual({ name: 'settings', view: 'privacy' });
  const overview = { name: 'security', view: 'overview' };
  expect(parseRoute('#security')).toEqual(overview);
  expect(parseRoute('#security-backup')).toEqual({ ...overview, section: 'backup' });
  expect(parseRoute('#security-passphrase')).toEqual({ ...overview, section: 'passphrase' });
  expect(parseRoute('#/settings')).toEqual({ name: 'chat', peer: 'settings', showsDetails: false });
  expect(parseRoute('#/bob/details')).toEqual({ name: 'chat', peer: 'bob', showsDetails: true });
  for (const hash of ['#/Bob', '#/bob/other', '#/../bob', '#/bo b']) {
    expect(parseRoute(hash)).toEqual({ name: 'home' });
  }
});

it('never loses a security warning among other notices', () => {
  const notice = (chat: string, title = chat) => ({ chat, title, text: '' });
  const titles = (...chats: string[]) =>
    chats
      .map((chat) => notice(chat))
      .reduce(withNotice, [])
      .map(({ title }) => title);
  expect(titles('ann', 'bob', 'ann')).toEqual(['ann', 'bob']);
  expect(titles('ann', 'bob', 'cat', 'dan')).toEqual(['bob', 'cat', 'dan']);
  expect(titles(SECURITY_LINK, 'ann', 'bob', 'cat')).toEqual([SECURITY_LINK, 'bob', 'cat']);
  expect(titles(SECURITY_LINK, 'ann', SECURITY_LINK)).toEqual(['2 security warnings', 'ann']);
  expect(titles(SECURITY_LINK, SECURITY_LINK, SECURITY_LINK)).toEqual(['3 security warnings']);
});
