/** Encrypted files: that only the people in the chat can open them, and what happens on the way. */
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../src/client/content.ts';
import {
  type TestUser,
  befriend,
  connect,
  db,
  eventually,
  filesPath,
  messageWith,
  messagesOf,
  online,
  open,
  readStore,
  reopen,
  sendRaw,
  settled,
  startNetwork,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork();

const SECRET = 'this is written inside the file';
const content = new TextEncoder().encode(SECRET.repeat(50));
const NAME = 'contract of the merger.pdf';
const file = { content, name: NAME, kind: 'document' as const };

/** Fails or delays requests for files. */
function interceptFiles(answer: (method: string, url: string) => Promise<Response> | undefined) {
  const original = globalThis.fetch;
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = input as string;
    const own = url.includes('/api/files/') ? answer(init?.method ?? 'GET', url) : undefined;
    return own ?? original(input, init);
  });
}

async function friends(): Promise<[TestUser, TestUser]> {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  return [alice, bob];
}

/** Sends a file, and returns the message as the other user has it. */
async function deliver(from: TestUser, to: TestUser, text = 'see this') {
  await from.client.sendFile(to.name, file, text);
  return messageWith(to, from.name, text);
}

async function groupOf(...users: TestUser[]): Promise<string> {
  const [first, ...others] = users as [TestUser, ...TestUser[]];
  for (const other of others) await befriend(first, other);
  const chat = await first.client.createGroup(
    'Team',
    others.map(({ name }) => name),
  );
  for (const { client } of others) {
    await eventually(async () => {
      expect((await client.group(chat))?.status).toBe('invited');
    });
    await client.joinGroup(chat);
  }
  await eventually(async () => {
    for (const { client } of users) {
      const members = (await client.group(chat))?.members ?? [];
      expect(members.filter(({ hasJoined }) => hasJoined)).toHaveLength(users.length);
    }
  });
  await settled(...users);
  return chat;
}

describe('files', () => {
  it('arrive as they were, and the server can read nothing of them', async () => {
    const [alice, bob] = await friends();
    const { seq, file: reference } = await deliver(alice, bob);
    expect(reference).toMatchObject({ name: NAME, kind: 'document', size: content.length });
    expect(await bob.client.openFile(seq)).toEqual(content);

    const [stored] = readdirSync(filesPath);
    const onDisk = readFileSync(join(filesPath, stored ?? '')).toString('latin1');
    const rows = JSON.stringify(db.prepare('SELECT * FROM files').all());
    const seen = Buffer.concat(
      db
        .prepare('SELECT payload FROM seen')
        .all()
        .map(({ payload }) => payload as Uint8Array),
    ).toString('latin1');
    // Bob's app has to show the token to fetch the file, but nothing else about it ever leaves.
    const { token = '', secret = '', hash = '' } = reference ?? {};
    const everything = [onDisk, rows, seen, ...alice.sent, ...bob.sent].join('\n');
    for (const hidden of [SECRET, NAME, 'merger', 'document', 'see this', secret, hash]) {
      expect(everything).not.toContain(hidden);
    }
    expect([onDisk, rows, seen, ...alice.sent].join('\n')).not.toContain(token);
    expect(bob.sent.filter((text) => text.includes('/api/files/')).join()).not.toContain(token);
  });

  it('are fetched only when they are opened, and only once', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    const fetched = () => bob.sent.filter((text) => text.includes('/api/files/')).length;
    expect(fetched()).toBe(0);
    const [first, second] = await Promise.all([bob.client.openFile(seq), bob.client.openFile(seq)]);
    expect(first).toEqual(second);
    expect(fetched()).toBe(1);
    // Kept as the server has it, so that a copy of the browser's files shows nothing either.
    const [kept] = (await readStore('bob', 'files')) as { data: Uint8Array }[];
    expect(Buffer.from(kept?.data ?? []).toString('latin1')).not.toContain(SECRET);
    const again = await reopen(bob);
    expect(await again.client.openFile(seq)).toEqual(content);
  });

  it('are refused when the server changed, swapped or shortened them', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    const [id = ''] = readdirSync(filesPath);
    const path = join(filesPath, id);
    const original = readFileSync(path);
    // As a new file, because the server may still be reading the end of the old one. It would send
    // what is added there, and that breaks the next download.
    const replace = (data: Buffer) => {
      rmSync(path);
      writeFileSync(path, data);
      db.prepare('UPDATE files SET size = ? WHERE id = ?').run(data.length, id);
    };

    const changed = Buffer.from(original);
    changed[200] = (changed[200] ?? 0) ^ 1;
    replace(changed);
    await expect(bob.client.openFile(seq)).rejects.toMatchObject({ reason: 'damaged' });

    replace(original.subarray(0, 100));
    await expect(bob.client.openFile(seq)).rejects.toMatchObject({ reason: 'interrupted' });

    replace(Buffer.concat([original, original]));
    await expect(bob.client.openFile(seq)).rejects.toMatchObject({ reason: 'damaged' });
    expect(await readStore('bob', 'files')).toEqual([]);

    replace(original);
    expect(await bob.client.openFile(seq)).toEqual(content);
  });

  it('that are too large or empty are never sent', async () => {
    const alice = await online('alice');
    const large = { ...file, content: new Uint8Array(LIMITS.fileBytes + 1) };
    await expect(alice.client.sendFile('bob', large)).rejects.toThrow('larger than 25 MB');
    const empty = { ...file, content: new Uint8Array() };
    await expect(alice.client.sendFile('bob', empty)).rejects.toThrow('empty');
    await expect(alice.client.sendFile('bob', file, 'x'.repeat(31_600))).rejects.toThrow(
      'too long',
    );
    expect(await alice.client.messages('bob')).toEqual([]);
  });

  it('can be answered, edited and forwarded, each time with new keys', async () => {
    const [alice, bob] = await friends();
    const received = await deliver(alice, bob);
    await bob.client.send('alice', 'thanks', { replyTo: received.id });
    const answer = await messageWith(alice, 'bob', 'thanks');
    const [shown] = (await alice.client.messages('bob')).filter(({ seq }) => seq === answer.seq);
    expect(shown?.quote).toMatchObject({ text: 'see this', file: { kind: 'document' } });

    await bob.client.forwardFile(received.seq, 'alice', 'back to you');
    const back = await messageWith(alice, 'bob', 'back to you');
    expect(back).toMatchObject({ isForwarded: true, file: { name: NAME } });
    expect(await alice.client.openFile(back.seq)).toEqual(content);
    for (const field of ['token', 'secret', 'hash'] as const) {
      expect(back.file?.[field]).not.toBe(received.file?.[field]);
    }
  });
});

