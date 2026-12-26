/**
 * Voice and video calls between real browser windows, through a small relay on this computer. The
 * microphone beeps and the camera shows a test picture. WebKit is left out: its builds for tests cannot
 * call, so the app offers no calls there.
 */
import { createSocket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { type Browser, type Page, expect, test } from '@playwright/test';
import { CALLS_ENV, OTHER_RELAY, RELAY } from '../playwright.config.ts';
import { PHONE, befriend, check, isChrome, openChat, send, signUp } from './helpers.ts';
import { TestRelay } from './relay.ts';

const ADDRESS = `http://localhost:${CALLS_ENV.SERVER_PORT}`;
const isFirefox = process.env['TEST_BROWSER'] === 'firefox';
test.skip(!isChrome && !isFirefox, 'This WebKit cannot call');
/** Some tests break the relay or read what it passes on, which only works with our own. */
const needsOurRelay = () => {
  test.skip(OTHER_RELAY !== undefined, 'Needs the relay of the tests');
};
test.describe.configure({ mode: 'default' });
test.use({
  baseURL: ADDRESS,
  actionTimeout: 10_000,
  // Both need to be told that a relay on the same computer is allowed.
  launchOptions: isFirefox
    ? {
        firefoxUserPrefs: {
          'media.navigator.streams.fake': true,
          // Without a stored permission, Firefox only uses the address of the default network.
          'permissions.default.microphone': 1,
          'permissions.default.camera': 1,
          'media.peerconnection.ice.loopback': true,
        },
      }
    : { args: ['--use-fake-device-for-media-stream', '--allow-loopback-in-peer-connection'] },
});
test.setTimeout(60_000);

let relay: TestRelay;
test.beforeAll(async () => {
  relay = await TestRelay.start(RELAY.port, RELAY.secret);
});
test.afterAll(() => {
  relay.stop();
});
test.beforeEach(() => {
  relay.isDown = false;
});
test.afterEach(async ({ browser }) => {
  // The pretend camera of Chrome can stop for good when a window is closed while it is on.
  const pages = browser.contexts().flatMap((context) => context.pages());
  await Promise.all(
    pages.map((page) =>
      page.evaluate(() =>
        (globalThis as Partial<Window>).opened?.forEach((track) => {
          track.stop();
        }),
      ),
    ),
  );
  await Promise.all(browser.contexts().map((context) => context.close()));
});

type Window = typeof globalThis & {
  opened: MediaStreamTrack[];
  missing?: string | undefined;
  connections: RTCPeerConnection[];
};

/** Signs up, and remembers every microphone, camera and connection that the page opens. */
async function join(
  browser: Browser,
  name: string,
  options: { permissions?: string[] } & typeof PHONE = {},
): Promise<Page> {
  const page = await signUp(browser, name, {
    ...(isFirefox ? {} : { permissions: ['microphone', 'camera'] }),
    ...options,
  });
  await page.addInitScript(remember);
  await page.evaluate(remember);
  return page;
}

function remember(): void {
  const page = globalThis as Window;
  page.opened = [];
  page.connections = [];
  page.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(options?: RTCConfiguration) {
      super(options);
      page.connections.push(this);
    }
  };
  const devices = navigator.mediaDevices;
  const open = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (wanted) => {
    if (wanted && page.missing && page.missing in wanted)
      throw new DOMException('', 'NotFoundError');
    const stream = await open(wanted);
    page.opened.push(...stream.getTracks());
    return stream;
  };
}

const live = (page: Page) =>
  page.evaluate(() =>
    (globalThis as Window).opened
      .filter(({ readyState }) => readyState === 'live')
      .map(({ kind }) => kind),
  );
const call = (page: Page) => page.locator('dialog.call');
const state = (page: Page) => call(page).locator('.call-head [role=status]');
const press = (page: Page, name: string) =>
  call(page).getByRole('button', { name, exact: true }).click();

/** How loud the other side is, over about a second. The beep comes twice in that time. */
const loudness = (page: Page) => (isFirefox ? receivedLoudness(page) : playedLoudness(page));

/**
 * Without a sound card, as on GitHub, Firefox never starts an AudioContext. So this asks the connection.
 * It keeps its last level when the other side is lost, so only a time with new packets counts.
 */
const receivedLoudness = (page: Page) =>
  page.evaluate(async () => {
    const connection = (globalThis as Window).connections.at(-1);
    const look = async () => {
      for (const one of (await connection?.getStats())?.values() ?? []) {
        const stats = one as RTCInboundRtpStreamStats;
        if (stats.type === 'inbound-rtp' && stats.kind === 'audio') return stats;
      }
      return undefined;
    };
    const before = (await look())?.packetsReceived ?? 0;
    let loudest = 0;
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      loudest = Math.max(loudest, (await look())?.audioLevel ?? 0);
    }
    return ((await look())?.packetsReceived ?? 0) > before ? loudest : 0;
  });

