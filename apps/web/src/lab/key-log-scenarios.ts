/**
 * Ten scenarios about a log of keys, which AEGIS does not have. The trees, proofs and signatures are
 * calculated in this page. If a result is not the one that the text describes, the scenario stops.
 */
import { toHex } from '../client/encoding.ts';
import {
  type Answer,
  type Check,
  type Head,
  KeyLog,
  Witness,
  checkAnswer,
  compareHeads,
  isSigned,
  newSigner,
  sampleKey,
} from './key-log.ts';
import { treeNodes } from './merkle.ts';
import {
  type LogPicture,
  type LogView,
  type Mark,
  type Step,
  type Walkthrough,
  item,
  must,
} from './walkthrough.ts';

const BOB = 1;
const short = (hash: string) => hash.slice(0, 8);
const shortKey = (key: Parameters<typeof toHex>[0]) => short(toHex(key));

const isRight = (checks: Check[]) => checks.every(({ state }) => state !== 'bad');
const failed = (checks: Check[]) =>
  checks.filter(({ state }) => state === 'bad').map(({ label }) => label);

interface Marks {
  /** Only the first entries, as in an older tree. */
  size?: number;
  /** The entry whose way to the root is shown, with this proof. */
  path?: number;
  proof?: Answer['inclusion'];
  /** The size of the tree that someone saw before. */
  seen?: number;
  /** Entries that the server changed or made up. */
  changed?: number;
}

async function picture(
  log: KeyLog,
  title: string,
  { size = log.entries.length, path, proof, seen, changed }: Marks = {},
): Promise<LogPicture> {
  const sent = new Set(proof?.map(toHex));
  const has = (from: number, to: number, number: number | undefined) =>
    number !== undefined && from <= number && number < to;
  return {
    title,
    entries: log.entries.slice(0, size).map(({ number, user, key }) => ({
      number,
      user,
      key: toHex(key),
      isChanged: number === changed,
    })),
    nodes: (await treeNodes(await log.leaves(size))).map(({ from, to, hash }) => {
      const hex = toHex(hash);
      const isPath =
        has(from, to, path) || (seen !== undefined && seen < size && to - from === size);
      const mark: Mark | undefined = has(from, to, changed)
        ? 'changed'
        : sent.has(hex)
          ? 'proof'
          : isPath
            ? 'path'
            : from === 0 && to === seen
              ? 'seen'
              : undefined;
      return { from, to, hash: hex, ...(mark && { mark }) };
    }),
  };
}

const headDetails = (name: string, { size, root, signature }: Head): LogView['details'] => [
  { label: `${name}: number of entries`, value: String(size) },
  { label: `${name}: root`, value: toHex(root) },
  { label: `${name}: signature (new in every run)`, value: toHex(signature) },
];

const checkDetails = (checks: Check[]): LogView['details'] =>
  checks.flatMap(({ label, folds = [] }) =>
    folds.map(({ left, right, result }, index) => ({
      label: `${label}, hash ${String(index + 1)} of ${String(folds.length)}`,
      value: `SHA-256(01 || ${toHex(left)} || ${toHex(right)}) = ${toHex(result)}`,
    })),
  );

/** A server, its log with four people, and what Alice knows after she looked at it once. */
async function world() {
  const signer = await newSigner();
  const log = await KeyLog.start(signer);
  const [real, fake] = [await sampleKey('bob'), await sampleKey('the server')];
  const grow = async (one: KeyLog) => {
    await one.publish('erin', await sampleKey('erin'));
    await one.publish('frank', await sampleKey('frank'));
  };
  return {
    log,
    real,
    fake,
    grow,
    operator: signer.publicKey,
    seen: await log.head(),
    check: (seen: Head | null, answer: Answer) =>
      checkAnswer(signer.publicKey, 'bob', seen, answer),
  };
}

const bobs = (key: Parameters<typeof toHex>[0]) => ({ name: 'Bob', key: toHex(key) });