describe('interruptions', () => {
  it('an upload continues after a lost connection and after a restart, and arrives once', async () => {
    const [alice, bob] = await friends();
    const spy = interceptFiles((method) =>
      method === 'PUT' ? Promise.reject(new TypeError('network')) : undefined,
    );
    await alice.client.sendFile('bob', file, 'see this');
    await alice.client.send('bob', 'overtakes');
    // A file that waits does not hold up other messages.
    await messageWith(bob, 'alice', 'overtakes');
    expect(await messageWith(alice, 'bob', 'overtakes')).toBeDefined();
    const again = await reopen(alice);
    expect((await messagesOf(again, 'bob'))[0]).toMatchObject({ status: 'sending' });
    spy.mockRestore();
    const { seq } = await messageWith(bob, 'alice', 'see this');
    expect(await bob.client.openFile(seq)).toEqual(content);
    await settled(again, bob);
    expect(readdirSync(filesPath)).toHaveLength(1);
    expect(await messagesOf(bob, 'alice')).toHaveLength(2);
    expect(await readStore('alice', 'uploads')).toEqual([]);
  });

  it('an upload whose answer was lost is repeated with the same file', async () => {
    const [alice, bob] = await friends();
    const original = globalThis.fetch;
    let isLost = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const response = await original(input, init);
      if (init?.method === 'PUT' && (input as string).includes('/api/files/') && !isLost) {
        isLost = true;
        throw new TypeError('network');
      }
      return response;
    });
    const { seq } = await deliver(alice, bob);
    expect(isLost).toBe(true);
    expect(await bob.client.openFile(seq)).toEqual(content);
    expect(readdirSync(filesPath)).toHaveLength(1);
  });

  it('a download that breaks off can be tried again', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    const spy = interceptFiles((method) => {
      if (method !== 'GET') return undefined;
      const broken = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(10));
          controller.error(new TypeError('network'));
        },
      });
      return Promise.resolve(new Response(broken));
    });
    await expect(bob.client.openFile(seq)).rejects.toMatchObject({ reason: 'interrupted' });
    expect(await readStore('bob', 'files')).toEqual([]);
    spy.mockRestore();
    expect(await bob.client.openFile(seq)).toEqual(content);
  });

  it('a server that sends without end is cut off', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    let sent = 0;
    interceptFiles((method) => {
      if (method !== 'GET') return undefined;
      const endless = new ReadableStream({
        pull(controller) {
          sent += 1000;
          controller.enqueue(new Uint8Array(1000));
        },
      });
      return Promise.resolve(new Response(endless));
    });
    await expect(bob.client.openFile(seq)).rejects.toMatchObject({ reason: 'damaged' });
    expect(sent).toBeLessThan(10_000);
  });

  it('a file that the server has deleted says so', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    db.exec('DELETE FROM files');
    await expect(bob.client.openFile(seq)).rejects.toMatchObject({ reason: 'gone' });
  });

  it('a file that the server refuses fails with a reason, and can be sent again', async () => {
    const [alice, bob] = await friends();
    const spy = interceptFiles((method) =>
      method === 'PUT'
        ? Promise.resolve(Response.json({ error: 'quota_exceeded' }, { status: 409 }))
        : undefined,
    );
    const { seq } = await alice.client.sendFile('bob', file, 'see this');
    await eventually(async () => {
      const [last] = (await messagesOf(alice, 'bob')).slice(-1);
      expect(last).toMatchObject({ status: 'failed', problem: 'file_quota' });
    });
    spy.mockRestore();
    await alice.client.sendAgain('bob', seq);
    const received = await messageWith(bob, 'alice', 'see this');
    expect(await bob.client.openFile(received.seq)).toEqual(content);
    expect(await readStore('alice', 'files')).toHaveLength(1);
  });

  it('files wait for a user who is offline', async () => {
    const [alice, bob] = await friends();
    await bob.client.close();
    await alice.client.sendFile('bob', file, 'see this');
    await eventually(async () => {
      expect((await messagesOf(alice, 'bob'))[0]?.status).toBe('sent');
    });
    const again = await connect(await open('bob'));
    const { seq } = await messageWith(again, 'alice', 'see this');
    expect(await again.client.openFile(seq)).toEqual(content);
  });
});

