import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { isUsername } from '../src/client/username.ts';
import { Message } from '../src/ui/Message.tsx';
import { SignUpScreen } from '../src/ui/SignUpScreen.tsx';
import { cleanUsername } from '../src/ui/usernames.ts';

const onSignUp = () => Promise.resolve();

it('warns that clearing browser data loses the account', () => {
  const html = renderToStaticMarkup(<SignUpScreen lostUsername={null} onSignUp={onSignUp} />);
  expect(html).toContain('you lose your account and all your messages');
});

it('explains when the keys of an account are gone', () => {
  const html = renderToStaticMarkup(<SignUpScreen lostUsername="alice" onSignUp={onSignUp} />);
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
