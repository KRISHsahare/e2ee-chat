import { ChatClient } from './client/chat-client.ts';
import { KeyStore } from './client/key-store.ts';

const USERNAME_KEY = 'e2ee-chat:username';
/** After a reload, the old page may need a moment to give up its lock. */
const LOCK_ATTEMPTS = 5;
const LOCK_RETRY_MS = 200;

export type SessionState =
  | { name: 'loading' }
  /** lostUsername is set when the browser has deleted this user's keys. */
  | { name: 'signed-out'; lostUsername: string | null }
  | { name: 'open-elsewhere'; username: string }
  /** The browser's storage could not be opened. */
  | { name: 'failed' }
  | { name: 'ready'; client: ChatClient };

/**
 * Decides who is using this browser. Only one tab at a time may use an account, because two
 * tabs would both answer the same messages. The browser's lock manager takes care of that.
 */
export class Session {
  #state: SessionState = { name: 'loading' };
  readonly #listeners = new Set<() => void>();
  #releaseLock: () => void = () => undefined;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly state = (): SessionState => this.#state;

  /** Opens the account saved in this browser, if there is one. */
  async start(): Promise<void> {
    try {
      await this.#openSaved();
    } catch (error) {
      console.error(error);
      this.#setState({ name: 'failed' });
    }
  }

  async #openSaved(): Promise<void> {
    const username = localStorage.getItem(USERNAME_KEY);
    if (username === null) {
      this.#setState({ name: 'signed-out', lostUsername: null });
      return;
    }
    for (let attempt = 1; !(await this.#lock(username, false)); attempt++) {
      if (attempt === LOCK_ATTEMPTS) {
        this.#setState({ name: 'open-elsewhere', username });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
    await this.#open(username);
  }

  /** Uses the account here, and makes the other tab stop. */
  async takeOver(username: string): Promise<void> {
    await this.#lock(username, true);
    try {
      await this.#open(username);
    } catch (error) {
      // The other tab has a newer version of the app, and has updated the data for it.
      if (error instanceof DOMException && error.name === 'VersionError') {
        location.reload();
        return;
      }
      console.error(error);
      this.#setState({ name: 'failed' });
    }
  }

  /** Creates an account and opens it. Throws if the server refuses. */
  async signUp(username: string): Promise<void> {
    await this.#lock(username, true);
    const client = await this.#createClient(username);
    try {
      // The account may exist already, if the page closed right after an earlier sign-up.
      if (!(await client.hasAccount())) await client.signUp();
    } catch (error) {
      await client.close();
      this.#releaseLock();
      throw error;
    }
    localStorage.setItem(USERNAME_KEY, username);
    // Asks the browser not to delete our data when space runs low. It may say no.
    void navigator.storage.persist();
    client.start();
    this.#setState({ name: 'ready', client });
  }

  /** Deletes the account's keys and messages from this browser, for good. */
  async deleteLocalAccount(client: ChatClient): Promise<void> {
    await client.close();
    try {
      await KeyStore.delete(client.username);
    } catch (error) {
      console.error(error);
      this.#setState({ name: 'failed' });
      return;
    }
    localStorage.removeItem(USERNAME_KEY);
    this.#releaseLock();
    this.#setState({ name: 'signed-out', lostUsername: null });
  }

  async #open(username: string): Promise<void> {
    const client = await this.#createClient(username);
    if (!(await client.hasAccount())) {
      await client.close();
      this.#releaseLock();
      this.#setState({ name: 'signed-out', lostUsername: username });
      return;
    }
    client.start();
    this.#setState({ name: 'ready', client });
  }

  async #createClient(username: string): Promise<ChatClient> {
    return ChatClient.open({
      username,
      serverUrl: location.origin,
      onError: (error) => {
        console.warn(error.name, error.message);
      },
    });
  }

  /** Returns whether we got the lock. It is held until released, stolen, or the page closes. */
  #lock(username: string, steal: boolean): Promise<boolean> {
    return new Promise((resolve) => {
      const hold = async (lock: Lock | null) => {
        resolve(lock !== null);
        if (lock) await new Promise<void>((release) => (this.#releaseLock = release));
      };
      navigator.locks
        .request(`e2ee-chat:${username}`, steal ? { steal } : { ifAvailable: true }, hold)
        .catch(() => {
          // Another tab took over.
          if (this.#state.name !== 'ready') return;
          void this.#state.client.close();
          this.#setState({ name: 'open-elsewhere', username });
        });
    });
  }

  #setState(state: SessionState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}
