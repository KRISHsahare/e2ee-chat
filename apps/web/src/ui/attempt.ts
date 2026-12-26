import { createContext, useContext } from 'react';

/**
 * Runs something that changes stored data, and tells the user if it failed. "done" is shown when it
 * has worked, for what cannot be seen anywhere else.
 */
export type Attempt = (task: Promise<unknown>, done?: string) => void;

export const AttemptContext = createContext<Attempt>(() => undefined);
export const useAttempt = () => useContext(AttemptContext);
