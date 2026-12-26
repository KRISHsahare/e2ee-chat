import { useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { ShownMessage } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { PickList } from './PickList.tsx';
import { contactChoices } from './choices.ts';
import { useConversations, usePeople } from './hooks.ts';
import { countOf } from './texts.ts';

interface ForwardFormProps {
  client: ChatClient;
  message: ShownMessage;
  onDone: () => void;
}

/** Only the text and the file are passed on. Who wrote it, and where, stays here. */
export function ForwardForm({ client, message, onDone }: ForwardFormProps) {
  const people = usePeople(client);
  const conversations = useConversations(client);
  const attempt = useAttempt();
  const [picked, setPicked] = useState<string[]>([]);
  const choices = [
    ...contactChoices(people),
    ...(conversations ?? []).flatMap(({ group }) =>
      group?.status === 'joined'
        ? [{ key: group.chat, name: group.name, hint: countOf(group.members.length, 'member') }]
        : [],
    ),
  ];

  const forward = async () => {
    const { seq, text, file } = message;
    for (const chat of picked) {
      if (file) await client.forwardFile(seq, chat, text);
      else await client.send(chat, text, { isForwarded: true });
    }
  };

  return (
    <>
      <h2 id="actions-title">Forward</h2>
      <p>They see that you forwarded it, but not who wrote it.</p>
      <PickList
        legend="To"
        choices={choices}
        picked={picked}
        empty="You can forward to contacts and groups. You have none yet."
        onPick={setPicked}
      />
      <div className="dialog-actions">
        <button type="button" className="button is-quiet" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          disabled={picked.length === 0}
          onClick={() => {
            onDone();
            const [only] = choices.filter(({ key }) => picked.includes(key));
            const to = picked.length === 1 && only ? only.name : countOf(picked.length, 'chat');
            attempt(forward(), `Forwarded to ${to}`);
          }}
        >
          Forward
        </button>
      </div>
    </>
  );
}
