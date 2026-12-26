import { expect, it } from 'vitest';
import { openDatabase } from '../../server/src/database.ts';
import { SampleChat, createSampleUser } from '../src/lab/sample-chat.ts';
import { ciphertextStart, paddingOf, storeOnServer } from '../src/lab/stored-record.ts';

it("the lab's record has exactly the columns of the real messages table", async () => {
  const [alice, bob] = await Promise.all([createSampleUser('alice'), createSampleUser('bob')]);
  const chat = await SampleChat.start(alice, bob);
  const text = 'Grüße';
  const { message } = await chat.send('alice', text);

  const db = openDatabase(':memory:');
  const columns = db.prepare('PRAGMA table_info(messages)').all();
  db.close();
  expect(Object.keys(storeOnServer(message, 1))).toEqual(columns.map(({ name }) => name));

  // The page shows everything before this point as readable, so it must end where the header does.
  const start = ciphertextStart(message, text);
  const next = (await chat.send('alice', `${text}!`)).message;
  expect(ciphertextStart(next, `${text}!`)).toBe(start);
  expect(message.length - start).toBe(16 + 512);
  expect(paddingOf(text)).toBe(512 - ('{"type":"text","text":"Grüße"}'.length + 2));
});
