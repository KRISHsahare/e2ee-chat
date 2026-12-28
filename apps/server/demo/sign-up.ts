/**
 * Signs somebody up and prints the status: 201 if it worked, 409 if the name is taken. CI uses it to
 * see whether a restored backup really has the accounts.
 *
 *   node --conditions=development apps/server/demo/sign-up.ts <host:port> <username>
 */
import { Client } from '../test/client.ts';

const [address = '', username = ''] = process.argv.slice(2);
const client = await Client.create(address, username);
const headers = { Origin: `http://${address}` };
const { status } = await client.post('/api/register', await client.registration(1), headers);
console.log(status);
