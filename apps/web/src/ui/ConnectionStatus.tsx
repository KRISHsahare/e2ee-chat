import type { ConnectionStatus as Status } from '../client/chat-client.ts';

export const STATUS_TEXT: Record<Status, string> = {
  online: 'Connected',
  connecting: 'Connecting',
  offline: 'Offline. Reconnecting soon',
  refused: 'The server does not know this account',
  outdated: 'This page is outdated',
};

export function ConnectionStatus({ status }: { status: Status }) {
  return (
    <p role="status" className={`connection is-${status}`}>
      {STATUS_TEXT[status]}
    </p>
  );
}
