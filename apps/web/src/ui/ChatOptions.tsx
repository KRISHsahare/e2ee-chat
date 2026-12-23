import type { ChatClient } from '../client/chat-client.ts';
import { useAttempt } from './attempt.ts';
import { Icon } from './Icon.tsx';
import { formatMoment } from './format.ts';
import { useConversations } from './hooks.ts';

const EIGHT_HOURS = 8 * 60 * 60_000;
const FOREVER = Number.MAX_SAFE_INTEGER;

/** Muting and archiving. Both only concern this browser. */
export function ChatOptions({ client, chat }: { client: ChatClient; chat: string }) {
  const attempt = useAttempt();
  const conversation = useConversations(client)?.find(({ peer }) => peer === chat);
  if (!conversation) return null;
  const { mutedUntil = 0, isArchived = false } = conversation;
  const isMuted = isStillMuted(mutedUntil);
  const mute = (until: number) => () => {
    attempt(client.mute(chat, until));
  };

  return (
    <section>
      <h3>Notifications and list</h3>
      {isMuted ? (
        <>
          <p className="hint">
            {mutedUntil === FOREVER
              ? 'Notifications for this chat are off.'
              : `Notifications for this chat are off until ${formatMoment(mutedUntil)}.`}
          </p>
          <button type="button" className="button is-quiet" onClick={mute(0)}>
            Unmute
          </button>
        </>
      ) : (
        <div className="button-row">
          <button
            type="button"
            className="button is-quiet"
            onClick={() => {
              attempt(client.mute(chat, Date.now() + EIGHT_HOURS));
            }}
          >
            <Icon name="bellOff" />
            Mute for 8 hours
          </button>
          <button type="button" className="button is-quiet" onClick={mute(FOREVER)}>
            Mute always
          </button>
        </div>
      )}
      <button
        type="button"
        className="button is-quiet"
        onClick={() => {
          attempt(client.setArchived(chat, !isArchived));
        }}
      >
        <Icon name="archive" />
        {isArchived ? 'Move back to the list' : 'Archive chat'}
      </button>
      <p className="hint">
        {isArchived
          ? 'This chat is under “Archived”.'
          : 'An archived chat comes back when something new arrives, unless it is muted.'}
      </p>
    </section>
  );
}

export const isStillMuted = (mutedUntil = 0) => mutedUntil > Date.now();
