import { type RefObject, useEffect, useState, useSyncExternalStore } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import type { ChatMessage, ConversationSummary } from '../client/key-store.ts';

/**
 * Passes an error from a background task to the nearest ErrorBoundary, which only sees those thrown
 * while rendering. Without it, the page would keep saying that it is loading.
 */
const failRendering = (error: unknown) => (): never => {
  throw error as Error;
};

/** Goes up when something about one user changed, so other conversations load nothing. */
function useRevisionOf(client: ChatClient, peer: string): number {
  return useSyncExternalStore(client.subscribe, () => client.revisionOf(peer));
}

export function useStatus(client: ChatClient) {
  return useSyncExternalStore(client.subscribe, () => client.status);
}

/** All conversations, or undefined while they are loading. */
export function useConversations(client: ChatClient): ConversationSummary[] | undefined {
  const revision = useSyncExternalStore(client.subscribe, () => client.revision);
  const [conversations, setConversations] = useState<ConversationSummary[]>();
  useEffect(() => {
    let isCurrent = true;
    void client
      .conversations()
      .then((loaded) => {
        if (isCurrent) setConversations(loaded);
      })
      .catch((error: unknown) => {
        if (isCurrent) setConversations(failRendering(error));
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
  const revision = useRevisionOf(client, peer);
  const [messages, setMessages] = useState<ChatMessage[]>();
  useEffect(() => {
    let isCurrent = true;
    void client
      .messages(peer, limit)
      .then((loaded) => {
        if (isCurrent) setMessages(loaded);
      })
      .catch((error: unknown) => {
        if (isCurrent) setMessages(failRendering(error));
      });
    return () => {
      isCurrent = false;
    };
  }, [client, peer, limit, revision]);
  return messages;
}

/** What is known about a user's keys, or undefined while loading or before the first message. */
export function useContact(client: ChatClient, peer: string): ContactInfo | undefined {
  const revision = useRevisionOf(client, peer);
  const [contact, setContact] = useState<ContactInfo>();
  useEffect(() => {
    let isCurrent = true;
    void client
      .contact(peer)
      .then((loaded) => {
        if (isCurrent) setContact(loaded);
      })
      .catch((error: unknown) => {
        if (isCurrent) setContact(failRendering(error));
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

export type Route =
  { name: 'home' } | { name: 'settings' } | { name: 'chat'; peer: string; showsDetails: boolean };

/** Without a slash, because "#/settings" is the conversation with a user called settings. */
export const SETTINGS_LINK = '#settings';
export const HOME_LINK = '#/';
export const peerLink = (peer: string) => `#/${peer}`;
export const detailsLink = (peer: string) => `#/${peer}/details`;

export function parseRoute(hash: string): Route {
  if (hash === SETTINGS_LINK) return { name: 'settings' };
  const [, peer, details] = /^#\/([a-z0-9_]{3,32})(\/details)?$/.exec(hash) ?? [];
  if (peer === undefined) return { name: 'home' };
  return { name: 'chat', peer, showsDetails: details !== undefined };
}

/** The open screen, kept in the address so that reload and the back button work. */
export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribeToHash, () => location.hash));
}

/** Whether what had the keyboard focus was removed or hidden. */
export function isFocusLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || !active.checkVisibility();
}

/**
 * Moves the keyboard and screen readers to a new screen, if what had the focus is gone. That
 * happens where one screen replaces another, as on phones.
 */
export function useFocusIfLost(target: RefObject<HTMLElement | null>, isShown = true): void {
  useEffect(() => {
    if (isShown && isFocusLost()) target.current?.focus();
  }, [target, isShown]);
}
