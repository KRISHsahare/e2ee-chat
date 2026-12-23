import { PROTOCOL_VERSION } from '@e2ee-chat/crypto';
import { useEffect, useState } from 'react';
import { checkHealth } from './health.ts';

type ServerStatus = 'checking' | 'online' | 'offline';

export function App() {
  const [status, setStatus] = useState<ServerStatus>('checking');

  useEffect(() => {
    const controller = new AbortController();
    void checkHealth(controller.signal).then((healthy) => {
      if (!controller.signal.aborted) setStatus(healthy ? 'online' : 'offline');
    });
    return () => {
      controller.abort();
    };
  }, []);

  return (
    <main>
      <h1>E2EE Chat</h1>
      <p>Educational project. Not audited. Encryption is not implemented yet.</p>
      <p role="status">Server: {status}</p>
      <p>Protocol version: {PROTOCOL_VERSION}</p>
    </main>
  );
}
