import type { Content } from './content.ts';
import type { Settings } from './schema.ts';

/** What the server may wake a closed app for. It knows the last one itself. */
export type PushKind = 'message' | 'group' | 'contact' | 'call' | 'security';
export type PushLabel = Exclude<PushKind, 'security'>;

/**
 * What the server is told about something we send, if it has pushes. It cannot look inside, and
 * should not wake anybody for a receipt. This is all it learns, see docs/PUSH_NOTIFICATION_SECURITY.md.
 */
export function pushLabelOf(content: Content, to: string): PushLabel | undefined {
  switch (content.type) {
    case 'text':
    case 'file':
      return content.in ? 'group' : 'message';
    case 'contact':
      return 'contact';
    case 'call':
      return content.do === 'invite' ? 'call' : undefined;
    case 'group-log': {
      const actions = content.changes.map(
        ({ body }) => JSON.parse(body) as { by: string; action: { do: string; user?: string } },
      );
      const invited = actions.findLastIndex(
        ({ action }) => action.do === 'invite' && action.user === to,
      );
      const joined = actions.findLastIndex(({ by, action }) => action.do === 'join' && by === to);
      return invited > joined ? 'group' : undefined;
    }
    default:
      return undefined;
  }
}

export function pushKindsOf(settings: Settings): PushKind[] {
  const wanted: [PushKind, boolean][] = [
    ['message', settings.notifiesMessages],
    ['group', settings.notifiesGroups],
    ['contact', settings.notifiesRequests],
    ['call', settings.pushesCalls],
    ['security', settings.pushesSecurity],
  ];
  return wanted.flatMap(([kind, isWanted]) => (isWanted ? [kind] : []));
}