async function honest(): Promise<Step[]> {
  const { log, real, grow, seen, check } = await world();
  const contact = bobs(real);
  const first = await log.answer(BOB, 0);
  const firstChecks = await check(null, first);
  const before = await picture(log, 'The log with 4 entries');
  const path = await picture(log, 'The log with 4 entries', { path: BOB, proof: first.inclusion });
  await grow(log);
  const later = await log.answer(BOB, seen.size);
  const laterChecks = await check(seen, later);
  must(isRight(firstChecks) && isRight(laterChecks));
  return [
    {
      title: 'Bob publishes his key',
      text: 'The server adds it at the end of a list. Every entry has a number, and nothing is ever changed or removed.',
      move: { from: 'right', to: 'middle', label: 'Bob’s key' },
      left: [item('Key for Bob', 'None yet')],
      middle: [item('New entry', `Number ${String(BOB)}: bob`, 'new')],
      right: [item('His key', shortKey(real))],
      log: { contact, pictures: [before], details: [] },
    },
    {
      title: 'The server signs the tree',
      text: 'Every entry is hashed, then two hashes together, until one is left: the root. One changed entry would change the root. The server signs the root and the number of entries.',
      move: { from: 'middle', to: 'left', label: 'Signed root' },
      left: [item('Root', shortKey(seen.root), 'new')],
      middle: [item('Signed', `${String(seen.size)} entries`)],
      right: [],
      log: { contact, pictures: [before], details: headDetails('Signed tree', seen) },
    },
    {
      title: 'Alice asks for Bob’s key',
      text: 'With the key come the hashes beside its way to the root. Alice’s app calculates the way itself and ends at the signed root.',
      move: { from: 'middle', to: 'left', label: 'Key and inclusion proof' },
      left: [item('Key for Bob', shortKey(real), 'good')],
      middle: [item('Sends', 'The key and 2 hashes')],
      right: [],
      log: {
        contact,
        pictures: [path],
        checks: { who: 'Alice', items: firstChecks },
        details: checkDetails(firstChecks),
      },
    },
    {
      title: 'The log grows',
      text: 'Two people joined. A consistency proof shows that the first 4 entries are still the same, so nobody rewrote the past.',
      move: { from: 'middle', to: 'left', label: 'New root and both proofs' },
      left: [
        item('Root', shortKey(later.head.root), 'new'),
        item('Key for Bob', shortKey(real), 'good'),
      ],
      middle: [item('Signed', `${String(later.head.size)} entries`)],
      right: [],
      log: {
        contact,
        pictures: [
          await picture(log, 'The log with 6 entries', {
            seen: seen.size,
            proof: later.consistency,
          }),
        ],
        checks: { who: 'Alice', items: laterChecks },
        details: [...headDetails('Signed tree', later.head), ...checkDetails(laterChecks)],
      },
      outcome: {
        title: 'Everything fits together',
        text: 'This shows that Alice’s view is consistent. It does not show that others see the same one.',
      },
    },
  ];
}

async function changedKey(): Promise<Step[]> {
  const { log, real, fake, seen, check } = await world();
  const before = await picture(log, 'The log with 4 entries');
  const { number } = await log.publish('bob', fake);
  const answer = await log.answer(number, seen.size);
  const checks = await check(seen, answer);
  must(isRight(checks));
  const isSame = shortKey(answer.entry.key) === shortKey(real);
  const unknown = log.entries.filter(
    ({ user, key }) => user === 'bob' && shortKey(key) !== shortKey(real),
  );
  must(!isSame && unknown.length === 1);
  const contact = bobs(fake);
  const attempt = 'It publishes a key of its own under Bob’s name.';
  const after = await picture(log, 'The log with 5 entries', { changed: number });
  return [
    {
      title: 'Alice knows Bob’s key',
      text: 'She has checked it against the tree with 4 entries.',
      left: [item('Key for Bob', shortKey(real), 'good')],
      middle: [item('Signed', `${String(seen.size)} entries`)],
      right: [item('His key', shortKey(real))],
      log: { contact: bobs(real), pictures: [before], details: headDetails('Signed tree', seen) },
    },
    {
      title: 'The server adds another key for Bob',
      text: 'It looks like Bob had a new phone. The entry is new, so the old ones stay as they are.',
      move: { from: 'middle', to: 'left', label: 'New key for Bob' },
      left: [item('Key offered', shortKey(fake), 'bad')],
      middle: [item('Made up', `Number ${String(number)}: bob`, 'bad')],
      right: [item('His key', shortKey(real))],
      log: {
        contact,
        pictures: [after],
        attempt,
        details: headDetails('Signed tree', answer.head),
      },
    },
    {
      title: 'All proofs are right, but the key is another one',
      text: 'The log does not know who Bob is. It only shows that this key was published for everyone to see. So Alice’s app must still say that the key changed.',
      left: [item('Key for Bob', 'Changed, not used', 'bad')],
      middle: [item('Signed', `${String(answer.head.size)} entries`)],
      right: [],
      log: {
        contact,
        pictures: [after],
        attempt,
        checks: {
          who: 'Alice',
          items: [
            ...checks,
            {
              label: 'Same key as before',
              state: 'bad',
              text: 'The newest entry for Bob has another key.',
            },
          ],
        },
        details: checkDetails(checks),
      },
    },
    {
      title: 'Bob looks through the log',
      text: 'His app knows which keys he published. This one is not among them, and the entry cannot be removed without breaking the proofs.',
      move: { from: 'middle', to: 'right', label: 'All entries for Bob' },
      left: [item('Key for Bob', 'Changed, not used', 'bad')],
      middle: [item('Cannot hide', `Number ${String(number)}`)],
      right: [item('Not his', shortKey(fake), 'bad')],
      log: {
        contact,
        pictures: [after],
        attempt,
        checks: {
          who: 'Bob',
          items: [
            {
              label: 'Bob knows all his entries',
              state: 'bad',
              text: `Number ${String(number)} is not from him.`,
            },
          ],
        },
        details: [],
      },
      outcome: {
        attack: 'blocked',
        title: 'The false key is found',
        text: 'The log did not prevent it. It made it visible, but only because Bob looked.',
      },
    },
  ];
}

