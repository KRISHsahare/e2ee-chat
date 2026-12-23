import { useEffect } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { Conversation } from './Conversation.tsx';
import { Sidebar } from './Sidebar.tsx';
import { useOpenPeer } from './hooks.ts';

interface ChatScreenProps {
  client: ChatClient;
  onDeleteAccount: () => void;
}

export function ChatScreen({ client, onDeleteAccount }: ChatScreenProps) {
  const openPeer = useOpenPeer();
  const peer = openPeer === client.username ? null : openPeer;

  // Timers sleep with the computer, so check the connection as soon as someone is back.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === 'visible') client.wake();
    };
    addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [client]);

  return (
    <div className={peer === null ? 'chat' : 'chat has-conversation'}>
      <Sidebar client={client} openPeer={peer} onDeleteAccount={onDeleteAccount} />
      {peer === null ? (
        <main className="empty">
          <p>Find someone by their username to start a conversation.</p>
        </main>
      ) : (
        <Conversation key={peer} client={client} peer={peer} />
      )}
    </div>
  );
}
