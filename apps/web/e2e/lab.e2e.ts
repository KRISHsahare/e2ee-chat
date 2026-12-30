import { type Locator, type Page, expect, test } from '@playwright/test';
import { PHONE, check, signUp } from './helpers.ts';

const requests: string[] = [];

test.beforeEach(async ({ page }) => {
  requests.length = 0;
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  page.on('websocket', (socket) => requests.push(socket.url()));
  // Any script error or security policy violation fails the test.
  page.on('pageerror', (error) => {
    throw error;
  });
  page.on('console', (message) => {
    if (message.type() === 'error') throw new Error(message.text());
  });
  await page.goto('/lab.html');
});

const demo = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test('what the server sees: the text is hidden, the metadata is not', async ({ page }) => {
  const lab = demo(page, 'What the server sees');
  await lab.getByLabel('Message from Alice to Bob').fill('Surprise party on Friday');
  await lab.getByRole('button', { name: 'Send' }).click();

  await expect(lab.getByTestId('plaintext')).toHaveText('Surprise party on Friday');
  const record = lab.getByTestId('record');
  await expect(record).toContainText('Visible: alice');
  await expect(record).toContainText('Visible: bob');
  await expect(record).toContainText('the text fits into 512 bytes');
  await expect(record).not.toContainText('Surprise');
  const hex = Buffer.from('Surprise').toString('hex');
  await expect(record).not.toContainText(hex);
});

test('tampering: one flipped bit makes decryption fail', async ({ page }) => {
  const lab = demo(page, 'Tampering');
  await expect(lab.getByRole('status')).toContainText('Dinner at seven');
  const bytes = lab.getByRole('button');
  for (const byte of [bytes.first(), bytes.last()]) {
    await byte.click();
    await expect(lab.getByRole('status')).toContainText('Decryption failed');
    await expect(lab.getByRole('status')).not.toContainText('Dinner');
    await byte.click();
    await expect(lab.getByRole('status')).toContainText('Dinner at seven');
  }
});

test('replay: the same message is accepted once and then rejected', async ({ page }) => {
  const lab = demo(page, 'Replay');
  await lab.getByRole('button', { name: 'Deliver the message' }).click();
  await expect(lab.getByRole('status')).toContainText('Please pay Carol 20 euros');
  for (const attempt of [2, 3]) {
    await lab.getByRole('button', { name: 'Deliver the same message again' }).click();
    await expect(lab.getByRole('status')).toContainText(`Rejected on attempt ${String(attempt)}`);
    await expect(lab.getByRole('status')).not.toContainText('Carol');
  }
});

test('man in the middle: plain Diffie-Hellman falls, safety numbers expose it', async ({
  page,
}) => {
  const lab = demo(page, 'Man in the middle');
  const secret = 'The door code is 4071';
  const numbers = () =>
    Promise.all(['Alice', 'Bob'].map((name) => lab.getByTestId(`number-${name}`).innerText()));

  await expect(lab.getByTestId('plain')).toContainText('The server reads\nNothing', {
    useInnerText: true,
  });
  const [alice, bob] = await numbers();
  expect(alice).toMatch(/^(\d{5}\s*){12}$/);
  expect(bob).toBe(alice);

  await lab.getByLabel('swaps in its own keys').check();
  await expect(lab.getByText('The attack worked, and nobody noticed')).toBeVisible();
  // The server reads the message in both cases, and Bob receives it as if nothing happened.
  for (const id of ['plain', 'checked']) {
    await expect(lab.getByTestId(id).getByText(secret)).toHaveCount(3);
  }
  await expect(lab.getByText('The numbers differ, so the attack is exposed')).toBeVisible();
  const [aliceAfter, bobAfter] = await numbers();
  expect(aliceAfter).not.toBe(bobAfter);

  await lab.getByLabel('passes on the real keys').check();
  await expect(lab.getByText('The numbers are the same')).toBeVisible();
});

test('key ratchet: every message has a new key, and a reply changes the others', async ({
  page,
}) => {
  const lab = demo(page, 'Key ratchet');
  const rows = lab.locator('tbody tr');
  await expect(rows).toHaveCount(1);
  for (const [index, name] of ['Alice', 'Bob', 'Bob', 'Alice'].entries()) {
    await lab.getByRole('button', { name: `${name} sends` }).click();
    await expect(rows).toHaveCount(index + 2);
  }
  const cells = await rows.evaluateAll((all) =>
    all.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)),
  );
  const column = (index: number) => cells.map((row) => row[index]);
  const [messageKeys, rootKeys, ratchetKeys] = [column(0), column(1), column(2)];
  for (const key of cells.flat()) expect(key).toMatch(/^[0-9a-f]{8}$/);
  expect(new Set(messageKeys).size).toBe(5);
  // Senders: Alice, Alice, Bob, Bob, Alice. These keys change only when the sender does.
  for (const keys of [rootKeys, ratchetKeys]) {
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).toBe(keys[3]);
    expect(new Set(keys).size).toBe(3);
  }
});

