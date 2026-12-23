import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import type { ChatMessage, ConversationSummary } from '../client/key-store.ts';

function useRevision(client: ChatClient): number {
  return useSyncExternalStore(client.subscribe, () => client.revision);
}

export function useStatus(client: ChatClient) {
  return useSyncExternalStore(client.subscribe, () => client.status);
}

/** All conversations, or undefined while they are loading. */
export function useConversations(client: ChatClient): ConversationSummary[] | undefined {
  const revision = useRevision(client);
  const [conversations, setConversations] = useState<ConversationSummary[]>();
  useEffect(() => {
    let isCurrent = true;
    void client.conversations().then((loaded) => {
      if (isCurrent) setConversations(loaded);
    });
    return () => {
      isCurrent = false;
    };
  }, [client, revision]);
  return conversations;
}

/** The newest messages with one user, or undefined while they are loading. */
export function useMessages(
  client: ChatClient,
  peer: string,
  limit: number,
): ChatMessage[] | undefined {
  const revision = useRevision(client);
  const [messages, setMessages] = useState<ChatMessage[]>();
  useEffect(() => {
    let isCurrent = true;
    void client.messages(peer, limit).then((loaded) => {
      if (isCurrent) setMessages(loaded);
    });
    return () => {
      isCurrent = false;
    };
  }, [client, peer, limit, revision]);
  return messages;
}

/** What is known about a user's keys, or undefined while loading or before the first message. */
export function useContact(client: ChatClient, peer: string): ContactInfo | undefined {
  const revision = useRevision(client);
  const [contact, setContact] = useState<ContactInfo>();
  useEffect(() => {
    let isCurrent = true;
    void client.contact(peer).then((loaded) => {
      if (isCurrent) setContact(loaded);
    });
    return () => {
      isCurrent = false;
    };
  }, [client, peer, revision]);
  return contact;
}

const subscribeToHash = (listener: () => void) => {
  addEventListener('hashchange', listener);
  return () => {
    removeEventListener('hashchange', listener);
  };
};

/** The open conversation, kept in the address so that reload and the back button work. */
export function useOpenPeer(): string | null {
  const hash = useSyncExternalStore(subscribeToHash, () => location.hash);
  return /^#\/([a-z0-9_]{3,32})$/.exec(hash)?.[1] ?? null;
}

export const peerLink = (peer: string) => `#/${peer}`;