const playedLoudness = (page: Page) =>
  page.evaluate(async () => {
    const stream = document.querySelector('audio')?.srcObject;
    if (!(stream instanceof MediaStream)) return -1;
    const audio = new AudioContext();
    const analyser = new AnalyserNode(audio);
    audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let loudest = 0;
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      analyser.getFloatTimeDomainData(samples);
      loudest = Math.max(loudest, ...samples.map(Math.abs));
    }
    await audio.close();
    return loudest;
  });

/** The newest line in the chat. */
const lastLine = (page: Page) => page.locator('.event').last();

async function pair(browser: Browser, a: string, b: string, options = {}): Promise<[Page, Page]> {
  const pages = await Promise.all([join(browser, a, options), join(browser, b)]);
  await befriend(...pages, [a, b]);
  return pages;
}

async function talk(alice: Page, bob: Page, media: 'Voice call' | 'Video call'): Promise<void> {
  await alice.getByRole('button', { name: media }).click();
  await press(bob, 'Accept');
  for (const page of [alice, bob]) await expect(state(page)).toHaveText('Connected');
}

test('two people talk, hear each other, and nothing keeps listening afterwards', async ({
  browser,
}) => {
  const [alice, bob] = await pair(browser, 'call_ann', 'call_bob');
  relay.packets.length = 0;
  await alice.getByRole('button', { name: 'Voice call' }).click();
  await expect(state(alice)).toHaveText('Ringing');
  await expect(call(alice).getByText('Your microphone is on. Nobody hears you yet.')).toBeVisible();
  await check(alice, 'calling');
  await expect(call(bob).getByRole('heading')).toHaveText('call_ann is calling');
  // Nothing is opened, and nothing goes through the relay, before the answer.
  expect(await live(bob)).toEqual([]);
  await check(bob, 'an incoming call');
  await press(bob, 'Accept');
  for (const page of [alice, bob]) {
    await expect(state(page)).toHaveText('Connected');
    await expect(page.locator('.call-time')).toHaveText(/^0:0[1-9]$/);
    expect(await loudness(page), 'hears the other side').toBeGreaterThan(0.01);
    expect(await live(page)).toEqual(['audio']);
  }
  await expect(call(alice).getByText('Your microphone is on')).toHaveCount(0);
  await check(alice, 'a voice call');

  await press(alice, 'Mute');
  await expect(state(bob)).toHaveText('call_ann is muted');
  await expect.poll(() => loudness(bob)).toBeLessThan(0.001);
  await press(alice, 'Mute');
  await expect(state(bob)).toHaveText('Connected');
  await expect.poll(() => loudness(bob)).toBeGreaterThan(0.01);

  // Small, the call goes on beside the chat.
  await press(alice, 'Make the call small');
  const bar = alice.getByRole('region', { name: 'Call' });
  await expect(bar).toContainText('call_bob');
  await send(alice, 'While we talk');
  await expect(bob.getByRole('article').getByText('While we talk')).toBeAttached();
  await check(alice, 'the small call');
  expect(await loudness(alice)).toBeGreaterThan(0.01);
  await bar.getByRole('button', { name: 'Open the call' }).click();
  await press(alice, 'Hang up');
  await expect(call(bob).getByText('The call has ended.')).toBeVisible();
  for (const page of [alice, bob]) {
    expect(await live(page)).toEqual([]);
    await expect(lastLine(page)).toContainText('voice call');
    await expect(call(page)).toBeHidden(); // By itself.
  }

  if (OTHER_RELAY) return;
  // What the relay saw: nobody's name, and no readable word of the check between the two.
  const seen = Buffer.concat(relay.packets).toString('latin1');
  expect(relay.packets.length).toBeGreaterThan(100);
  for (const secret of ['call_ann', 'call_bob', 'check', 'isMuted'])
    expect(seen).not.toContain(secret);
  for (const name of relay.usernames) expect(name).toMatch(/^\d{10}:[0-9a-f]{16}$/);
});

test('two people see each other', async ({ browser }) => {
  const [alice, bob] = await pair(browser, 'video_ann', 'video_bob');
  await talk(alice, bob, 'Video call');
  for (const page of [alice, bob]) {
    const theirs = page.locator('.call-theirs');
    await expect(theirs).toBeVisible();
    const ours = page.getByLabel('Your camera');
    await expect(ours).toBeVisible();
    // Ours first, to tell a camera that stands still from a call that does.
    for (const [what, video] of [
      ['our own camera', ours],
      ['the picture from the other side', theirs],
    ] as const)
      await expect
        .poll(() => video.evaluate((element) => (element as HTMLVideoElement).videoWidth), what)
        .toBeGreaterThan(0);
    expect(await live(page)).toEqual(['audio', 'video']);
  }
  await check(alice, 'a video call');

  await press(alice, 'Full screen');
  await expect
    .poll(() => alice.evaluate(() => document.fullscreenElement?.className))
    .toContain('call-stage');
  await press(alice, 'Full screen');
  await expect.poll(() => alice.evaluate(() => document.fullscreenElement)).toBeNull();

  await press(alice, 'Camera');
  await expect(bob.locator('.call-theirs')).toBeHidden();
  expect(await live(alice), 'its light is off').toEqual(['audio']);
  await press(alice, 'Camera');
  await expect(bob.locator('.call-theirs')).toBeVisible();
  await press(bob, 'Hang up');
  await expect(lastLine(alice)).toContainText('video call');
  for (const page of [alice, bob]) expect(await live(page)).toEqual([]);
});