test('the lab contacts no API and stores nothing', async ({ page }) => {
  await demo(page, 'Replay').getByRole('button').click();
  await demo(page, 'Key ratchet').getByRole('button', { name: 'Bob sends' }).click();
  await demo(page, 'Man in the middle').getByLabel('swaps in its own keys').check();
  await expect(page.getByText('The numbers differ')).toBeVisible();

  expect(requests).toContain('/lab.html');
  expect(requests.filter((path) => !/^\/(lab\.html|favicon\.svg|assets\/.*)$/.test(path))).toEqual(
    [],
  );
  const stored = await page.evaluate(async () => [
    (await indexedDB.databases()).length,
    localStorage.length,
    sessionStorage.length,
  ]);
  expect(stored).toEqual([0, 0, 0]);
});

const ATTACKS = [
  'Man in the middle',
  'Replay',
  'Message tampering',
  'Message suppression',
  'Prekey exhaustion',
  'Device compromise',
  'Group membership',
  'Malicious server',
];

test('every attack is stopped with the protection, and works without it', async ({ page }) => {
  await page.getByRole('link', { name: 'Attacks' }).click();
  for (const name of ATTACKS) {
    await page.getByRole('link', { name, exact: true }).click();
    const attack = page.getByRole('article', { name, exact: true });
    for (const view of ['Sender', 'Attacker', 'Receiver']) {
      await expect(
        attack.locator('.person > .hint:first-of-type').filter({ hasText: view }),
      ).toHaveCount(1);
    }
    let blocked = 0;
    const next = attack.getByRole('button', { name: 'Next step' });
    while (await next.isVisible()) {
      await next.click();
      blocked += await attack.locator('.outcome.is-blocked').count();
    }
    expect(blocked, name).toBeGreaterThan(0);
    await expect(attack.getByRole('heading', { name: 'Technical explanation' })).toBeVisible();

    await attack.getByRole('radio').last().check();
    await expect(attack.getByText('Step 1 of')).toBeVisible();
    await attack.getByRole('list', { name: 'Steps' }).getByRole('button').last().click();
    await expect(attack.locator('.outcome.is-succeeded'), name).toBeVisible();
    // All seven points, and the last three only now.
    const summary = attack.getByRole('region', { name: 'The attack in short' });
    for (const point of [
      'What the attacker wants',
      'What the attacker does',
      'What should stop it',
      'What really happened',
      'What the attacker saw',
      'What stayed protected',
    ])
      await expect(summary.getByRole('term').filter({ hasText: point }), name).toBeVisible();
    await expect(summary.getByText(/^Worked: /).first()).toBeVisible();
    await expect(attack.getByRole('heading', { name: 'What it does not solve' })).toBeVisible();
    await attack.getByRole('button', { name: 'Restart' }).click();
    await expect(summary.getByRole('term')).toHaveCount(3);
    await expect(summary.getByText('at the last step')).toBeVisible();
  }
  expect(requests.filter((path) => !/^\/(lab\.html|favicon\.svg|assets\/.*)$/.test(path))).toEqual(
    [],
  );
});

test('the protocol can be followed step by step, and back', async ({ page }) => {
  await page.goto('/lab.html#protocol/ratchet');
  const topic = page.getByRole('article', { name: 'Ratchet state' });
  await expect(topic.getByText('Step 1 of 5')).toBeVisible();
  await topic.getByRole('button', { name: 'Next step' }).click();
  await expect(topic.getByRole('heading', { name: 'Alice writes', exact: true })).toBeVisible();
  await expect(topic.getByRole('region', { name: 'Bob’s view' })).toContainText('New');
  await topic.getByRole('button', { name: 'Previous step' }).click();
  await expect(topic.getByText('Step 1 of 5')).toBeVisible();

  await page.getByRole('link', { name: 'Device linking' }).click();
  await expect(page.getByRole('heading', { name: 'Device linking' })).toBeFocused();
  await expect(page.getByText('AEGIS does not have this')).toBeVisible();
  await page.getByRole('link', { name: 'Experiments' }).click();
  await expect(demo(page, 'Replay')).toBeVisible();
});

for (const [name, size] of [
  ['wide', { width: 1280, height: 800 }],
  ['a phone', { width: 320, height: 640 }],
] as const) {
  test(`the simulations are accessible on ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    for (const hash of [
      'attacks/malicious-server',
      'attacks/device-compromise',
      'protocol/forward-secrecy',
      'protocol/device-removal',
      'protocol/key-agreement',
      'key-log/refused',
    ]) {
      await page.goto(`/lab.html#${hash}`);
      await page.getByRole('button', { name: 'Next step' }).click();
      await check(page, `the lab, ${hash}`);
    }
  });
}