/** A server that shows Alice another history than everyone else. Both have 4 entries. */
async function twoHistories() {
  const all = await world();
  const fork = all.log.fork();
  await fork.replace(BOB, all.fake);
  const [toAlice, toBob] = [await fork.answer(BOB, 0), await all.log.answer(BOB, 0)];
  const [aliceChecks, bobChecks] = [await all.check(null, toAlice), await all.check(null, toBob)];
  must(isRight(aliceChecks) && isRight(bobChecks));
  return {
    ...all,
    fork,
    toAlice,
    toBob,
    aliceChecks,
    bobChecks,
    attempt: 'It keeps two logs, signs both, and shows Alice the one with its own key.',
    views: [
      await picture(fork, 'What Alice sees', { changed: BOB }),
      await picture(all.log, 'What everyone else sees'),
    ],
    start: {
      title: 'The server keeps two logs',
      text: 'In one, Bob has his own key. In the other, the server put in a key of its own. Only Alice will see that one.',
      left: [item('Key for Bob', 'None yet')],
      middle: [
        item('For Alice', `Root ${shortKey(toAlice.head.root)}`, 'bad'),
        item('For others', `Root ${shortKey(toBob.head.root)}`),
      ],
    },
  };
}

async function splitView(): Promise<Step[]> {
  const split = await twoHistories();
  const { real, fake, toAlice, toBob, aliceChecks, bobChecks, attempt, views, start } = split;
  return [
    {
      ...start,
      right: [item('His key', shortKey(real))],
      log: {
        contact: bobs(fake),
        pictures: views,
        attempt,
        details: [
          ...headDetails('For Alice', toAlice.head),
          ...headDetails('For others', toBob.head),
        ],
      },
    },
    {
      title: 'Alice checks her view',
      text: 'The signature and the proof are right, because the server built a whole tree around its key.',
      move: { from: 'middle', to: 'left', label: 'False key, right proof' },
      left: [item('Key for Bob', shortKey(fake), 'bad')],
      middle: [item('Shows Alice', shortKey(toAlice.head.root))],
      right: [],
      log: {
        contact: bobs(fake),
        pictures: [
          await picture(split.fork, 'What Alice sees', { path: BOB, proof: toAlice.inclusion }),
        ],
        attempt,
        checks: { who: 'Alice', items: aliceChecks },
        details: checkDetails(aliceChecks),
      },
    },
    {
      title: 'Bob checks his view',
      text: 'He looks for false entries under his name, but finds only his own key. For him, too, everything is right.',
      move: { from: 'middle', to: 'right', label: 'Real key, right proof' },
      left: [item('Key for Bob', shortKey(fake), 'bad')],
      middle: [item('Shows Bob', shortKey(toBob.head.root))],
      right: [item('Finds', 'Only his own key', 'good')],
      log: {
        contact: bobs(real),
        pictures: [
          await picture(split.log, 'What everyone else sees', {
            path: BOB,
            proof: toBob.inclusion,
          }),
        ],
        attempt,
        checks: { who: 'Bob', items: bobChecks },
        details: checkDetails(bobChecks),
      },
      outcome: {
        attack: 'succeeded',
        title: 'Nobody noticed',
        text: 'Each view is right on its own. A log that only its own server shows and signs proves nothing about what others see.',
      },
    },
  ];
}