/**
 * Gives the page a red front camera and a blue one at the back, like a phone. Chrome can pretend to have
 * several cameras, but only the first of them ever sends a picture through a connection.
 */
function twoCameras(): void {
  const devices = navigator.mediaDevices;
  const open = devices.getUserMedia.bind(devices);
  const list = devices.enumerateDevices.bind(devices);
  devices.enumerateDevices = async () => [
    ...(await list()).filter(({ kind }) => kind !== 'videoinput'),
    ...['front', 'back'].map((deviceId) => {
      const camera = { deviceId, kind: 'videoinput' as const, label: deviceId, groupId: '' };
      return { ...camera, toJSON: () => camera };
    }),
  ];
  devices.getUserMedia = async (wanted) => {
    if (typeof wanted?.video !== 'object') return open(wanted);
    const facingMode = wanted.video.facingMode as string; // The app only sends plain words.
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const pen = canvas.getContext('2d');
    const stream = canvas.captureStream(20);
    const [track] = stream.getVideoTracks();
    if (!pen || !track) throw new Error('No picture');
    const timer = setInterval(() => {
      if (track.readyState === 'ended') clearInterval(timer);
      pen.fillStyle = facingMode === 'environment' ? '#00f' : '#f00';
      pen.fillRect(0, 0, 320, 180);
    }, 50);
    track.getSettings = () => ({ facingMode });
    (globalThis as Window).opened.push(track);
    return stream;
  };
}

/** The colour in the middle of what the other side sends. */
const colour = (page: Page) =>
  page.locator('.call-theirs').evaluate((element) => {
    const pen = new OffscreenCanvas(1, 1).getContext('2d');
    pen?.drawImage(element as HTMLVideoElement, 0, 0, 1, 1);
    const [red = 0, , blue = 0] = pen?.getImageData(0, 0, 1, 1).data ?? [];
    return red > 150 && blue < 100 ? 'red' : blue > 150 && red < 100 ? 'blue' : 'neither';
  });

test('the camera, the microphone and the speaker can be changed during a call', async ({
  browser,
}) => {
  const [alice, bob] = await pair(browser, 'swap_ann', 'swap_bob');
  await alice.evaluate(twoCameras);
  await talk(alice, bob, 'Video call');
  await expect.poll(() => colour(bob)).toBe('red');
  for (const next of ['blue', 'red']) {
    await press(alice, 'Use the other camera');
    await expect.poll(() => colour(bob), 'the picture that arrives').toBe(next);
    expect(await live(alice), 'the camera before is off').toEqual(['audio', 'video']);
  }

  if (!isFirefox) {
    await press(alice, 'Picture in picture');
    const inPicture = () =>
      alice.evaluate(() => document.pictureInPictureElement?.className ?? 'none');
    await expect.poll(inPicture).toContain('call-theirs');
    await press(alice, 'Picture in picture');
    await expect.poll(inPicture).toBe('none');

    const microphone = () =>
      alice.evaluate(() =>
        (globalThis as Window).opened
          .filter(({ kind, readyState }) => kind === 'audio' && readyState === 'live')
          .map((track) => track.getSettings().deviceId),
      );
    const [before] = await microphone();
    await call(alice).getByText('Microphone and speaker').click();
    const microphones = call(alice).getByRole('combobox', { name: 'Microphone', exact: true });
    await microphones.selectOption({ index: 2 });
    await expect.poll(microphone).not.toContain(before);
    const now = await microphone();
    expect(now, 'the one before is off').toHaveLength(1);
    await expect(microphones).toHaveValue(String(now[0]));
    await expect.poll(() => loudness(bob), 'the new one is heard').toBeGreaterThan(0.01);

    const speakers = call(alice).getByRole('combobox', { name: 'Speaker', exact: true });
    await speakers.selectOption({ index: 1 });
    await expect(speakers).not.toHaveValue('default');
    const speaker = await speakers.inputValue();
    expect(await alice.evaluate(() => document.querySelector('audio')?.sinkId)).toBe(speaker);
  }

  await press(alice, 'Hang up');
  for (const page of [alice, bob]) expect(await live(page)).toEqual([]);
});

