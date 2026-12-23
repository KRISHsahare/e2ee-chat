import { useSyncExternalStore } from 'react';
import type { Session } from './session.ts';
import { ChatScreen } from './ui/ChatScreen.tsx';
import { forgetDrafts } from './ui/Composer.tsx';
import { SignUpScreen } from './ui/SignUpScreen.tsx';

export function App({ session }: { session: Session }) {
  const state = useSyncExternalStore(session.subscribe, session.state);

  switch (state.name) {
    case 'loading':
      return null;
    case 'signed-out':
      return (
        <SignUpScreen
          lostUsername={state.lostUsername}
          onSignUp={(username) => session.signUp(username)}
        />
      );
    case 'open-elsewhere':
      return (
        <main className="notice-screen">
          <h1>This chat is open in another tab</h1>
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
        </main>
      );
    case 'ready':
      return (
        <ChatScreen
          client={state.client}
          onDeleteAccount={() => {
            forgetDrafts();
            void session.deleteLocalAccount(state.client);
          }}
        />
      );
  }
}