describe('deleting', () => {
  it('for everyone removes the file here, there and on the server', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    await bob.client.openFile(seq);
    const [ours] = await messagesOf(alice, 'bob');
    await eventually(async () => {
      expect((await messagesOf(alice, 'bob'))[0]?.id).not.toBeNull();
    });
    await alice.client.deleteForAll('bob', ours?.seq ?? 0);
    await eventually(async () => {
      const [theirs] = await messagesOf(bob, 'alice');
      expect(theirs?.isDeleted).toBe(true);
      expect(theirs?.file).toBeUndefined();
      expect(await readStore('bob', 'files')).toEqual([]);
      expect(await readStore('alice', 'files')).toEqual([]);
      expect(readdirSync(filesPath)).toEqual([]);
      expect(await readStore('alice', 'removals')).toEqual([]);
    });
  });

  it('stops an upload, so that nobody ever hears of the file', async () => {
    const [alice, bob] = await friends();
    let wasAborted = false;
    const original = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (init?.method !== 'PUT') return original(input, init);
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          wasAborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });
    const { seq } = await alice.client.sendFile('bob', file, 'see this');
    await eventually(() => {
      expect(spy.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true);
    });
    await alice.client.deleteHere('bob', seq);
    spy.mockRestore();
    await alice.client.send('bob', 'after');
    await messageWith(bob, 'alice', 'after');
    expect(wasAborted).toBe(true);
    expect(await messagesOf(bob, 'alice')).toHaveLength(1);
    await eventually(async () => {
      expect(await readStore('alice', 'removals')).toEqual([]);
    });
    expect(await readStore('alice', 'files')).toEqual([]);
    expect(readdirSync(filesPath)).toEqual([]);
  });

  it('a chat deletes its files from this browser, but not from the server', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    await bob.client.openFile(seq);
    await bob.client.deleteConversation('alice');
    expect(await readStore('bob', 'files')).toEqual([]);
    expect(readdirSync(filesPath)).toHaveLength(1);
  });
});

