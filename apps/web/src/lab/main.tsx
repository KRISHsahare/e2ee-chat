/**
 * The Security Lab. It uses the chat's real crypto code with sample users that exist only in this
 * page. It never opens an account, contacts the server or stores anything, and ESLint enforces it.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { KeyRatchet, nextStep } from './KeyRatchet.tsx';
import { ManInTheMiddle, runAttacks } from './ManInTheMiddle.tsx';
import { Replay } from './Replay.tsx';
import { ServerView, deliver } from './ServerView.tsx';
import { Tampering } from './Tampering.tsx';
import { LabPages } from './LabPages.tsx';
import './lab.css';
import { SampleChat, createSampleUser } from './sample-chat.ts';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

/** Makes the first keys and messages, so that every experiment has something to show at once. */
async function start() {
  const [alice, bob] = await Promise.all([createSampleUser('alice'), createSampleUser('bob')]);
  const newChat = () => SampleChat.start(alice, bob);

  const serverChat = await newChat();
  const tamperingChat = await newChat();
  const tamperingText = 'Dinner at seven';
  const replayChat = await newChat();
  const ratchetChat = await newChat();

  const firstDelivery = await deliver(serverChat, 'Meet me at the old bridge at six', 1);
  const tamperingMessage = (await tamperingChat.send('alice', tamperingText)).message;
  const replayMessage = (await replayChat.send('alice', 'Please pay Carol 20 euros')).message;
  const firstAttacks = await runAttacks(false);
  const firstStep = await nextStep(ratchetChat, 'alice');
  return (
    <StrictMode>
      <main className="lab">
        <header className="lab-header">
          <h1>Security Lab</h1>
          <p>
            Attack the encryption yourself. Alice and Bob are sample users who exist only in this
            page. The code that protects them is the same as in the chat, and nothing leaves your
            browser. These are simulations, not reports of real attacks.
          </p>
          <p>
            {/* Online there is only the lab. See vite.config.ts. */}
            {import.meta.env.MODE === 'lab' ? (
              <a href="https://github.com/KRISHsahare/e2ee-chat">AEGIS on GitHub</a>
            ) : (
              <a href="/">Open AEGIS</a>
            )}
          </p>
        </header>
        <LabPages>
          <ServerView chat={serverChat} first={firstDelivery} />
          <Tampering chat={tamperingChat} text={tamperingText} original={tamperingMessage} />
          <Replay chat={replayChat} message={replayMessage} />
          <ManInTheMiddle first={firstAttacks} />
          <KeyRatchet chat={ratchetChat} first={firstStep} />
        </LabPages>
        <footer className="hint">
          This is an educational project and has not been audited. The lab shows how it works. It
          does not prove that it is secure.
        </footer>
      </main>
    </StrictMode>
  );
}

const page = await start().catch((error: unknown) => {
  console.error(error);
  return (
    <main className="lab">
      <h1>Security Lab</h1>
      <p role="alert">
        The lab could not start, because this browser made no keys. It needs a secure connection
        (https or localhost). Reload the page to try again.
      </p>
    </main>
  );
});
createRoot(root).render(page);