async function compareRoots(): Promise<Step[]> {
  const split = await twoHistories();
  const { operator, real, fake, toAlice, toBob, attempt, views, start } = split;
  const contact = bobs(fake);
  const [ours, theirs] = [toAlice.head, toBob.head];
  const areSigned = (await isSigned(operator, ours)) && (await isSigned(operator, theirs));
  const result = compareHeads(ours, theirs);
  must(areSigned && result === 'split');
  const details = [...headDetails('Alice’s tree', ours), ...headDetails('Bob’s tree', theirs)];
  return [
    {
      ...start,
      right: [item('His key', shortKey(real))],
      log: { contact, pictures: views, attempt, details },
    },
    {
      title: 'Both note what the server signed',
      text: 'Each has a number of entries, a root and a signature. That is enough. They do not need the whole log.',
      move: [
        { from: 'middle', to: 'left', label: 'Signed root' },
        { from: 'middle', to: 'right', label: 'Another signed root' },
      ],
      left: [item('Root', shortKey(ours.root), 'new')],
      middle: [item('Signed', 'Both')],
      right: [item('Root', shortKey(theirs.root), 'new')],
      log: { contact, pictures: views, attempt, details },
    },
    {
      title: 'They compare, without the server',
      text: 'Bob tells Alice his root in a way that the server cannot change, such as on a call.',
      move: { from: 'right', to: 'left', label: 'My root', isDirect: true },
      left: [
        item('Her root', shortKey(ours.root)),
        item('Bob’s root', shortKey(theirs.root), 'bad'),
      ],
      middle: [item('Can do', 'Nothing any more')],
      right: [item('Root', shortKey(theirs.root))],
      log: {
        contact,
        pictures: views,
        attempt,
        checks: {
          who: 'Alice',
          items: [
            { label: 'Both signed by the server', state: 'good', text: 'It cannot deny either.' },
            {
              label: 'Same root for 4 entries',
              state: 'bad',
              text: `${shortKey(ours.root)} and ${shortKey(theirs.root)} are different.`,
            },
          ],
        },
        details,
      },
      outcome: {
        attack: 'blocked',
        title: 'The two roots prove that the server lied',
        text: 'One log with 4 entries has only one root. With both signatures, Alice can show it to anyone. Which view is the false one, the roots do not say.',
      },
    },
  ];
}

async function witnessed(): Promise<Step[]> {
  const { operator, log, fork, fake, toAlice, attempt, views, aliceChecks } = await twoHistories();
  const contact = bobs(fake);
  const honestOne = await Witness.start(operator);
  const heads = { real: await log.head(), false: toAlice.head };
  const confirmed = await honestOne.confirm(heads.real, null);
  const refused = await honestOne.confirm(heads.false, []);
  must(await honestOne.hasConfirmed(heads.real, confirmed));
  must(!(await honestOne.hasConfirmed(heads.false, confirmed)) && refused === null);
  const bought = await Witness.start(operator, true);
  await bought.confirm(heads.real, null);
  must(await bought.hasConfirmed(heads.false, await bought.confirm(heads.false, null)));
  const witnessCheck = (isConfirmed: boolean): Check => ({
    label: 'Confirmed by the witness',
    state: isConfirmed ? 'good' : 'bad',
    text: isConfirmed
      ? 'The witness signed this root.'
      : 'The witness saw another root for 4 entries.',
  });
  const details = [
    ...headDetails('Seen by the witness', heads.real),
    ...headDetails('Seen by Alice', heads.false),
  ];
  const falseView = [
    await picture(fork, 'What Alice sees', { path: BOB, proof: toAlice.inclusion }),
  ];
  return [
    {
      title: 'A witness watches the log',
      text: 'Someone else, who does not belong to the server, looks at every new root. They remember it and sign it only if it continues what they saw before.',
      move: { from: 'middle', to: 'right', label: 'Signed root' },
      left: [],
      middle: [item('Shows', shortKey(heads.real.root))],
      right: [item('Confirmed', shortKey(heads.real.root), 'good')],
      log: {
        contact,
        pictures: [await picture(log, 'What the witness sees')],
        details: headDetails('Seen by the witness', heads.real),
      },
    },
    {
      title: 'The server shows Alice something else',
      text: 'The false tree is right in itself. Without a witness, Alice would believe it.',
      move: { from: 'middle', to: 'left', label: 'False key, right proof' },
      left: [item('Root', shortKey(heads.false.root), 'bad')],
      middle: [item('Shows Alice', shortKey(heads.false.root), 'bad')],
      right: [item('Confirmed', shortKey(heads.real.root))],
      log: {
        contact,
        pictures: views,
        attempt,
        checks: { who: 'Alice', items: aliceChecks },
        details,
      },
    },
    {
      title: 'Alice asks the witness',
      text: 'She compares the two signed roots. The server cannot get a confirmation for the false one, because the witness already signed another root for 4 entries.',
      move: { from: 'right', to: 'left', label: 'Confirmed root', isDirect: true },
      left: [item('Key for Bob', 'Refused', 'good')],
      middle: [item('Is missing', 'A confirmation')],
      right: [item('Confirmed', shortKey(heads.real.root))],
      log: {
        contact,
        pictures: views,
        attempt,
        checks: { who: 'Alice', items: [...aliceChecks, witnessCheck(false)] },
        details,
      },
      outcome: {
        attack: 'blocked',
        title: 'The split view is found',
        text: 'Alice did not have to call Bob. The witness did the comparing for everyone.',
      },
    },
    {
      title: 'What if the witness belongs to the server?',
      text: 'Now the witness signs whatever the server wants. Every check is right again, and the key is still false.',
      move: { from: 'right', to: 'left', label: 'Confirms the false root', isDirect: true },
      left: [item('Key for Bob', shortKey(fake), 'bad')],
      middle: [item('Controls', 'The log and the witness', 'bad')],
      right: [item('Confirmed', 'Both roots', 'bad')],
      log: {
        contact,
        pictures: falseView,
        attempt: 'It runs the log and the witness.',
        checks: { who: 'Alice', items: [...aliceChecks, witnessCheck(true)] },
        details,
      },
      outcome: {
        attack: 'succeeded',
        title: 'A witness helps only if it is independent',
        text: 'A log that is checked only by its own server, whatever the name of the checker, does not show that the server is honest. So several witnesses of different owners are better than one.',
      },
    },
  ];
}