test('a call on a phone fits, in both themes', async ({ browser }) => {
  const options = { ...PHONE, colorScheme: 'dark' as const };
  const [alice, bob] = await pair(browser, 'phone_ann', 'phone_bob', options);
  await check(alice, 'the chat with a call button');
  await talk(bob, alice, 'Video call');
  await expect(alice.locator('.call-theirs')).toBeVisible();
  await check(alice, 'a video call on a phone');
  await press(alice, 'Make the call small');
  // The own picture is not there, so words have to say it.
  await expect(alice.getByRole('region', { name: 'Call' })).toContainText('Your camera is on');
  await check(alice, 'a small call on a phone');
  await alice.getByRole('button', { name: 'Hang up' }).click();
  await alice.getByRole('button', { name: 'Voice call' }).click();
  await expect(call(alice).getByText('You have not compared')).toBeVisible();
});

test('a call can be declined, cancelled, and comes in vain while they talk', async ({
  browser,
}) => {
  const [alice, bob] = await pair(browser, 'busy_ann', 'busy_bob');
  const carol = await join(browser, 'busy_carol');
  await befriend(carol, bob, ['busy_carol', 'busy_bob']);

  await alice.getByRole('button', { name: 'Voice call' }).click();
  await press(bob, 'Decline');
  await expect(call(alice).getByText('busy_bob did not take the call.')).toBeVisible();
  await press(alice, 'Close');
  await alice.getByRole('button', { name: 'Voice call' }).click();
  await expect(state(alice)).toHaveText('Ringing');
  await press(alice, 'Hang up');
  await expect(call(bob).getByText('You missed a call from busy_ann.')).toBeVisible();
  await press(bob, 'Close');
  await press(alice, 'Close');

  await talk(alice, bob, 'Voice call');
  await carol.getByRole('button', { name: 'Voice call' }).click();
  // The same words as for a declined call, so that carol does not learn that bob is talking.
  await expect(call(carol).getByText('busy_bob did not take the call.')).toBeVisible();
  await expect(state(bob)).toHaveText('Connected');
  await press(bob, 'Hang up');
  await openChat(bob, 'busy_carol');
  await expect(lastLine(bob)).toHaveText('Missed voice call from busy_carol');
  for (const page of [alice, bob, carol]) expect(await live(page)).toEqual([]);
});

test('without a microphone or a camera nobody is called in vain', async ({ browser }) => {
  test.skip(isFirefox, 'Playwright cannot refuse the microphone in Firefox');
  const [alice, bob] = await pair(browser, 'deny_ann', 'deny_bob', { permissions: [] });
  await alice.getByRole('button', { name: 'Voice call' }).click();
  await expect(call(alice).getByRole('alert')).toContainText('The microphone is blocked');
  await expect(call(alice).getByRole('alert')).toContainText('deny_bob was not called');
  await check(alice, 'a blocked microphone');
  await press(alice, 'Close');
  await expect(call(bob)).toHaveCount(0);

  await alice.context().grantPermissions(['microphone', 'camera']);
  await alice.evaluate(() => ((globalThis as Window).missing = 'video'));
  await alice.getByRole('button', { name: 'Video call' }).click();
  await expect(call(alice).getByRole('alert')).toContainText('No camera was found');
  expect(await live(alice)).toEqual([]);
  await press(alice, 'Call without video');
  await expect(call(bob).getByRole('heading')).toHaveText('deny_ann is calling');
  await bob.evaluate(() => ((globalThis as Window).missing = 'audio'));
  await press(bob, 'Accept');
  await expect(call(bob).getByRole('alert')).toContainText('No microphone was found');
  await expect(call(alice).getByText('deny_bob did not take the call.')).toBeVisible();

  // A video call can still be taken without a camera.
  await bob.evaluate(() => ((globalThis as Window).missing = 'video'));
  await press(bob, 'Close');
  await press(alice, 'Close');
  await alice.evaluate(() => ((globalThis as Window).missing = undefined));
  await talk(alice, bob, 'Video call');
  await expect(call(bob).getByText('No camera was found')).toBeVisible();
  await expect(bob.locator('.call-theirs')).toBeVisible();
});

test('a call without a network for long ends, and says why', async ({ browser }) => {
  needsOurRelay();
  test.setTimeout(90_000);
  const [alice, bob] = await pair(browser, 'gone_ann', 'gone_bob');
  await talk(alice, bob, 'Voice call');
  relay.isDown = true;
  await Promise.all(
    [alice, bob].map((page) =>
      expect(call(page).getByText('The connection was lost')).toBeVisible({ timeout: 60_000 }),
    ),
  );
  relay.isDown = false;
});

