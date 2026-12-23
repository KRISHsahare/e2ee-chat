import type { Person } from '../client/key-store.ts';
import type { Choice } from './PickList.tsx';

/** Everyone who accepted us, and we them. */
export const contactChoices = (people: Person[] = []): Choice[] =>
  people
    .filter(({ relation, isBlocked }) => relation === 'accepted' && !isBlocked)
    .map(({ username, name }) => ({ key: username, name: username, hint: name }));