test('on a phone, all three views are as wide as the screen allows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Its messages go to, from and past the server.
  for (const hash of [
    'attacks/replay',
    'attacks/device-compromise',
    'protocol/forward-secrecy',
    'protocol/key-agreement',
  ]) {
    await page.goto(`/lab.html#${hash}`);
    const steps = page.getByRole('list', { name: 'Steps' }).getByRole('button');
    await expect(steps.first()).toBeVisible();
    for (const step of await steps.all()) {
      await step.click();
      const missing = await page.locator('.stage').evaluate((stage) =>
        Array.from(stage.children, (child) => stage.clientWidth - child.clientWidth).filter(
          (difference) => difference > 2, // The borders
        ),
      );
      expect(missing, `${hash}, ${(await step.textContent()) ?? ''}`).toEqual([]);
    }
  }
});

test('all ten key log scenarios run to their end, marked as a simulation', async ({ page }) => {
  await page.getByRole('link', { name: 'Key log' }).click();
  const list = page.getByRole('navigation', { name: 'A log of keys, step by step' });
  await expect(list.getByRole('link')).toHaveCount(10);
  for (const link of await list.getByRole('link').all()) {
    await link.click();
    const one = page.getByRole('article');
    await expect(one.getByText('AEGIS has no key log')).toBeVisible();
    await expect(one.getByText('a simulation', { exact: false }).first()).toBeVisible();
    await one.getByRole('list', { name: 'Steps' }).getByRole('button').last().click();
    await expect(one.locator('.outcome')).toBeVisible();
    await expect(
      one.getByRole('img', { name: /^Tree over \d entries with the root/ }),
    ).not.toHaveCount(0);
    await expect(one.getByRole('term').filter({ hasText: 'What can this' })).toBeVisible();
  }
  expect(requests.filter((path) => !/^\/(lab\.html|favicon\.svg|assets\/.*)$/.test(path))).toEqual(
    [],
  );
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
});