async function inclusionProofs(isGenuine: boolean): Promise<Step[]> {
  const { log, real, fake, seen, check } = await world();
  const answer = await log.answer(BOB, seen.size);
  const key = isGenuine ? real : fake;
  const checks = await check(seen, { ...answer, entry: { ...answer.entry, key } });
  const [folds, proof] = [checks[1]?.folds ?? [], answer.inclusion ?? []];
  const [first, second] = folds;
  must(isRight(checks) === isGenuine && folds.length === 2);
  must(first !== undefined && second !== undefined);
  const contact = bobs(key);
  const plain = await picture(log, 'The log with 4 entries');
  const path = await picture(log, 'The log with 4 entries', { path: BOB, proof });
  const attempt = isGenuine
    ? {}
    : { attempt: 'It sends a key of its own with the proof for Bob’s real key.' };
  const details = [...headDetails('Signed tree', seen), ...checkDetails(checks)];
  const state = isGenuine ? 'good' : 'bad';
  const hashes = item('Got', proof.map(shortKey).join(', '));
  return [
    {
      title: isGenuine ? 'Bob’s key and two hashes' : 'A false key and two real hashes',
      text: isGenuine
        ? 'Alice does not need the other entries. She gets only the hashes that stand beside the way from Bob’s entry to the root.'
        : 'The false key is not in the log, so there is no proof for it. The server hopes that nobody looks closely.',
      move: { from: 'middle', to: 'left', label: 'Key and 2 hashes' },
      left: [item('Key offered', shortKey(key)), hashes],
      middle: [item('Signed root', shortKey(seen.root))],
      right: [item('His key', shortKey(real))],
      log: { contact, pictures: [isGenuine ? path : plain], ...attempt, details: [] },
    },
    {
      title: 'Alice’s app calculates upwards',
      text: 'It hashes the entry with the first hash, and the result with the second. The order is given by the number of the entry.',
      left: [
        item('Level 1', shortKey(first.result), 'new'),
        item('Level 2', shortKey(second.result), 'new'),
      ],
      middle: [item('Signed root', shortKey(seen.root))],
      right: [],
      log: { contact, pictures: [isGenuine ? path : plain], ...attempt, details },
    },
    {
      title: isGenuine ? 'It ends at the signed root' : 'It ends somewhere else',
      text: isGenuine
        ? 'To get to this root with another key, someone would have to find two inputs with the same SHA-256 hash. Nobody is known to be able to do that.'
        : 'Another key gives another hash on every level, up to the top.',
      left: [
        item('Calculated', shortKey(second.result), state),
        item('Signed', shortKey(seen.root)),
      ],
      middle: [item('Signed root', shortKey(seen.root))],
      right: [],
      log: {
        contact,
        pictures: [isGenuine ? path : plain],
        ...attempt,
        checks: { who: 'Alice', items: checks },
        details,
      },
      outcome: isGenuine
        ? {
            title: 'The key is in the log',
            text: 'This says nothing about who published it. Only Bob can say whether it is his.',
          }
        : {
            attack: 'blocked',
            title: 'The key is refused',
            text: `Failed: ${failed(checks).join(', ')}. The signature alone would have looked fine.`,
          },
    },
  ];
}