test('a call survives a lost and a changed network', async ({ browser }) => {
  needsOurRelay();
  test.setTimeout(120_000);
  const [alice, bob] = await pair(browser, 'net_ann', 'net_bob');
  await talk(alice, bob, 'Voice call');
  relay.isDown = true;
  await expect(state(alice)).toHaveText('Reconnecting', { timeout: 20_000 });
  await check(alice, 'a lost connection');
  relay.isDown = false;
  for (const page of [alice, bob])
    await expect(state(page)).toHaveText('Connected', { timeout: 20_000 });
  expect(await loudness(alice)).toBeGreaterThan(0.01);

  // A second change while the first is still repaired: Firefox gives the connection up for good, and
  // the call ends as lost. The next test shows a single change, which works everywhere.
  if (isFirefox) return;
  // The relay knows neither of them any more, as after a change from Wi-Fi to mobile data.
  relay.forget();
  await expect(state(alice)).toHaveText('Reconnecting', { timeout: 20_000 });
  for (const page of [alice, bob])
    await expect(state(page)).toHaveText('Connected', { timeout: 20_000 });
  // One side can still say "Connected" before it notices the loss, so the sound decides.
  for (const page of [alice, bob])
    await expect.poll(() => loudness(page), { timeout: 25_000 }).toBeGreaterThan(0.01);
});

test('a call survives a changed network', async ({ browser }) => {
  needsOurRelay();
  test.setTimeout(120_000);
  const [alice, bob] = await pair(browser, 'move_ann', 'move_bob');
  await talk(alice, bob, 'Voice call');
  relay.forget();
  await expect(state(alice)).toHaveText('Reconnecting', { timeout: 20_000 });
  for (const page of [alice, bob])
    await expect(state(page)).toHaveText('Connected', { timeout: 25_000 });
  // One side can still say "Connected" before it notices the loss, so the sound decides.
  for (const page of [alice, bob])
    await expect.poll(() => loudness(page), { timeout: 25_000 }).toBeGreaterThan(0.01);
});

