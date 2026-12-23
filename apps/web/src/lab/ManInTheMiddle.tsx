import { useState } from 'react';
import { Demo } from './Demo.tsx';
import { Outcome } from './Outcome.tsx';
import {
  type AttackResult,
  type CheckedAttackResult,
  SECRET,
  attackPlainDiffieHellman,
  attackThisApp,
} from './man-in-the-middle.ts';

export interface AttackResults {
  swapsKeys: boolean;
  plain: AttackResult;
  checked: CheckedAttackResult;
}

export async function runAttacks(swapsKeys: boolean): Promise<AttackResults> {
  const [plain, checked] = await Promise.all([
    attackPlainDiffieHellman(swapsKeys),
    attackThisApp(swapsKeys),
  ]);
  return { swapsKeys, plain, checked };
}

export function ManInTheMiddle({ first }: { first: AttackResults }) {
  const [{ swapsKeys, plain, checked }, setResults] = useState(first);
  const isSame = checked.aliceNumber === checked.bobNumber;

  const option = (value: boolean, label: string) => (
    <label>
      <input
        type="radio"
        name="server"
        checked={swapsKeys === value}
        onChange={() => {
          // The choice shows at once, and only the result of the last one counts.
          setResults((current) => ({ ...current, swapsKeys: value }));
          void runAttacks(value).then((next) => {
            setResults((current) => (current.swapsKeys === value ? next : current));
          });
        }}
      />
      {label}
    </label>
  );

  return (
    <Demo
      title="Man in the middle"
      explanation={
        <>
          <p>
            Alice and Bob get each other’s public keys from the server. What if it hands out its own
            instead?
          </p>
          <p>
            Diffie-Hellman makes a secret with whoever owns the key. It cannot tell who that is.
          </p>
          <p>
            In this app, the attack also works <strong>until someone compares the numbers</strong>.
            They have to do that in person or on a call, because the server could change a number
            that is sent through the chat.
          </p>
        </>
      }
    >
      <fieldset className="choices">
        <legend>The server</legend>
        {option(false, 'passes on the real keys')}
        {option(true, 'swaps in its own keys')}
      </fieldset>

      <h3>Plain Diffie-Hellman</h3>
      <Route result={plain} testId="plain" />
      {plain.serverRead === null ? (
        <Outcome title="Private">
          The server only has public keys, so it cannot decrypt the message.
        </Outcome>
      ) : (
        <Outcome attack="succeeded" title="The attack worked, and nobody noticed">
          The server read the message and passed it on. Both sides look normal.
        </Outcome>
      )}

      <h3>This app, with safety numbers</h3>
      <Route result={checked} testId="checked" />
      <div className="numbers">
        <SafetyNumber owner="Alice" number={checked.aliceNumber} />
        <SafetyNumber owner="Bob" number={checked.bobNumber} />
      </div>
      {isSame ? (
        <Outcome title="The numbers are the same">
          Alice and Bob have each other’s real keys.
        </Outcome>
      ) : (
        <Outcome attack="blocked" title="The numbers differ, so the attack is exposed">
          Each number includes a key that belongs to the server.
        </Outcome>
      )}
    </Demo>
  );
}

function Route({ result, testId }: { result: AttackResult; testId: string }) {
  return (
    <dl className="route" data-testid={testId}>
      <div>
        <dt>Alice writes</dt>
        <dd>{SECRET}</dd>
      </div>
      <div className={result.serverRead === null ? undefined : 'is-exposed'}>
        <dt>The server reads</dt>
        <dd>{result.serverRead ?? 'Nothing'}</dd>
      </div>
      <div>
        <dt>Bob reads</dt>
        <dd>{result.bobRead}</dd>
      </div>
    </dl>
  );
}

function SafetyNumber({ owner, number }: { owner: string; number: string }) {
  return (
    <div>
      <h4>On {owner}’s screen</h4>
      <p className="digits" data-testid={`number-${owner}`}>
        {number.match(/\d{5}/g)?.map((group, index) => (
          <span key={index}>{group} </span>
        ))}
      </p>
    </div>
  );
}