async function consistencyProofs(isGenuine: boolean): Promise<Step[]> {
  const { log, real, fake, grow, seen, check } = await world();
  const before = await picture(log, 'What Alice saw: 4 entries');
  await grow(log);
  if (!isGenuine) await log.replace(BOB, fake);
  const answer = await log.answer(BOB, seen.size);
  const checks = await check(seen, answer);
  const last = checks[2]?.folds?.at(-1);
  must(isRight(checks) === isGenuine && last !== undefined);
  must(isGenuine || failed(checks).join() === 'Consistency proof');
  const contact = bobs(answer.entry.key);
  const after = await picture(
    log,
    'The log now: 6 entries',
    isGenuine ? { seen: seen.size, proof: answer.consistency } : { changed: BOB },
  );
  const attempt = isGenuine
    ? {}
    : { attempt: 'It changes the old entry number 1, and builds a new tree over everything.' };
  const details = [
    ...headDetails('Old tree', seen),
    ...headDetails('New tree', answer.head),
    ...checkDetails(checks),
  ];
  return [
    {
      title: 'Alice remembers a root',
      text: 'When she last looked, the log had 4 entries. She keeps only the number and the root.',
      left: [item('Old root', shortKey(seen.root))],
      middle: [item('Signed', `${String(seen.size)} entries`)],
      right: [item('His key', shortKey(real))],
      log: { contact: bobs(real), pictures: [before], details: headDetails('Old tree', seen) },
    },
    {
      title: isGenuine ? 'Two entries are added' : 'The server rewrites the past',
      text: isGenuine
        ? 'The old tree is now the left part of the new one. The server sends the hash of the right part.'
        : 'Two entries are added, but Bob’s old entry has another key now. The new tree is right in itself, and signed.',
      move: { from: 'middle', to: 'left', label: 'New root and a proof' },
      left: [
        item('Old root', shortKey(seen.root)),
        item('New root', shortKey(answer.head.root), 'new'),
      ],
      middle: [
        item('Signed', `${String(answer.head.size)} entries`),
        ...(isGenuine ? [] : [item('Changed', 'Number 1: bob', 'bad')]),
      ],
      right: [],
      log: { contact, pictures: [before, after], ...attempt, details },
    },
    {
      title: isGenuine
        ? 'Old root plus proof gives the new root'
        : 'The old root does not fit any more',
      text: isGenuine
        ? 'Alice’s app hashes her old root with the hash that was sent. It gets exactly the new root, so the first 4 entries are unchanged.'
        : 'Alice’s app hashes her old root with the hash that was sent, and gets another root than the signed one. No other proof would help the server.',
      left: [
        item('Calculated', shortKey(last.result), isGenuine ? 'good' : 'bad'),
        item('Signed', shortKey(answer.head.root)),
      ],
      middle: [item('Signed', `${String(answer.head.size)} entries`)],
      right: [],
      log: {
        contact,
        pictures: [after],
        ...attempt,
        checks: { who: 'Alice', items: checks },
        details,
      },
      outcome: isGenuine
        ? {
            title: 'The log only grew',
            text: 'Nothing that Alice saw before was changed or removed. What was added is still for others to judge.',
          }
        : {
            attack: 'blocked',
            title: 'The changed history is found',
            text: 'The signature and the inclusion proof were right. Only the root that Alice had kept showed it, so someone who visits for the first time would not notice.',
          },
    },
  ];
}