test('a reload ends the call for both, also while it rings', async ({ browser }) => {
  const [alice, bob] = await pair(browser, 'reload_ann', 'reload_bob');
  await talk(alice, bob, 'Voice call');
  await bob.reload();
  await expect(call(alice).getByText('The call has ended.')).toBeVisible({ timeout: 15_000 });
  expect(await live(alice)).toEqual([]);
  await press(alice, 'Close');

  await expect(bob.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await alice.getByRole('button', { name: 'Voice call' }).click();
  await expect(call(bob).getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
  await alice.reload();
  await expect(alice.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  // Either the end arrived already, or it comes as the answer to accepting.
  const accept = call(bob).getByRole('button', { name: 'Accept', exact: true });
  if (await accept.isVisible()) await accept.click({ timeout: 2000 }).catch(() => undefined);
  await expect(call(bob).getByText(/You missed a call|could not be connected/)).toBeVisible({
    timeout: 15_000,
  });
  expect(await live(bob)).toEqual([]);
});

test('the server can turn calls off, and they are off by default', async ({ browser }) => {
  const page = await signUp(browser, 'plain_ann', { baseURL: 'http://localhost:3100' });
  const other = await signUp(browser, 'plain_bob', { baseURL: 'http://localhost:3100' });
  await befriend(page, other, ['plain_ann', 'plain_bob']);
  await expect(page.getByRole('button', { name: 'Voice call' })).toHaveCount(0);
});

/** A page that loads the source of the connection itself, to do what the app never does. */
async function laboratory(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route(`${ADDRESS}/source/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('.html')) {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Test</title>' });
      return;
    }
    const file = new URL(`../src/${pathname.replace('/source/', '')}`, import.meta.url);
    const body = stripTypeScriptTypes(readFileSync(file, 'utf8'));
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  await page.goto(`${ADDRESS}/source/index.html`);
  return page;
}

async function relayLogin(browser: Browser, name: string) {
  const page = await signUp(browser, name);
  return page.evaluate(async () => {
    const response = await fetch('/api/calls/relay', { method: 'POST' });
    return (await response.json()) as { urls: string[]; username: string; credential: string };
  });
}

test('only the right person at the other end is accepted', async ({ browser }) => {
  const login = await relayLogin(browser, 'attack_ann');
  const page = await laboratory(browser);
  const result = await page.evaluate(async (relayLogin) => {
    const path = '/source/calls/link.ts';
    const { Link } = (await import(path)) as typeof import('../src/calls/link.ts');
    const person = (name: string) => ({
      username: name,
      identityKey: `${name} 1`,
      signingKey: `${name} 2`,
    });
    /** Connects two browsers, and says what each of them saw. */
    const connect = async (
      [a, aBelieves]: [string, string],
      [b, bBelieves]: [string, string],
      change = (answer: string) => answer,
      calls = ['11', '11'],
    ) => {
      const seen: [string[], string[]] = [[], []];
      const open = (us: string, them: string, log: string[], call = '') =>
        Link.open(
          relayLogin,
          { call, identity: { us: person(us), them: person(them), isCompared: true } },
          {
            connection: (state) => log.push(state),
            verified: () => log.push('verified'),
            refused: () => log.push('refused'),
            status: () => undefined,
            bye: () => log.push('bye'),
            track: () => undefined,
          },
        );
      const one = await open(a, aBelieves, seen[0], calls[0]);
      const two = await open(b, bBelieves, seen[1], calls[1]);
      const answer = await two.answer(await one.offer());
      await one.accept(change(answer));
      const isDone = (log: string[]) =>
        ['verified', 'refused', 'failed', 'closed'].some((end) => log.includes(end));
      for (let i = 0; i < 200 && !seen.every(isDone); i++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      const again = async () => {
        const other = await open(b, bBelieves, [], calls[1]);
        const forged = await other.answer(await one.offer());
        return one.accept(forged).then(
          () => 'accepted',
          (error: unknown) => (error as Error).message,
        );
      };
      const later = seen[0].includes('verified') ? await again() : '';
      one.close();
      two.close();
      return { seen, later };
    };
    const other = (answer: string) =>
      answer.replace(/(fingerprint:sha-256 )(\w\w)/, (_, start: string, byte: string) =>
        [start, byte === '00' ? '01' : '00'].join(''),
      );
    return {
      honest: await connect(['ann', 'bob'], ['bob', 'ann']),
      // Carol passes the messages of two of her contacts on as her own. Both think it is her.
      passedOn: await connect(['ann', 'carol'], ['bob', 'carol']),
      otherCall: await connect(['ann', 'bob'], ['bob', 'ann'], undefined, ['11', '22']),
      certificate: await connect(['ann', 'bob'], ['bob', 'ann'], other),
    };
  }, login);

  expect(result.honest.seen[0]).toContain('verified');
  expect(result.honest.seen[1]).toContain('verified');
  // During a call, nobody can take the place of the other side.
  expect(result.honest.later).toContain('another certificate');
  for (const { seen } of [result.passedOn, result.otherCall]) {
    // The encryption alone would have accepted it, so the check is needed.
    expect(seen[0]).toContain('connected');
    for (const log of seen) expect(log).not.toContain('verified');
    expect(seen.flat()).toContain('refused');
  }
  for (const log of result.certificate.seen) expect(log).not.toContain('verified');
});

test('two new ways at once each get an answer', async ({ browser }) => {
  const login = await relayLogin(browser, 'both_ann');
  const page = await laboratory(browser);
  const setups = await page.evaluate(async (relayLogin) => {
    const path = '/source/calls/link.ts';
    const { Link } = (await import(path)) as typeof import('../src/calls/link.ts');
    const person = (name: string) => ({ username: name, identityKey: name, signingKey: name });
    const open = (us: string, them: string) =>
      Link.open(
        relayLogin,
        { call: '11', identity: { us: person(us), them: person(them), isCompared: true } },
        {
          connection: () => undefined,
          verified: () => undefined,
          refused: () => undefined,
          status: () => undefined,
          bye: () => undefined,
          track: () => undefined,
        },
      );
    const [one, two] = [await open('ann', 'bob'), await open('bob', 'ann')];
    await one.accept(await two.answer(await one.offer()));
    const offers = [await one.offer(), await one.offer()];
    const answers = await Promise.all(offers.map((offer) => two.answer(offer)));
    one.close();
    two.close();
    return answers.map((answer) => /a=setup:(\w+)/.exec(answer)?.[1]);
  }, login);
  // An offer would say "actpass".
  for (const setup of setups) expect(setup).toMatch(/^(active|passive)$/);
});

test('an address that a contact made up is only reached through the relay', async ({ browser }) => {
  needsOurRelay();
  const victim = createSocket('udp4');
  const reached: string[] = [];
  victim.on('message', (packet) => reached.push(packet.toString('hex')));
  await new Promise<void>((resolve) => victim.bind(0, '127.0.0.1', resolve));
  const login = await relayLogin(browser, 'made_ann');
  const page = await laboratory(browser);
  relay.packets.length = 0;
  await page.evaluate(
    async ([relayLogin, port]) => {
      const path = '/source/calls/link.ts';
      const { Link } = (await import(path)) as typeof import('../src/calls/link.ts');
      const person = (name: string) => ({ username: name, identityKey: name, signingKey: name });
      const open = (us: string, them: string) =>
        Link.open(
          relayLogin,
          { call: '11', identity: { us: person(us), them: person(them), isCompared: true } },
          {
            connection: () => undefined,
            verified: () => undefined,
            refused: () => undefined,
            status: () => undefined,
            bye: () => undefined,
            track: () => undefined,
          },
        );
      const [one, two] = [await open('ann', 'bob'), await open('bob', 'ann')];
      const answer = await two.answer(await one.offer());
      await one.accept(answer.replaceAll(/ \d+ typ relay/g, ` ${String(port)} typ relay`));
      await new Promise((resolve) => setTimeout(resolve, 3000));
      one.close();
      two.close();
    },
    [login, victim.address().port] as const,
  );
  victim.close();
  // Else this shows nothing. In real life the relay refuses it, see docs/DEPLOYMENT.md.
  expect(reached.length).toBeGreaterThan(0);
  const passedOn = new Set(relay.packets.map((packet) => packet.toString('hex')));
  expect(reached.filter((packet) => !passedOn.has(packet))).toEqual([]);
});

test('addresses of a contact are only used if they belong to our relay', async ({ browser }) => {
  needsOurRelay();
  const login = await relayLogin(browser, 'foreign_ann');
  const page = await laboratory(browser);
  relay.peers.clear();
  const states = await page.evaluate(async (relayLogin) => {
    const path = '/source/calls/link.ts';
    const { Link } = (await import(path)) as typeof import('../src/calls/link.ts');
    const person = (name: string) => ({ username: name, identityKey: name, signingKey: name });
    const open = (us: string, them: string, log: string[]) =>
      Link.open(
        relayLogin,
        { call: '11', identity: { us: person(us), them: person(them), isCompared: true } },
        {
          connection: (state) => log.push(state),
          verified: () => log.push('verified'),
          refused: () => undefined,
          status: () => undefined,
          bye: () => undefined,
          track: () => undefined,
        },
      );
    /** The right address stays, and others come before it. */
    const add = (sdp: string) =>
      sdp.replace(/a=candidate:.*127\.0\.0\.1.*\r\n/, (line) =>
        ['8.8.8.8', '192.168.1.1', '169.254.169.254', '127.0.0.2', 'fd12::1', '2606:4700::1111']
          .map((address) => line.replace('127.0.0.1', address))
          .concat(line)
          .join(''),
      );
    const [first, second]: [string[], string[]] = [[], []];
    const [one, two] = [await open('ann', 'bob', first), await open('bob', 'ann', second)];
    await one.accept(add(await two.answer(add(await one.offer()))));
    for (let i = 0; i < 100 && !(first.includes('verified') && second.includes('verified')); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    // Long enough for the browser to try the others.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    one.close();
    two.close();
    return [first, second];
  }, login);
  for (const log of states) expect(log).toContain('verified');
  expect([...relay.peers]).toEqual(['127.0.0.1']);
});

test('sound, picture and the check share one encrypted connection', async ({ browser }) => {
  const [alice, bob] = await pair(browser, 'bind_ann', 'bind_bob');
  await talk(alice, bob, 'Video call');
  await expect(bob.locator('.call-theirs')).toBeVisible();
  const look = (page: Page) =>
    page.evaluate(async () => {
      const connection = (globalThis as Window).connections.at(-1);
      if (!connection?.sctp) throw new Error('No data channel');
      const { transport } = connection.sctp;
      const kept = globalThis as { firstTransport?: RTCDtlsTransport };
      kept.firstTransport ??= transport;
      const media = connection
        .getTransceivers()
        .flatMap(({ sender, receiver }) => [sender.transport, receiver.transport]);
      const inUse = new Set<string>();
      for (const one of (await connection.getStats()).values() as Iterable<{
        type: string;
        transportId?: string;
      }>)
        if (['inbound-rtp', 'outbound-rtp', 'data-channel'].includes(one.type))
          if (one.transportId) inUse.add(one.transportId);
      // Only Chrome shows the certificate that the other side really used.
      const [certificate] =
        'getRemoteCertificates' in transport ? transport.getRemoteCertificates() : [];
      const digest = certificate && (await crypto.subtle.digest('SHA-256', certificate));
      return {
        state: transport.state,
        media: media.map((one) => one === transport),
        isFirst: kept.firstTransport === transport,
        transports: inUse.size,
        used:
          digest &&
          [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join(':'),
        promised: /fingerprint:sha-256 (\S+)/
          .exec(connection.remoteDescription?.sdp ?? '')?.[1]
          ?.toLowerCase(),
      };
    });
  const expectOne = async (page: Page) => {
    const seen = await look(page);
    expect(seen).toMatchObject({ state: 'connected', media: [true, true, true, true] });
    expect(seen.isFirst, 'the same as at the start').toBe(true);
    expect(seen.transports).toBeLessThanOrEqual(1);
    if (!isFirefox) expect(seen.used).toBe(seen.promised);
    return seen.promised;
  };
  const before = [await expectOne(alice), await expectOne(bob)];

  if (OTHER_RELAY) return;
  // A new way for the same call is not a new connection, so the check still counts.
  relay.forget();
  await expect(state(alice)).toHaveText('Reconnecting', { timeout: 20_000 });
  for (const page of [alice, bob])
    await expect(state(page)).toHaveText('Connected', { timeout: 25_000 });
  await expect
    .poll(() => loudness(alice), { timeout: 25_000 })
    .toBeGreaterThan(isFirefox ? 0 : 0.01);
  expect([await expectOne(alice), await expectOne(bob)]).toEqual(before);
});

/**
 * Replaces the microphone by one that is silent, quiet or loud, with the rate and channels of
 * different devices. Speech is imitated by noise in syllables, because an even tone is too easy.
 */
function pretendMicrophone([sampleRate, channels]: readonly [number, number]): void {
  const devices = navigator.mediaDevices;
  const open = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (wanted) => {
    if (!wanted?.audio) return open(wanted);
    const audio = new AudioContext({ sampleRate });
    const target = new MediaStreamAudioDestinationNode(audio, { channelCount: channels });
    const buffer = audio.createBuffer(channels, sampleRate * 2, sampleRate);
    for (let channel = 0; channel < channels; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) {
        const syllable = Math.max(0, Math.sin((i / sampleRate) * 2 * Math.PI * 4));
        samples[i] = (Math.random() * 2 - 1) * syllable;
      }
    }
    const source = new AudioBufferSourceNode(audio, { buffer, loop: true });
    const gain = new GainNode(audio, { gain: 0 });
    source.connect(gain).connect(target);
    source.start();
    (globalThis as { setLoudness?: (value: number) => void }).setLoudness = (value) => {
      gain.gain.value = value;
    };
    (globalThis as Window).opened.push(...target.stream.getTracks());
    return target.stream;
  };
}

for (const [name, device] of [
  ['a phone headset', [8000, 1]],
  ['a laptop', [44_100, 1]],
  ['a stereo microphone', [48_000, 2]],
] as const)
  test(`silence, quiet and loud speech look the same: ${name}`, async ({ browser }) => {
    needsOurRelay();
    test.skip(isFirefox, 'Without a sound card, Firefox cannot make this sound');
    const user = device.join('_');
    const [alice, bob] = await pair(browser, `cbr_ann_${user}`, `cbr_bob_${user}`);
    await alice.evaluate(pretendMicrophone, device);
    await talk(alice, bob, 'Voice call');
    // What each side has to follow is what the other one asked for.
    for (const page of [alice, bob]) {
      const asked = await page.evaluate(() =>
        (globalThis as Window).connections
          .at(-1)
          ?.remoteDescription?.sdp.match(/^a=fmtp:\d+ .*minptime.*$/gm),
      );
      expect(asked).toHaveLength(1);
      for (const wish of ['usedtx=0', 'cbr=1']) expect(asked?.[0]).toContain(wish);
    }
    const ssrc = await alice.evaluate(async () => {
      for (const one of (await (globalThis as Window).connections.at(-1)?.getStats())?.values() ??
        []) {
        const { type, kind, ssrc: number } = one as RTCOutboundRtpStreamStats;
        if (type === 'outbound-rtp' && kind === 'audio') return number;
      }
      return 0;
    });
    await alice.waitForTimeout(1000);
    const seen: Record<string, { sizes: number[]; perSecond: number }> = {};
    for (const [what, loudness] of [
      ['silence', 0],
      ['quiet', 0.01],
      ['loud', 0.9],
      ['muted', 0.9],
    ] as const) {
      await alice.evaluate((value) => {
        (globalThis as { setLoudness?: (value: number) => void }).setLoudness?.(value);
      }, loudness);
      if (what === 'muted') await press(alice, 'Mute');
      await alice.waitForTimeout(400);
      relay.packets.length = 0;
      const start = Date.now();
      await alice.waitForTimeout(2000);
      const seconds = (Date.now() - start) / 1000;
      const ours = relay.packets.filter(
        (packet) =>
          packet.length > 16 &&
          packet.readUInt8(0) >> 6 === 2 &&
          (packet.readUInt8(1) & 0x7f) >= 96 &&
          packet.readUInt32BE(8) === ssrc,
      );
      const sizes = ours.map((packet) => packet.length - 16 - 4 * packet.readUInt16BE(14));
      seen[what] = { sizes: [...new Set(sizes)], perSecond: ours.length / seconds };
    }
    test.info().annotations.push({ type: 'measured', description: JSON.stringify(seen) });
    const [size] = seen['silence']?.sizes ?? [];
    expect(size).toBeGreaterThan(20);
    for (const [what, { sizes, perSecond }] of Object.entries(seen)) {
      expect(sizes, what).toEqual([size]);
      // One every 20 ms. With pauses, there would be fewer while nobody speaks.
      expect(perSecond, what).toBeGreaterThan(40);
      expect(perSecond, what).toBeLessThan(60);
    }
  });

test('all sound packets have one size, whatever is said', async ({ browser }) => {
  needsOurRelay();
  const [alice, bob] = await pair(browser, 'size_ann', 'size_bob');
  await talk(alice, bob, 'Voice call');
  await alice.waitForTimeout(1000);
  relay.packets.length = 0;
  await alice.waitForTimeout(3000);
  // Sound and pictures have types from 96 on. Those of control packets are 72 to 76 (RFC 5761).
  const sound = relay.packets.filter(
    ([first = 0, second = 0]) => first >> 6 === 2 && (second & 0x7f) >= 96,
  );
  expect(sound.length).toBeGreaterThan(200);
  // Without the header, from which the browser leaves out a label after the first seconds.
  const sizes = sound.map((packet) => packet.length - 16 - 4 * packet.readUInt16BE(14));
  expect([...new Set(sizes)]).toHaveLength(1);
});
