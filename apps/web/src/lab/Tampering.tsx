import { type Bytes, DecryptionError } from '@e2ee-chat/crypto';
import { useState } from 'react';
import { Demo } from './Demo.tsx';
import { Outcome } from './Outcome.tsx';
import type { SampleChat } from './sample-chat.ts';
import { ciphertextStart, paddingOf } from './stored-record.ts';

interface TamperingProps {
  chat: SampleChat;
  text: string;
  original: Bytes;
}

export function Tampering({ chat, text, original }: TamperingProps) {
  const [message, setMessage] = useState(original);
  const [opened, setOpened] = useState<string | null>(text);
  const start = ciphertextStart(original, text);
  const padding = paddingOf(text);
  const sealStart = original.length - 16;

  const flip = async (index: number) => {
    const changed = message.map((byte, at) => (at === index ? byte ^ 1 : byte));
    setMessage(changed);
    try {
      const result = await chat.read(changed);
      setOpened(result);
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      setOpened(null);
    }
  };

  return (
    <Demo
      title="Tampering"
      explanation={
        <>
          <p>
            These are the encrypted bytes on their way to Bob. Press one to flip a single bit in it,
            as a dishonest server could. Press it again to flip it back.
          </p>
          <p>
            The last 16 bytes are a seal over the whole message, header included. One wrong bit
            anywhere breaks it. {padding} bytes of padding before it are protected in the same way,
            and left out here.
          </p>
        </>
      }
    >
      <div className="byte-grid" role="group" aria-label="Encrypted bytes">
        {Array.from(message.slice(start), (byte, offset) => {
          const index = start + offset;
          if (index >= sealStart - padding && index < sealStart) return null;
          const hex = byte.toString(16).padStart(2, '0');
          return (
            <button
              key={index}
              type="button"
              aria-pressed={byte !== original[index]}
              aria-label={`Byte ${String(offset + 1)}: ${hex}`}
              onClick={() => void flip(index)}
            >
              {hex}
            </button>
          );
        })}
      </div>
      {opened === null ? (
        <Outcome attack="blocked" title="Decryption failed">
          Bob’s app refuses the message and shows none of it.
        </Outcome>
      ) : (
        <Outcome title="Bob can read it">{opened}</Outcome>
      )}
    </Demo>
  );
}