test('a key log scenario can be followed with the keyboard, restarted, and read in detail', async ({
  page,
}) => {
  await page.goto('/lab.html#key-log/compare-roots');
  const one = page.getByRole('article', { name: 'Comparing tree roots' });
  const restart = one.getByRole('button', { name: 'Restart' });
  await expect(restart).toBeDisabled();
  await one.getByRole('button', { name: 'Show proof details' }).press('Enter');
  const roots = one.getByRole('definition').filter({ hasText: /^[0-9a-f]{64}$/ });
  await expect(roots).toHaveCount(2);
  const [first, second] = await roots.allTextContents();
  expect(first).not.toBe(second);

  const next = one.getByRole('button', { name: 'Next step' });
  await next.press('Enter');
  await expect(one.getByText('Step 2 of 3, a simulation')).toBeVisible();
  // They stay open while going on.
  await expect(one.getByRole('button', { name: 'Hide proof details' })).toBeVisible();
  await restart.press('Enter');
  await expect(one.getByText('Step 1 of 3')).toBeVisible();
  await next.press('Enter');
  await next.press('Enter');
  await expect(one.getByText('Same root for 4 entries: Failed')).toBeVisible();
  await expect(one.getByText('The two roots prove that the server lied')).toBeVisible();
  await one.getByRole('button', { name: 'Previous step' }).press('Enter');
  await expect(one.getByText('Step 2 of 3')).toBeVisible();
  await one.getByRole('button', { name: 'Play' }).click();
  await one.getByRole('button', { name: 'Pause' }).click();
  await expect(one.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('the result of a check appears only after the answer has arrived', async ({ page }) => {
  await page.goto('/lab.html#key-log/changed-key');
  await page.getByRole('button', { name: /^Step 3/ }).click();
  await page.getByRole('button', { name: 'Next step' }).click();
  const opacity = async (time: number) => {
    await at(page, time);
    return page.locator('.log-checks').evaluate((one) => Number(getComputedStyle(one).opacity));
  };
  expect(await opacity(600)).toBe(0);
  expect(await opacity(5000)).toBe(1);
});

test('a deleted key is not crossed out, as if it were still there', async ({ page }) => {
  await page.goto('/lab.html#attacks/replay');
  await page.getByRole('button', { name: 'Next step' }).click();
  const deleted = page.getByRole('region', { name: 'Bob’s view' }).getByText('Deleted');
  await expect(deleted).toHaveCount(1);
  await expect(deleted).toHaveCSS('text-decoration-line', 'none');
});

/** Stops everything that moves in the player at a time after its start, and says how it looks. */
const at = (page: Page, time: number) =>
  page.evaluate((ms) => {
    for (const one of document.getAnimations()) {
      one.pause();
      one.currentTime = ms;
    }
    const middleOf = (selector: string) => {
      const { left, width } = document.querySelector(selector)?.getBoundingClientRect() ?? {
        left: NaN,
        width: 0,
      };
      return left + width / 2;
    };
    const opacityOf = (selector: string) =>
      [...document.querySelectorAll(selector)].map((one) => {
        // In a row that was there before, only the new value appears.
        const parts = [one, ...one.querySelectorAll('dd > span')];
        return Math.min(...parts.map((part) => Number(getComputedStyle(part).opacity)));
      });
    const packets = [...document.querySelectorAll('.packet')].map((one) => {
      const { left, width } = one.getBoundingClientRect();
      return { at: left + width / 2, opacity: Number(getComputedStyle(one).opacity) };
    });
    return {
      packet: packets.at(-1)?.at ?? NaN,
      packets,
      cards: ['left', 'middle', 'right'].map((place) => middleOf(`.person.is-${place}`)),
      left: opacityOf('.is-left [data-changed]'),
      middle: opacityOf('.is-middle [data-changed]'),
      right: opacityOf('.is-right [data-changed]'),
      outcome: opacityOf('.outcome'),
      finished: opacityOf('.finished'),
    };
  }, time);
/** Without the buttons, which answer a press with a transition. */
const moving = (page: Page) =>
  page.evaluate(
    () => document.getAnimations().filter((one) => !(one instanceof CSSTransition)).length,
  );

test('a step shows the cause, then the way, then the effect', async ({ page }) => {
  await page.goto('/lab.html#attacks/device-compromise');
  const next = page.getByRole('button', { name: 'Next step' });
  await expect(next).toBeVisible();
  expect(await moving(page), 'when the page opens').toBe(0);

  // From Alice, past the thief, to Bob.
  await page.getByRole('button', { name: /^Step 2/ }).click();
  await next.click();
  const start = await at(page, 180);
  expect(start.packet).toBeCloseTo(start.cards[0] ?? 0, 0);
  expect([start.left, start.middle, start.right, start.outcome]).toEqual([[1], [0], [0], [0]]);
  const stop = await at(page, 180 + 700 + 240);
  expect(stop.packet).toBeCloseTo(stop.cards[1] ?? 0, 0);
  expect([stop.middle, stop.right, stop.outcome]).toEqual([[1], [0], [0]]);
  const end = await at(page, 180 + 700 + 250 + 700 + 180);
  expect(end.packet).toBeCloseTo(end.cards[2] ?? 0, 0);
  expect([end.right, end.outcome]).toEqual([[1], [0]]);

  // The next press does not wait, and nothing stays hidden.
  await next.click();
  await next.click();
  await expect(page.getByText('Step 5 of 7')).toBeVisible();
  await expect.poll(() => moving(page), { timeout: 10_000 }).toBe(0);
  const done = await at(page, 0);
  expect(done.packet).toBeCloseTo(done.cards[2] ?? 0, 0);
  expect([done.left, done.middle, done.right, done.outcome]).toEqual([[1, 1], [1], [1, 1], [1]]);

  await page.getByRole('button', { name: 'Previous step' }).click();
  expect(await moving(page), 'back').toBe(0);
  await page.getByRole('button', { name: 'Next step' }).press('Enter');
  await expect(page.getByText('Step 5 of 7')).toBeVisible();
  expect(await moving(page), 'with the keyboard').toBe(0);
});

test('what answers a message comes after it, also on the card of the sender', async ({ page }) => {
  await page.goto('/lab.html#protocol/encryption');
  await page.getByRole('button', { name: /^Step 4/ }).click();
  await page.getByRole('button', { name: 'Next step' }).click();
  // The tag is checked first. The server deletes its copy only when Bob has confirmed.
  const checked = await at(page, 700 + 180);
  expect(checked.right[0]).toBe(1);
  expect(checked.right[2]).toBe(0);
  expect(checked.middle).toEqual([0]);
});

test('an answer arrives before the next message leaves', async ({ page }) => {
  await page.goto('/lab.html#attacks/device-compromise');
  await page.getByRole('button', { name: /^Step 3/ }).click();
  // The one below them moves down when they get longer.
  const cards = () =>
    page
      .locator('.person:not(.is-below)')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top + scrollY));
  const places = await cards();
  await page.getByRole('button', { name: 'Next step' }).click();
  expect(await cards(), 'the second message has its place already').toEqual(places);
  const [alice = 0, , bob = 0] = (await at(page, 0)).cards;
  const trip = 700 + 250 + 700;

  // Bob writes his answer, and it goes to Alice. Her next message is not there yet.
  const start = await at(page, 180);
  expect(start.right).toEqual([1, 0]);
  expect(start.left).toEqual([0, 0]);
  expect(start.packets[0]?.at).toBeCloseTo(bob, 0);
  expect(start.packets.map(({ opacity }) => opacity)).toEqual([1, 0]);
  // Alice reads it, and then writes. The thief gets a copy on the way.
  const answered = 180 + trip;
  const middle = await at(page, answered + 300);
  expect(middle.packets[0]?.at).toBeCloseTo(alice, 0);
  expect(middle.packets[1]?.at).toBeCloseTo(alice, 0);
  expect([middle.left, middle.middle, middle.right]).toEqual([[1, 1], [0], [1, 0]]);
  const end = await at(page, answered + 300 + trip + 180);
  expect(end.packets[1]?.at).toBeCloseTo(bob, 0);
  expect([end.middle, end.right]).toEqual([[1], [1, 1]]);

  // In words, for everyone who does not see it move.
  await expect(page.locator('.move').first()).toHaveText(/^Bob to Alice: Answer/);
  await expect(page.locator('.move').last()).toHaveText(/^Alice to Bob: Encrypted/);
});

test('on phones, two messages of a step follow each other too', async ({ browser }) => {
  const page = await (await browser.newContext(PHONE)).newPage();
  await page.goto('/lab.html#attacks/device-compromise');
  await page.getByRole('button', { name: /^Step 3/ }).tap();
  await page.getByRole('button', { name: 'Next step' }).tap();
  const start = await at(page, 180);
  expect(start.packets.map(({ opacity }) => opacity)).toEqual([0, 0]);
  const first = await at(page, 180 + 180);
  expect(first.packets.map(({ opacity }) => opacity)).toEqual([1, 0]);
  const end = await at(page, 3000);
  expect(end.packets.map(({ opacity }) => opacity)).toEqual([1, 1]);
  await check(page, 'two messages on a phone');
});

test('a simulation counts as watched when its end was shown', async ({ page }) => {
  await page.goto('/lab.html#attacks/replay');
  const next = page.getByRole('button', { name: 'Next step' });
  await next.click();
  await next.click();
  await page.evaluate(() => {
    for (const one of document.getAnimations()) one.pause();
  });
  await expect(page.getByText('Step 3 of 3')).toBeVisible();
  await expect(page.locator('.watched')).toHaveCount(0);
  await page.evaluate(() => {
    for (const one of document.getAnimations()) one.finish();
  });
  await expect(page.locator('.watched')).toHaveCount(1);
});

test('play leaves time to read everything that is new, also on the cards', async ({ page }) => {
  await page.goto('/lab.html#attacks/device-compromise');
  await page.getByRole('button', { name: /^Step 4/ }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  const { duration, words, end } = await page.evaluate(() => {
    const count = (selector: string) =>
      [...document.querySelectorAll(selector)]
        .map((one) => one.textContent.trim().split(/\s+/).length)
        .reduce((sum, one) => sum + one, 0);
    const times = document
      .getAnimations()
      .filter((one) => !(one instanceof CSSTransition))
      .map(({ effect }) => ({
        end: Number(effect?.getComputedTiming().endTime),
        isReading: effect instanceof KeyframeEffect && effect.getKeyframes().length === 0,
      }));
    return {
      duration: times.find(({ isReading }) => isReading)?.end ?? 0,
      words: count('.caption') + count('[data-changed]') + count('.outcome'),
      end: Math.max(...times.filter(({ isReading }) => !isReading).map((one) => one.end)),
    };
  });
  expect(words).toBeGreaterThan(20);
  expect(duration).toBeGreaterThanOrEqual(Math.max(end, words * 300));
});

test('the end is only announced after the result', async ({ page }) => {
  await page.goto('/lab.html#attacks/replay');
  const next = page.getByRole('button', { name: 'Next step' });
  await next.click();
  await next.click();
  const outcomeStarts = await page
    .locator('.outcome')
    .evaluate((one) => Number(one.getAnimations()[0]?.effect?.getTiming().delay));
  expect(outcomeStarts).toBeGreaterThan(500);
  const before = await at(page, outcomeStarts);
  expect([before.outcome, before.finished]).toEqual([[0], [0]]);
  const between = await at(page, outcomeStarts + 100);
  expect(between.outcome[0]).toBeGreaterThan(0);
  expect(between.finished).toEqual([0]);
  const after = await at(page, outcomeStarts + 400);
  expect([after.outcome, after.finished]).toEqual([[1], [1]]);
});

test('small buttons answer a press like those of the app', async ({ page }) => {
  const scale = async (button: Locator) => {
    await button.hover();
    await page.mouse.down();
    await page.waitForTimeout(200);
    const found = await button.evaluate((one) => getComputedStyle(one).transform);
    await page.mouse.up();
    return found;
  };
  await page.goto('/lab.html');
  expect(await scale(page.locator('.byte-grid button').first())).toBe(
    'matrix(0.95, 0, 0, 0.95, 0, 0)',
  );
  await page.goto('/lab.html#attacks/replay');
  expect(await scale(page.locator('.progress .step-number').first())).toBe(
    'matrix(0.95, 0, 0, 0.95, 0, 0)',
  );
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`play goes through all steps, and can be paused, with ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto('/lab.html#attacks/replay');
    await page.getByRole('button', { name: 'Play' }).click();
    const pause = page.getByRole('button', { name: 'Pause' });
    await pause.click();
    const times = () =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter((one) => !(one instanceof CSSTransition))
          .map(({ currentTime }) => currentTime),
      );
    // The browser stops them in the next frame.
    await page.evaluate(() => Promise.all(document.getAnimations().map(({ ready }) => ready)));
    const stopped = await times();
    if (reducedMotion === 'reduce') expect(stopped, 'only the time to read').toHaveLength(1);
    else expect(stopped.length).toBeGreaterThan(1);
    await page.waitForTimeout(200);
    expect(await times()).toEqual(stopped);

    await page.getByRole('button', { name: 'Play' }).click();
    for (const step of [1, 2, 3]) {
      await expect(page.getByText(`Step ${String(step)} of 3`)).toBeVisible();
      await expect(pause).toBeVisible();
      await page.evaluate(() => {
        for (const one of document.getAnimations()) one.finish();
      });
    }
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    await expect(page.getByText('Step 3 of 3')).toBeVisible();
    expect(await moving(page)).toBe(0);
  });
}

test('the buttons of the player stay where they are', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/lab.html#attacks/suppression');
    const buttons = page.locator('.player-controls > .button');
    const places = () =>
      buttons.evaluateAll((all) =>
        all.map((one) => {
          // The place in the layout: a pressed button is a little smaller for a moment.
          const { offsetLeft, offsetTop } = one as HTMLElement;
          return [offsetLeft, offsetTop];
        }),
      );
    await expect(buttons).toHaveCount(4);
    // A wide font, because not every computer has the usual one.
    await buttons.evaluateAll((all) => {
      for (const one of all) (one as HTMLElement).style.fontFamily = 'Verdana, sans-serif';
    });
    const first = await places();
    for (const step of [2, 3, 4]) {
      await buttons.nth(2).click();
      expect(await places(), `step ${String(step)}`).toEqual(first);
    }
    await buttons.first().click();
    expect(await places(), 'while it plays').toEqual(first);
  }
});

/** Everything that a simulation says about its result, without what only moves. */
const said = (page: Page) =>
  page
    .getByRole('article')
    .evaluate((one) =>
      ['.caption', '.stage', '.outcome', '.summary'].map(
        (part) => one.querySelector(part)?.textContent ?? '',
      ),
    );
const stepButtons = (page: Page) => page.getByRole('list', { name: 'Steps' }).getByRole('button');

for (const [tab, count] of [
  ['attacks', 8],
  ['protocol', 10],
  ['key-log', 10],
] as const) {
  test(`every simulation runs through all its steps, alone: ${tab}`, async ({ page }) => {
    // WebKit on Windows needs up to 3 seconds for each, because every encryption waits for a tick.
    test.setTimeout(90_000);
    await page.goto(`/lab.html#${tab}`);
    const links = page.locator('.collection-list').getByRole('link');
    await expect(links).toHaveCount(count);
    const names = await links.evaluateAll((all) => all.map((one) => one.getAttribute('href')));
    for (const hash of names) {
      // Loaded again, so nothing is left from the one before. Not by way of about:blank: after that,
      // WebKit starts each load twice, and on GitHub the second start sometimes never came.
      await page.goto(`/lab.html${hash ?? ''}`);
      await page.reload();
      // Counting does not wait, and the steps are only there after the simulation has run.
      await expect(stepButtons(page).first()).toBeVisible({ timeout: 15_000 });
      const total = await stepButtons(page).count();
      expect(total, hash ?? '').toBeGreaterThan(2);
      for (let step = 1; step <= total; step++) {
        await expect(page.getByText(`Step ${String(step)} of ${String(total)}`)).toBeVisible();
        await expect(page.locator('.caption h3')).not.toBeEmpty();
        if (step < total)
          await page.getByRole('button', { name: 'Next step', exact: true }).press('Enter');
      }
      await expect(page.getByText('That was the last step.')).toBeVisible();
      await expect(page.locator('.watched')).toHaveCount(1);
      await expect(page.getByText(`1 of ${String(count)} watched`)).toBeVisible();
    }
  });
}

test('how it is played cannot change what comes out', async ({ page }) => {
  for (const hash of ['attacks/device-compromise', 'protocol/forward-secrecy']) {
    await page.goto(`/lab.html#${hash}`);
    const steps = stepButtons(page);
    await expect(steps.first()).toBeVisible();
    const total = await steps.count();
    // Without any motion first. The keys are new in every run, so this has to be the same run.
    const expected: string[][] = [];
    for (let index = 0; index < total; index++) {
      await steps.nth(index).press('Enter');
      expected.push(await said(page));
    }
    const restart = page.getByRole('button', { name: 'Restart' });
    const next = page.getByRole('button', { name: 'Next step', exact: true });
    // In the middle of the motion.
    await restart.click();
    for (let index = 1; index < total; index++) {
      await next.click();
      expect(await said(page), `${hash}, moving, ${String(index)}`).toEqual(expected[index]);
    }
    // Faster than anything can finish.
    await restart.click();
    await next.evaluate(async (one: HTMLElement) => {
      for (const wait of [0, 0, 0]) {
        one.click();
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    });
    expect(await said(page), 'three at once').toEqual(expected[3]);
    // By itself, at another speed, paused and stopped halfway.
    await restart.click();
    await page.getByLabel('Speed').selectOption('2');
    await page.getByRole('button', { name: 'Play' }).click();
    for (let index = 0; index < total; index++) {
      await expect(page.getByText(`Step ${String(index + 1)} of`)).toBeVisible();
      expect(await said(page), `${hash}, playing, ${String(index)}`).toEqual(expected[index]);
      if (index === 1) {
        await page.getByRole('button', { name: 'Pause' }).click();
        expect(await said(page), 'paused').toEqual(expected[index]);
        await page.getByRole('button', { name: 'Play' }).click();
      }
      await page.evaluate(() => {
        for (const one of document.getAnimations()) one.finish();
      });
    }
    await restart.click();
    expect(await said(page), 'after a restart').toEqual(expected[0]);
    expect(await moving(page)).toBe(0);
  }
});

test('the arrow keys go through the steps, and the focus is never lost', async ({ page }) => {
  await page.goto('/lab.html#attacks/replay');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const step = (number: number) => page.getByText(`Step ${String(number)} of 3`);
  await button('Next step').focus();
  await page.keyboard.press('ArrowRight');
  await expect(step(2)).toBeVisible();
  await page.keyboard.press('End');
  await expect(step(3)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(step(3), 'not from the last to the first').toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(step(2)).toBeVisible();
  expect(await moving(page), 'with the keyboard').toBe(0);

  // These switch themselves off when they are pressed.
  for (const name of ['Previous step', 'Restart']) {
    await stepButtons(page).nth(1).click();
    await button(name).focus();
    await page.keyboard.press('Enter');
    await expect(step(1)).toBeVisible();
    await expect(button(name)).toBeDisabled();
    await expect(button(name)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(step(1)).toBeVisible();
  }
  // In the row of steps, the focus goes along.
  await stepButtons(page).first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(stepButtons(page).nth(1)).toBeFocused();
  // Elsewhere the keys keep their meaning.
  await page.getByRole('radio').first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio').last()).toBeChecked();
  await page.getByLabel('Speed').focus();
  await page.keyboard.press('End');
  await expect(step(1)).toBeVisible();
});

test('the speed changes how long it takes, also while it plays', async ({ page }) => {
  await page.goto('/lab.html#attacks/replay');
  const rates = () =>
    page.evaluate(() => [
      ...new Set(
        document
          .getAnimations()
          .filter((one) => !(one instanceof CSSTransition))
          .map(({ playbackRate }) => playbackRate),
      ),
    ]);
  await page.getByLabel('Speed').selectOption('0.5');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(rates).toEqual([0.5]);
  await page.getByLabel('Speed').selectOption('2');
  await expect.poll(rates).toEqual([2]);
  // It stays for the next simulation.
  await page.getByRole('link', { name: 'Message tampering' }).click();
  await expect(page.getByLabel('Speed')).toHaveValue('2');
  // Pressed and read in one go, because a fast step can be over before a second question arrives.
  const next = page.getByRole('button', { name: 'Next step', exact: true });
  const rate = await next.evaluate(async (button: HTMLElement) => {
    // With the keyboard, which has no "detail", nothing moves.
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    const find = () => document.getAnimations().filter((one) => !(one instanceof CSSTransition));
    let running = find();
    for (let frame = 0; frame < 60 && running.length === 0; frame++) {
      await new Promise(requestAnimationFrame);
      running = find();
    }
    return [...new Set(running.map(({ playbackRate }) => playbackRate))];
  });
  expect(rate).toEqual([2]);
});

test('if the keys cannot be made, it says so and can be tried again', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/lab.html');
  await expect(page.getByRole('link', { name: 'Attacks' })).toBeVisible();
  await page.evaluate(() => {
    const maker = SubtleCrypto.prototype as unknown as { generateKey: () => Promise<unknown> };
    const real = maker.generateKey;
    maker.generateKey = () => Promise.reject(new Error('No keys today'));
    Object.assign(window, {
      repair: () => {
        maker.generateKey = real;
      },
    });
  });
  await page.getByRole('link', { name: 'Attacks' }).click();
  await expect(page.getByRole('alert')).toContainText('stopped with an error');
  await expect(page.locator('.outcome')).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { repair: () => void }).repair();
  });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Step 1 of')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Man in the middle' })).toBeFocused();
});

