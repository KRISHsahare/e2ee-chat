const TONES = 5;

/** The first letter of a name, in a colour that is always the same for that name. */
export function Avatar({ name, isLarge = false }: { name: string; isLarge?: boolean }) {
  let sum = 0;
  for (let index = 0; index < name.length; index++) sum += name.charCodeAt(index);
  return (
    <span className={isLarge ? 'avatar is-large' : 'avatar'} data-tone={sum % TONES} aria-hidden>
      {name.charAt(0)}
    </span>
  );
}