async function refusing(): Promise<Step[]> {
  const { log, real, fake, seen, check } = await world();
  const old = await picture(log, 'What Alice saw: 4 entries');
  const fork = log.fork();
  await fork.replace(BOB, fake);
  await fork.publish('erin', await sampleKey('erin'));
  const silent = { ...(await fork.answer(BOB, seen.size)), inclusion: null, consistency: null };
  const silentChecks = await check(seen, silent);
  const shorter = await log.answer(BOB, seen.size, 3);
  const shorterChecks = await check(seen, shorter);
  must(failed(silentChecks).length === 2);
  must(failed(shorterChecks).join() === 'Consistency proof');
  const cut = await picture(log, 'What the server shows: 3 entries', { size: 3 });
  const attempt = 'It offers a new key and says that the proofs are not available at the moment.';
  const contact = bobs(fake);
  return [
    {
      title: 'Alice has a key that she checked',
      text: 'She also kept the root of the log with 4 entries.',
      left: [item('Key for Bob', shortKey(real), 'good'), item('Root', shortKey(seen.root))],
      middle: [item('Signed', `${String(seen.size)} entries`)],
      right: [item('His key', shortKey(real))],
      log: { contact: bobs(real), pictures: [old], details: headDetails('Known tree', seen) },
    },
    {
      title: 'A new key without proofs',
      text: 'It could be a fault in the server, or an attack. Alice’s app cannot know, so it treats a missing proof like a wrong one.',
      move: { from: 'middle', to: 'left', label: 'New key, no proof' },
      left: [item('Key offered', shortKey(fake), 'bad'), item('Proofs', 'Missing', 'bad')],
      middle: [item('Says', '“Try again later”')],
      right: [],
      log: {
        contact,
        pictures: [old],
        attempt,
        checks: { who: 'Alice', items: silentChecks },
        details: headDetails('Offered tree', silent.head),
      },
    },
    {
      title: 'A log that became shorter',
      text: 'Now the server shows an older tree with 3 entries and says that nothing is new. A log that only grows can never do that.',
      move: { from: 'middle', to: 'left', label: 'Older root' },
      left: [item('Known', `${String(seen.size)} entries`), item('Offered', '3 entries', 'bad')],
      middle: [item('Signed', '3 entries')],
      right: [],
      log: {
        contact: bobs(shorter.entry.key),
        pictures: [cut],
        attempt: 'It hides the newest entry behind an older tree.',
        checks: { who: 'Alice', items: shorterChecks },
        details: headDetails('Offered tree', shorter.head),
      },
    },
    {
      title: 'Alice’s app refuses both',
      text: 'It does not use the new key, keeps the root it knows, and tells Alice why. It sends nothing until the server can show a history that fits.',
      left: [item('Key for Bob', shortKey(real)), item('Root', `${shortKey(seen.root)}, kept`)],
      middle: [item('Gets', 'No message')],
      right: [],
      log: {
        contact: bobs(real),
        pictures: [old],
        checks: { who: 'Alice', items: silentChecks },
        details: headDetails('Known tree', seen),
      },
      outcome: {
        attack: 'blocked',
        title: 'No proof, no key',
        text: 'An app that goes on with only a warning would make every proof worthless. The price: a server that sends no proofs can stop the chat.',
      },
    },
  ];
}

const NOTICE =
  'Only a simulation. AEGIS has no key log. This code exists only in the lab, and checks no real contact. In the chat, compare safety numbers.';

/** The same below every scenario, because they are about the idea and not about one attack. */
const ABOUT = [
  {
    question: 'Why must the log only grow?',
    answer:
      'If old entries could change, a server could show a false key today and take it back tomorrow. In a log that only grows, every key it ever showed stays there as evidence.',
  },
  {
    question: 'Why is the signature of the server not enough?',
    answer:
      'It shows who says something, not that it is true. A server that lies signs its lies as well.',
  },
  {
    question: 'How can there be two views?',
    answer:
      'Everyone gets the log from the same server. It can build two trees, sign both, and decide who sees which. Each of them is right on its own.',
  },
  {
    question: 'Why do roots have to be compared somewhere else?',
    answer:
      'Only two roots side by side show that there are two trees. If the server carries the comparison, it can change that too.',
  },
  {
    question: 'Why are witnesses important?',
    answer:
      'Hardly anyone compares roots by hand. Witnesses do it all the time and for everyone, but only if they do not belong to the server and do not work together with it.',
  },
  {
    question: 'What can this demonstration not prove?',
    answer:
      'That any server is honest, that a key belongs to a person, or that AEGIS is protected in this way. All sides run in this page and follow a script.',
  },
];

const people = (
  isAttacked: boolean,
  right = { name: 'Bob', role: 'Owner of the key' },
): Walkthrough['people'] => ({
  left: { name: 'Alice', role: 'Wants Bob’s key' },
  middle: { name: 'Server', role: isAttacked ? 'Attacker, runs the log' : 'Runs the log' },
  right,
});

const shared = { notice: NOTICE, kind: 'a simulation', about: ABOUT } as const;

