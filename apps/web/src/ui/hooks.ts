import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type {
  ChatClient,
  ContactInfo,
  KeyState,
  OwnLogin,
  VerificationState,
} from '../client/chat-client.ts';
import type { OwnDevices } from '../client/devices.ts';
import { type SearchRules, readRules } from '../client/search.ts';
import type {
  ChatMessage,
  ConversationSummary,
  GroupInfo,
  Person,
  SecurityEvent,
  ShownMessage,
  Settings as StoredSettings,
} from '../client/key-store.ts';

/**
 * Passes an error from a background task to the nearest ErrorBoundary, which only sees those thrown
 * while rendering. Without it, the page would keep saying that it is loading.
 */
const failRendering = (error: unknown) => (): never => {
  throw error as Error;
};

/**
 * Loads something from the client's storage, and again after every change. Undefined until then.
 * With a chat, only changes to that chat count, so other conversations load nothing.
 *
 * "load" must stay the same function between renders.
 */
function useLoaded<T>(
  client: ChatClient,
  load: (client: ChatClient) => Promise<T>,
  chat?: string,
): T | undefined {
  const revision = useSyncExternalStore(client.subscribe, () =>
    chat === undefined ? client.revision : client.revisionOf(chat),
  );
  const [value, setValue] = useState<{ loaded: T }>();
  useEffect(() => {
    let isCurrent = true;
    void load(client)
      .then((loaded) => {
        if (isCurrent) setValue({ loaded });
      })
      .catch((error: unknown) => {
        if (isCurrent) setValue(failRendering(error));
      });
    return () => {
      isCurrent = false;
    };
  }, [client, load, revision]);
  return value?.loaded;
}

export function useStatus(client: ChatClient) {
  return useSyncExternalStore(client.subscribe, () => client.status);
}

export function useIsRefused(client: ChatClient, chat: string): boolean {
  return useSyncExternalStore(client.subscribe, () => client.isRefused(chat));
}

export function useIsTyping(client: ChatClient, peer: string): boolean {
  return useSyncExternalStore(client.subscribe, () => client.isTyping(peer));
}

export function useIsOnline(client: ChatClient, peer: string): boolean {
  return useSyncExternalStore(client.subscribe, () => client.isOnline(peer));
}

const loadConversations = (client: ChatClient) => client.conversations();
const loadPeople = (client: ChatClient) => client.people();
const loadSettings = (client: ChatClient) => client.settings();
const loadSecurityEvents = (client: ChatClient) => client.securityEvents();
const loadKeyState = (client: ChatClient) => client.keyState();
const loadVerificationStates = (client: ChatClient) => client.verificationStates();

/** All conversations, or undefined while they are loading. */
export const useConversations = (client: ChatClient): ConversationSummary[] | undefined =>
  useLoaded(client, loadConversations);

export const usePeople = (client: ChatClient): Person[] | undefined =>
  useLoaded(client, loadPeople);

export const useSettings = (client: ChatClient): StoredSettings | undefined =>
  useLoaded(client, loadSettings);

/** Newest first. */
export const useSecurityEvents = (client: ChatClient): SecurityEvent[] | undefined =>
  useLoaded(client, loadSecurityEvents);

export const useKeyState = (client: ChatClient): KeyState | undefined =>
  useLoaded(client, loadKeyState);

export const useVerificationStates = (client: ChatClient): VerificationState[] | undefined =>
  useLoaded(client, loadVerificationStates);

/**
 * Where the account is logged in, according to the server. Undefined before the first answer, and
 * null if there was none.
 */