test('if the lab itself cannot start, the page is not empty', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.addInitScript(() => {
    const maker = SubtleCrypto.prototype as unknown as { generateKey: () => Promise<unknown> };
    maker.generateKey = () => Promise.reject(new Error('No keys today'));
  });
  await page.goto('/lab.html');
  await expect(page.getByRole('alert')).toContainText('could not start');
});

test('on a phone, the buttons stay in reach, and a new step begins at its beginning', async ({
  browser,
}) => {
  const page = await (await browser.newContext(PHONE)).newPage();
  await page.goto('/lab.html#attacks/device-compromise');
  const next = page.getByRole('button', { name: 'Next step', exact: true });
  await next.tap();
  await page.getByRole('region', { name: 'Server’s view' }).scrollIntoViewIfNeeded();
  await expect(next).toBeInViewport();
  await next.tap();
  await expect(page.getByText('Step 3 of 7')).toBeInViewport();
  // Not below the bar with the buttons.
  const [bar, caption] = await Promise.all(
    ['.player-controls', '.caption'].map((part) => page.locator(part).boundingBox()),
  );
  expect(caption?.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0) - 1);
  expect(bar?.height, 'room for the content').toBeLessThan(200);
  // In the layout: a pressed button is a little smaller for a moment.
  const heights = await page
    .locator('.player-controls :is(button, select)')
    .evaluateAll((all) => all.map((one) => (one as HTMLElement).offsetHeight));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
});

