import { it } from 'vitest';
import type { ChatClient } from '../src/client/chat-client.ts';

/**
 * All tests with the database run twice, and the second time everything stored is encrypted. The
 * project "web with a passphrase" in vitest.config.ts sets the variable.
 */
export async function enterPassphrase(client: ChatClient): Promise<void> {
  const passphrase = process.env['TEST_PASSPHRASE'];
  if (passphrase === undefined) return;
  if (client.hasPassphrase) await client.unlock(passphrase);
  else await client.setPassphrase(passphrase);
}

/** For tests that write their own records into the database, which encryption refuses. */
export const itPlain = it.runIf(process.env['TEST_PASSPHRASE'] === undefined);
