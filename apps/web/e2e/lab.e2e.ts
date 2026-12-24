import { type Page, expect, test } from '@playwright/test';
import { check } from './helpers.ts';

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
  await expect(record).toContainText('the text has 24 bytes');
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
    for (const hash of ['attacks/malicious-server', 'protocol/key-agreement']) {
      await page.goto(`/lab.html#${hash}`);
      await page.getByRole('button', { name: 'Next step' }).click();
      await check(page, `the lab, ${hash}`);
    }
  });
}

test('on a phone, all three views are as wide as the screen allows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Its messages go to, from and past the server.
  for (const hash of ['attacks/replay', 'attacks/device-compromise', 'protocol/key-agreement']) {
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
      [...document.querySelectorAll(selector)].map((one) => Number(getComputedStyle(one).opacity));
    return {
      packet: middleOf('.packet'),
      cards: ['left', 'middle', 'right'].map((place) => middleOf(`.person.is-${place}`)),
      left: opacityOf('.is-left [data-changed]'),
      middle: opacityOf('.is-middle [data-changed]'),
      right: opacityOf('.is-right [data-changed]'),
      outcome: opacityOf('.outcome'),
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
  await expect(page.getByText('Step 4 of 4')).toBeVisible();
  await expect.poll(() => moving(page)).toBe(0);
  const done = await at(page, 0);
  expect(done.packet).toBeCloseTo(done.cards[2] ?? 0, 0);
  expect([done.left, done.middle, done.right, done.outcome]).toEqual([[1], [1], [1], [1]]);

  await page.getByRole('button', { name: 'Previous step' }).click();
  expect(await moving(page), 'back').toBe(0);
  await page.getByRole('button', { name: 'Next step' }).press('Enter');
  await expect(page.getByText('Step 4 of 4')).toBeVisible();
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
    await expect(buttons).toHaveCount(3);
    // A wide font, because not every computer has the usual one.
    await buttons.evaluateAll((all) => {
      for (const one of all) (one as HTMLElement).style.fontFamily = 'Verdana, sans-serif';
    });
    const first = await places();
    for (const step of [2, 3, 4]) {
      await buttons.last().click();
      expect(await places(), `step ${String(step)}`).toEqual(first);
    }
    await buttons.first().click();
    expect(await places(), 'while it plays').toEqual(first);
  }
});
