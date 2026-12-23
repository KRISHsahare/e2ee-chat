import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App.tsx';
import { checkHealth } from './health.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('renders the page before the server has answered', () => {
  const html = renderToStaticMarkup(<App />);
  expect(html).toContain('E2EE Chat');
  expect(html).toContain('Server: checking');
});

it('reports the server as healthy only on a successful response', async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);

  fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
  expect(await checkHealth()).toBe(true);

  fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }));
  expect(await checkHealth()).toBe(false);

  fetchMock.mockRejectedValueOnce(new TypeError('network error'));
  expect(await checkHealth()).toBe(false);
});