describe('who gets a file', () => {
  it('a waiting file is not sent to someone who was blocked', async () => {
    const [alice, bob] = await friends();
    interceptFiles((method) =>
      method === 'PUT' ? Promise.reject(new TypeError('network')) : undefined,
    );
    await alice.client.sendFile('bob', file, 'secret');
    await alice.client.setBlocked('bob', true);
    expect((await messagesOf(alice, 'bob'))[0]).toMatchObject({
      status: 'failed',
      problem: 'blocked',
    });
    expect(await readStore('alice', 'uploads')).toEqual([]);
    expect(await messagesOf(bob, 'alice')).toEqual([]);
  });

  it('in a group every member opens the same file, and a removed member gets no later one', async () => {
    const [alice, bob, carol] = [await online('alice'), await online('bob'), await online('carol')];
    const chat = await groupOf(alice, bob, carol);
    await alice.client.sendFile(chat, file, 'for all');
    for (const user of [bob, carol]) {
      const { seq } = await messageWith(user, chat, 'for all');
      expect(await user.client.openFile(seq)).toEqual(content);
    }
    expect(readdirSync(filesPath)).toHaveLength(1);

    await alice.client.removeMember(chat, 'carol');
    await eventually(async () => {
      expect((await carol.client.group(chat))?.status).toBe('out');
    });
    const seenBefore = db.prepare('SELECT count(*) AS n FROM seen WHERE recipient = 3').get();
    await alice.client.sendFile(chat, file, 'without carol');
    await messageWith(bob, chat, 'without carol');
    await settled(alice, bob);
    // Not even an encrypted copy, so she cannot learn the token or the key.
    expect(db.prepare('SELECT count(*) AS n FROM seen WHERE recipient = 3').get()).toEqual(
      seenBefore,
    );
    expect((await messagesOf(carol, chat)).map(({ text }) => text)).toEqual(['for all']);
  });

  it('a member who was removed while a file was uploaded does not get it', async () => {
    const [alice, bob, carol] = [await online('alice'), await online('bob'), await online('carol')];
    const chat = await groupOf(alice, bob, carol);
    const spy = interceptFiles((method) =>
      method === 'PUT' ? Promise.reject(new TypeError('network')) : undefined,
    );
    await alice.client.sendFile(chat, file, 'late');
    await alice.client.removeMember(chat, 'carol');
    spy.mockRestore();
    await messageWith(bob, chat, 'late');
    await settled(alice, bob);
    expect(await messagesOf(carol, chat)).toEqual([]);
  });
});

describe('hostile references', () => {
  const token = Buffer.alloc(32, 1).toString('base64');
  const reference = { token, secret: token, hash: token, size: 5, name: 'a', kind: 'image' };

  itPlain('are not taken as files if anything needed is wrong', async () => {
    const [alice, bob] = await friends();
    const wrong = [
      { ...reference, token: '../../etc/passwd' },
      { ...reference, secret: 'short' },
      { ...reference, hash: undefined },
      { ...reference, size: -1 },
      { ...reference, size: 1e12 },
      { ...reference, size: '5' },
      { ...reference, kind: 'script' },
      { ...reference, name: 5 },
      null,
      'file',
    ];
    for (const one of wrong) await sendRaw(alice, 'bob', { type: 'file', text: '', file: one });
    await sendRaw(alice, 'bob', { type: 'file', text: 7, file: reference });
    await sendRaw(alice, 'bob', { type: 'text', text: 'x', expiresIn: 0 });
    await sendRaw(alice, 'bob', { type: 'text', text: 'x', expiresIn: 'soon' });
    await eventually(async () => {
      const all = await messagesOf(bob, 'alice');
      expect(all).toHaveLength(wrong.length + 3);
      expect(all.every(({ status }) => status === 'unsupported')).toBe(true);
    });
  });

  itPlain('lose decorations that are wrong, and signs that turn a name around', async () => {
    const [alice, bob] = await friends();
    const strange = {
      ...reference,
      name: 'photo\u202Egpj.exe',
      width: null,
      height: 5,
      duration: -5,
      waveform: [1, 2, 'x'],
      preview: Buffer.from('<svg onload="alert(1)">').toString('base64'),
      extra: 'field',
    };
    await sendRaw(alice, 'bob', { type: 'file', text: 'odd', file: strange });
    const { file: received } = await messageWith(bob, 'alice', 'odd');
    expect(received).toEqual({ ...reference, name: 'photo gpj.exe' });
  });

  itPlain('a file on this device that was changed is not opened', async () => {
    const [alice, bob] = await friends();
    const { seq } = await deliver(alice, bob);
    await bob.client.openFile(seq);
    const { openDB } = await import('idb');
    const raw = await openDB('e2ee-chat:bob');
    const [kept] = (await raw.getAll('files')) as { seq: number; data: Uint8Array }[];
    if (!kept) throw new Error('There is no file');
    kept.data[50] = (kept.data[50] ?? 0) ^ 1;
    await raw.put('files', kept);
    raw.close();
    await expect(bob.client.openFile(seq)).rejects.toMatchObject({ reason: 'damaged' });
  });
});

it('a backup keeps how to get a file, but not the file', async () => {
  const [alice, bob] = await friends();
  const { seq } = await deliver(alice, bob);
  await bob.client.openFile(seq);
  const { file: backup, code } = await bob.client.makeBackup(process.env['TEST_PASSPHRASE']);
  await bob.client.deleteConversation('alice');
  await bob.client.restoreBackup(backup, code);
  const restored = await messageWith(bob, 'alice', 'see this');
  expect(await readStore('bob', 'files')).toEqual([]);
  expect(await bob.client.openFile(restored.seq)).toEqual(content);
  rmSync(filesPath, { recursive: true });
  expect(await bob.client.openFile(restored.seq)).toEqual(content);
});
