import { useSyncExternalStore } from 'react';
import type { ChatClient } from './client/chat-client.ts';
import type { Session } from './session.ts';
import { ChatScreen } from './ui/ChatScreen.tsx';
import { forgetDrafts } from './ui/Composer.tsx';
import { LockScreen } from './ui/LockScreen.tsx';
import { ErrorBoundary, Notice, ReloadNotice } from './ui/Notice.tsx';
import { SignUpScreen } from './ui/SignUpScreen.tsx';

export function App({ session }: { session: Session }) {
  const state = useSyncExternalStore(session.subscribe, session.state);
  const deleteAccount = (client: ChatClient) => () => {
    forgetDrafts();
    location.hash = '';
    void session.deleteLocalAccount(client);
  };

  switch (state.name) {
    case 'loading':
      return (
        <main className="notice-screen loading">
          <p>Opening your chats</p>
        </main>
      );
    case 'failed':
      return <ReloadNotice />;
    case 'signed-out':
      return (
        <SignUpScreen
          lostUsername={state.lostUsername}
          onSignUp={(username) => session.signUp(username)}
        />
      );
    case 'open-elsewhere':
      return (
        <Notice title="This chat is open in another tab">
          <p>
            Only one tab can use the account {state.username} at a time. If you continue here, the
            other tab will stop.
          </p>
          <button
            type="button"
            className="button"
            onClick={() => void session.takeOver(state.username)}
          >
            Use this tab
          </button>
        </Notice>
      );
    case 'locked':
      return (
        <LockScreen
          client={state.client}
          onUnlock={(passphrase) => session.unlock(state.client, passphrase)}
          onDeleteAccount={deleteAccount(state.client)}
        />
      );
    case 'ready':
      // Its own boundary, so that another tab can still take over after an error.
      return (
        <ErrorBoundary>
          <ChatScreen
            client={state.client}
            onDeleteAccount={deleteAccount(state.client)}
            onLock={() => {
              forgetDrafts();
              void session.lock(state.client);
            }}
          />
        </ErrorBoundary>
      );
  }
}
