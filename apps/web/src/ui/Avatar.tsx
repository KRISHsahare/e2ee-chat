const TONES = 6;

/** The first letter of a name, in a colour that is always the same for that name. */
export function Avatar({
  name,
  isLarge = false,
  isSmall = false,
  isGroup = false,
}: {
  name: string;
  isLarge?: boolean;
  isSmall?: boolean;
  /** Groups are square, so that nobody takes one for a person. */
  isGroup?: boolean;
}) {
  let sum = 0;
  for (let index = 0; index < name.length; index++)
    sum = (sum * 31 + name.charCodeAt(index)) % 65_521;
  const classes = [
    'avatar',
    isLarge ? 'is-large' : isSmall ? 'is-small' : '',
    isGroup ? 'is-group' : '',
  ];
  return (
    <span className={classes.join(' ').trim()} data-tone={sum % TONES} aria-hidden>
      {name.charAt(0)}
    </span>
  );
}