export function useLogins(client: ChatClient): {
  logins: OwnLogin[] | null | undefined;
  reload: () => void;
  /** When the server answered last, and whether it is being asked now. */
  readAt: number | undefined;
  isReading: boolean;
} {
  const status = useStatus(client);
  const revision = useSyncExternalStore(client.subscribe, () => client.devicesRevision);
  const [logins, setLogins] = useState<OwnLogin[] | null>();
  const [turn, setTurn] = useState(0);
  const [answered, setAnswered] = useState<{ turn: number; at?: number }>({ turn: -1 });
  useEffect(() => {
    if (status !== 'online') return;
    let isCurrent = true;
    client.logins().then(
      (loaded) => {
        if (!isCurrent) return;
        setLogins(loaded);
        setAnswered({ turn, at: Date.now() });
      },
      () => {
        if (!isCurrent) return;
        setLogins(null);
        setAnswered({ turn });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [client, status, revision, turn]);
  const reload = useCallback(() => {
    setTurn((last) => last + 1);
  }, []);
  return {
    logins,
    reload,
    readAt: answered.at,
    isReading: status === 'online' && answered.turn !== turn,
  };
}

/** The devices of this account. Undefined until the server has answered. */
export function useOwnDevices(client: ChatClient): OwnDevices | undefined {
  const status = useStatus(client);
  const revision = useSyncExternalStore(client.subscribe, () => client.devicesRevision);
  const [devices, setDevices] = useState<OwnDevices>();
  useEffect(() => {
    if (status !== 'online') return;
    let isCurrent = true;
    client.ownDevices().then(
      (loaded) => {
        if (isCurrent) setDevices(loaded);
      },
      (error: unknown) => {
        console.warn(error); // An older server does not know this.
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [client, status, revision]);
  return devices;
}

const NOTHING = () => () => undefined;

/** The current step of linking a device, on either side. */
export function useLinking<Step>(
  linking:
    | {
        subscribe: (listener: () => void) => () => void;
        step: () => Step;
        isOffline: () => boolean;
      }
    | undefined,
): { step: Step | undefined; isOffline: boolean } {
  const subscribe = linking?.subscribe ?? NOTHING;
  return {
    step: useSyncExternalStore(subscribe, () => linking?.step()),
    isOffline: useSyncExternalStore(subscribe, () => linking?.isOffline() ?? false),
  };
}

export const useHasPassphrase = (client: ChatClient): boolean =>
  useSyncExternalStore(client.subscribe, () => client.hasPassphrase);

/** The newest messages of a chat, or undefined while they are loading. */
export function useMessages(
  client: ChatClient,
  chat: string,
  limit: number,
): ShownMessage[] | undefined {
  const load = useCallback((from: ChatClient) => from.messages(chat, limit), [chat, limit]);
  return useLoaded(client, load, chat);
}

/** What is known about a user's keys, or undefined while loading or before the first message. */
export function useContact(client: ChatClient, peer: string): ContactInfo | undefined {
  const load = useCallback((from: ChatClient) => from.contact(peer), [peer]);
  return useLoaded(client, load, peer);
}

export function usePerson(client: ChatClient, chat: string): Person | undefined {
  const load = useCallback((from: ChatClient) => from.person(chat), [chat]);
  return useLoaded(client, load, chat);
}

export function useGroup(client: ChatClient, chat: string): GroupInfo | undefined {
  const load = useCallback((from: ChatClient) => from.group(chat), [chat]);
  return useLoaded(client, load, chat);
}

/** How long messages stay, in seconds. Null if they are not deleted, undefined while loading. */
export function useTimer(client: ChatClient, chat: string): number | null | undefined {
  const load = useCallback((from: ChatClient) => from.timer(chat), [chat]);
  return useLoaded(client, load, chat);
}

export function usePinned(client: ChatClient, chat: string): ChatMessage[] {
  const load = useCallback((from: ChatClient) => from.pinned(chat), [chat]);
  return useLoaded(client, load, chat) ?? [];
}

/** Messages that fit, and how the search was understood. Undefined until the first one is done. */
export function useSearch(
  client: ChatClient,
  query: string,
  people: Pick<Person, 'username' | 'name'>[],
): { messages: ChatMessage[]; rules: SearchRules | undefined } | undefined {
  const [found, setFound] = useState<{ messages: ChatMessage[]; rules: SearchRules | undefined }>();
  useEffect(() => {
    let isCurrent = true;
    // Not for every letter, because it reads all messages.
    const timer = setTimeout(() => {
      const rules = readRules(query, people, client.username, new Date());
      void client
        .search(query, rules)
        .then((messages) => {
          if (isCurrent) setFound({ messages, rules });
        })
        .catch((error: unknown) => {
          if (isCurrent) setFound(failRendering(error));
        });
    }, 150);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [client, query, people]);
  return found;
}

const subscribeToHash = (listener: () => void) => {
  addEventListener('hashchange', listener);
  return () => {
    removeEventListener('hashchange', listener);
  };
};

export type SecurityView = 'overview' | 'events' | 'report';

/** The parts of the overview that have an address of their own. */
export type SecuritySection = 'passphrase' | 'backup';

export type SettingsView = 'account' | 'preferences' | 'privacy';

export type Route =
  | { name: 'home' }
  | { name: 'settings'; view: SettingsView }
  | { name: 'security'; view: SecurityView; section?: SecuritySection }
  | { name: 'contacts' }
  | { name: 'new-group'; /** A group to take the name and the people from. */ from?: string }
  | {
      name: 'chat';
      /** A username, or the key of a group. */
      peer: string;
      showsDetails: boolean;
      /** The message to show first. */
      seq?: number;
    };

/** Without a slash, because "#/settings" is the conversation with a user called settings. */
export const SETTINGS_LINK = '#settings';
export const PREFERENCES_LINK = '#settings-preferences';
export const PRIVACY_LINK = '#settings-privacy';
export const SECURITY_LINK = '#security';
export const PASSPHRASE_LINK = '#security-passphrase';
export const BACKUP_LINK = '#security-backup';
export const SECURITY_EVENTS_LINK = '#security-events';
export const SECURITY_REPORT_LINK = '#security-report';
export const CONTACTS_LINK = '#contacts';
export const NEW_GROUP_LINK = '#new-group';
export const largerGroupLink = (chat: string) => `${NEW_GROUP_LINK}/${chat}`;
export const HOME_LINK = '#/';
export const peerLink = (peer: string) => `#/${peer}`;
export const detailsLink = (peer: string) => `#/${peer}/details`;
export const messageLink = (peer: string, seq: number) => `#/${peer}/${String(seq)}`;

const CHAT_ROUTE = /^#\/([a-z0-9_]{3,32}|group:[0-9a-f]{32})(?:\/(details|\d{1,15}))?$/;

export function parseRoute(hash: string): Route {
  if (hash === SETTINGS_LINK) return { name: 'settings', view: 'account' };
  if (hash === PREFERENCES_LINK) return { name: 'settings', view: 'preferences' };
  if (hash === PRIVACY_LINK) return { name: 'settings', view: 'privacy' };
  if (hash === SECURITY_LINK) return { name: 'security', view: 'overview' };
  if (hash === PASSPHRASE_LINK)
    return { name: 'security', view: 'overview', section: 'passphrase' };
  if (hash === BACKUP_LINK) return { name: 'security', view: 'overview', section: 'backup' };
  if (hash === SECURITY_EVENTS_LINK) return { name: 'security', view: 'events' };
  if (hash === SECURITY_REPORT_LINK) return { name: 'security', view: 'report' };
  if (hash === CONTACTS_LINK) return { name: 'contacts' };
  if (hash === NEW_GROUP_LINK) return { name: 'new-group' };
  const from = /^#new-group\/(group:[0-9a-f]{32})$/.exec(hash)?.[1];
  if (from !== undefined) return { name: 'new-group', from };
  const [, peer, part] = CHAT_ROUTE.exec(hash) ?? [];
  if (peer === undefined) return { name: 'home' };
  const showsDetails = part === 'details';
  const seq = part === undefined || showsDetails ? {} : { seq: Number(part) };
  return { name: 'chat', peer, showsDetails, ...seq };
}

/** The open screen, kept in the address so that reload and the back button work. */
export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribeToHash, () => location.hash));
}

/** Goes to a part of the open page, also with the keyboard. */
export function showSection(name: string): void {
  const title = document.getElementById(`${name}-title`);
  title?.scrollIntoView({ block: 'start' });
  title?.focus({ preventScroll: true });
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

/**
 * Keeps the place in a conversation while the details cover it, because a hidden scroll area
 * forgets it. Counted from the oldest message, so that new ones do not move it.
 */
export function useKeptPlace(scroller: RefObject<HTMLElement | null>, isShown: boolean): void {
  const place = useRef<number>(undefined);
  useLayoutEffect(() => {
    const area = scroller.current;
    if (!area) return;
    if (!isShown) {
      // Wide screens show both, and there it can still be scrolled.
      if (area.checkVisibility()) place.current = undefined;
      return;
    }
    if (place.current !== undefined) area.scrollTo({ top: place.current - area.scrollHeight });
    return () => {
      // React runs this before it hides the area. At the newest message it stays there by itself.
      place.current = area.scrollTop === 0 ? undefined : area.scrollHeight + area.scrollTop;
    };
  }, [scroller, isShown]);
}
