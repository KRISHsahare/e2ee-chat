import { createContext, useEffect, useState, useSyncExternalStore } from 'react';
import { type Call, Calls } from '../calls/calls.ts';
import { Link } from '../calls/link.ts';
import { canCall, openDevice } from '../calls/media.ts';
import type { ChatClient } from '../client/chat-client.ts';
import { useStatus } from './hooks.ts';

/** Null while calls are off on this server, or this browser cannot make them. */
export const CallsContext = createContext<Calls | null>(null);

/** Listens for calls as soon as the server says that it has them. */
export function useCalls(client: ChatClient): Calls | null {
  const isOnline = useStatus(client) === 'online';
  const [isOn, setIsOn] = useState(false);
  useEffect(() => {
    if (!isOnline || isOn) return;
    // Without an answer it is asked again with the next connection.
    client.areCallsOn().then(setIsOn, () => undefined);
  }, [client, isOnline, isOn]);

  const [calls, setCalls] = useState<Calls | null>(null);
  useEffect(() => {
    if (!isOn) return;
    const next = new Calls(client, {
      canCall: canCall(),
      openLink: Link.open.bind(Link),
      openDevice,
    });
    // The page goes away, so the microphone has to stop first.
    const leave = () => {
      next.hangUp();
    };
    addEventListener('pagehide', leave);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- It listens, so it starts and ends here.
    setCalls(next);
    return () => {
      removeEventListener('pagehide', leave);
      next.close();
      setCalls(null);
    };
  }, [client, isOn]);
  return calls;
}

const never = () => () => undefined;
const nothing = () => undefined;

export const useCall = (calls: Calls | null): Call | undefined =>
  useSyncExternalStore(calls?.subscribe ?? never, calls?.state ?? nothing);