export const KEY_LOG: Walkthrough[] = [
  {
    ...shared,
    id: 'honest',
    title: 'Honest server',
    scenario: ['Bob publishes his key, and Alice checks it. Nobody attacks.'],
    people: people(false),
    steps: honest,
    explanation: [
      'The tree is built as in Certificate Transparency (RFC 6962): SHA-256 over 00 and the entry, then over 01 and two hashes.',
      'The proofs are short. For a million entries, an inclusion proof has 20 hashes.',
    ],
    limits:
      'Alice sees one consistent view. Whether others see the same one, she cannot tell from it.',
  },
  {
    ...shared,
    id: 'changed-key',
    title: 'Changed identity key',
    scenario: ['The server publishes a key of its own under Bob’s name, for everyone to see.'],
    people: people(true),
    steps: changedKey,
    explanation: [
      'A log does not decide which key is right. It makes sure that a false one cannot be shown in secret.',
      'The owner of a name has to look at the entries for it. An app would do that by itself.',
    ],
    limits:
      'Until Bob looks, a new contact would use the false key. And if Bob has really lost his phone, his real new key looks the same to Alice.',
  },
  {
    ...shared,
    id: 'split-view',
    title: 'Two different histories',
    scenario: ['The server shows Alice another log than everyone else.'],
    people: people(true),
    steps: splitView,
    explanation: [
      'Both trees have 4 entries and a genuine signature. Only one entry is different.',
      'Neither the signature nor the inclusion proof can show it, because they speak about one tree only.',
    ],
    limits: 'This one succeeds on purpose. The next two scenarios show what helps.',
  },
  {
    ...shared,
    id: 'compare-roots',
    title: 'Comparing tree roots',
    scenario: ['The same attack, but Alice and Bob compare what the server signed.'],
    people: people(true),
    steps: compareRoots,
    explanation: [
      'Trees of the same size must have the same root. If the sizes differ, a consistency proof between them is needed.',
      'Two signed roots for one size are evidence that the server cannot deny.',
    ],
    limits:
      'They must compare over a way that the server does not control. Whoever can do that could also compare safety numbers directly.',
  },
  {
    ...shared,
    id: 'witness',
    title: 'Independent witness',
    scenario: ['The same attack again, but now someone else watches the log for everyone.'],
    people: people(true, { name: 'Witness', role: 'Watches the log' }),
    steps: witnessed,
    explanation: [
      'A witness signs a root only if it continues the last one that it signed. So it can never confirm two histories.',
      'Alice needs the public key of the witness from somewhere else than the server.',
    ],
    limits:
      'If the witness belongs to the server or works with it, nothing is gained. The last step shows that.',
  },
  {
    ...shared,
    id: 'inclusion-right',
    title: 'Inclusion proof, correct',
    scenario: ['How two hashes show that Bob’s key is one of four entries.'],
    people: people(false),
    steps: () => inclusionProofs(true),
    explanation: [
      'The number of the entry says on which side each hash stands.',
      'Entries and inner hashes are calculated with a different first byte. Otherwise the server could pass off a part of the tree as an entry.',
    ],
    limits: 'It shows that the key is in the log, not that it belongs to Bob.',
  },
  {
    ...shared,
    id: 'inclusion-wrong',
    title: 'Inclusion proof, wrong',
    scenario: ['The server sends a false key with the proof for the real one.'],
    people: people(true),
    steps: () => inclusionProofs(false),
    explanation: [
      'The proof fits exactly one entry: this number, this name and this key.',
      'The app also has to check the name. Otherwise the server could answer with the genuine entry of someone else.',
    ],
    limits: 'A server that puts the false key into the log gets a right proof for it.',
  },
  {
    ...shared,
    id: 'consistency-right',
    title: 'Consistency proof, correct',
    scenario: ['How one hash shows that a log of 6 entries still has the first 4.'],
    people: people(false),
    steps: () => consistencyProofs(true),
    explanation: [
      '4 entries make a full tree, so it is a part of the larger one, and one hash is enough. Other sizes need some more.',
      'The proof must lead to the old root and to the new one.',
    ],
    limits: 'It compares two trees that Alice saw, and says nothing about those that others saw.',
  },
  {
    ...shared,
    id: 'consistency-wrong',
    title: 'Consistency proof, wrong',
    scenario: ['The server changes an old entry and builds a new tree over everything.'],
    people: people(true),
    steps: () => consistencyProofs(false),
    explanation: [
      'The old root depends on all old entries. A tree with one of them changed can never contain it.',
      'So an app has to keep the last root that it checked, and must not replace it by one that does not fit.',
    ],
    limits: 'Someone who opens the log for the first time has no old root and notices nothing.',
  },
  {
    ...shared,
    id: 'refused',
    title: 'Refusing without proof',
    scenario: ['The server gives no proofs, and then shows an older log.'],
    people: people(true),
    steps: refusing,
    explanation: [
      'A missing proof counts like a wrong one. Otherwise an attacker would simply leave it out.',
      'The app keeps the last root and the last key that it could check.',
    ],
    limits:
      'The server can still refuse to work at all. A log can show that something is wrong, but it cannot force a server to be useful.',
  },
];