test('a real account in the same browser is neither read nor changed', async ({ browser }) => {
  const user = await signUp(browser, 'labvisitor');
  /** Every row of every table, without the keys themselves, which nobody can export. */
  const everything = () =>
    user.evaluate(async () => {
      const found: string[] = [];
      for (const { name = '', version } of await indexedDB.databases()) {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onsuccess = () => {
            resolve(request.result);
          };
          request.onerror = () => {
            reject(new Error('Cannot open'));
          };
        });
        for (const store of database.objectStoreNames) {
          const rows = await new Promise<unknown[]>((resolve) => {
            const request = database.transaction(store).objectStore(store).getAll();
            request.onsuccess = () => {
              resolve(request.result as unknown[]);
            };
          });
          found.push(`${name} ${String(version)} ${store} ${JSON.stringify(rows)}`);
        }
        database.close();
      }
      return [...found, JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
    });
  // Without the app, which would go on working while we look.
  const context = user.context();
  await user.goto('/lab.html');
  const before = await everything();
  expect(before.join(' ')).toContain('labvisitor');

  const asked: string[] = [];
  user.on('request', (request) => asked.push(new URL(request.url()).pathname));
  user.on('websocket', (socket) => asked.push(socket.url()));
  await context.addInitScript(() => {
    const factory = IDBFactory.prototype as unknown as { open: (...all: unknown[]) => unknown };
    const { open } = factory;
    factory.open = function (...all) {
      Object.assign(window, { opened: true });
      return open.apply(this, all);
    };
  });
  for (const hash of ['attacks', 'protocol', 'key-log']) {
    await user.goto('about:blank');
    await user.goto(`/lab.html#${hash}`);
    for (const link of await user.locator('.collection-list').getByRole('link').all()) {
      await link.click();
      await stepButtons(user).last().click();
      await expect(user.getByText('That was the last step.')).toBeVisible();
      await expect(user.getByRole('article')).not.toContainText('labvisitor');
    }
    expect(await user.evaluate(() => 'opened' in window), hash).toBe(false);
  }
  expect(asked.filter((path) => !/^\/(lab\.html|favicon\.svg|assets\/.*)$/.test(path))).toEqual([]);
  expect(await everything()).toEqual(before);
});
