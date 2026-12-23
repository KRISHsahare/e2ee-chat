/** Opens each user in one half of the screen. See apps/server/dev.env for the allowed origins. */
const width = Math.floor(screen.availWidth / 2);
const left = { first: 0, second: width };

for (const button of document.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    const user = button.dataset['user'] === 'second' ? 'second' : 'first';
    const position = `left=${String(left[user])},top=0`;
    const size = `width=${String(width)},height=${String(screen.availHeight)}`;
    window.open(`http://${user}.localhost:${location.port}/`, user, `popup,${position},${size}`);
  });
}
