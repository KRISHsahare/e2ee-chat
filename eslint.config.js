import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['**/dist/', '**/coverage/', '**/data/']),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Taking a field out to leave it away is the clearest way to copy the rest.
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    rules: {
      // Turning text into HTML could let a message run scripts, which would defeat the encryption.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "JSXAttribute[name.name='dangerouslySetInnerHTML'], MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]",
          message: 'Show text as text. Never turn it into HTML.',
        },
      ],
    },
  },
  {
    // packages/crypto must stay pure: no UI, network, storage or Node-only code.
    files: ['packages/crypto/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        'fetch',
        'WebSocket',
        'XMLHttpRequest',
        'EventSource',
        'window',
        'document',
        'navigator',
        'localStorage',
        'sessionStorage',
        'indexedDB',
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*', 'react', 'react-dom', 'express', 'ws', '@e2ee-chat/*'],
              message: 'packages/crypto must not depend on UI, network or platform code.',
            },
          ],
        },
      ],
    },
  },
  {
    // The Security Lab must never touch real accounts, conversations or the server.
    files: ['apps/web/src/lab/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        'RTCPeerConnection',
        'fetch',
        'WebSocket',
        'XMLHttpRequest',
        'EventSource',
        'navigator',
        'localStorage',
        'sessionStorage',
        'indexedDB',
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(idb$|\\.\\./(?!client/(content|encoding|groups)\\.ts$|index\\.css$))',
              message: 'The lab must stay isolated from real accounts and conversations.',
            },
          ],
        },
      ],
    },
  },
  {
    // One place makes connections past the server, so that only one has to be checked.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/calls/**', 'apps/web/src/lab/**'],
    rules: { 'no-restricted-globals': ['error', 'RTCPeerConnection'] },
  },
  {
    // Calls get no keys. The chat client encrypts what they send and says who a contact is.
    files: ['apps/web/src/calls/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', 'fetch', 'WebSocket', 'localStorage', 'indexedDB'],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(@e2ee-chat/|idb$|\\.\\./(?!client/call-content\\.ts$))',
              message: 'Calls must not touch keys, messages or the network by themselves.',
            },
          ],
        },
      ],
    },
  },
  {
    // Keeps public files and shows empty pushes, so it must not reach keys, messages or the client.
    files: ['apps/web/worker/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', 'indexedDB', 'WebSocket', 'XMLHttpRequest', 'crypto'],
      'no-restricted-imports': ['error', { patterns: ['*'] }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name='data']",
          message: 'A push is empty. Whatever is in one does not come from this app.',
        },
      ],
    },
  },
  {
    // The server only relays ciphertext, so it has no reason to use the crypto library.
    files: ['apps/server/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: '@e2ee-chat/crypto', message: 'The server must never encrypt or decrypt.' },
          ],
        },
      ],
    },
  },
]);
