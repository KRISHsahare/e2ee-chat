import { createContext, useContext } from 'react';

/** Runs something that changes stored data, and tells the user if it failed. */
export type Attempt = (task: Promise<unknown>) => void;

export const AttemptContext = createContext<Attempt>(() => undefined);
export const useAttempt = () => useContext(AttemptContext);
