import { APP_NAME } from './Brand.tsx';
import { PASSPHRASE_LINK } from './hooks.ts';
import { isInstalled, startsEmpty, useInstallOffer } from './install.ts';

export function InstallSettings({ hasPassphrase }: { hasPassphrase: boolean }) {
  const install = useInstallOffer();
  if (isInstalled()) return null;
  if (startsEmpty()) {
    return (
      <section>
        <h3>Install {APP_NAME}</h3>
        <p>
          This account lives in this browser. An app on the Home Screen would start empty. Open{' '}
          {APP_NAME} at least once a week, or the browser may delete it.
        </p>
      </section>
    );
  }
  return (
    <section>
      <h3>Install {APP_NAME}</h3>
      <p>
        It then has its own window and icon. It is the same page from the same server, so it is not
        safer than in the browser.
      </p>
      {install ? (
        <button type="button" className="button is-quiet" onClick={() => void install()}>
          Install {APP_NAME}
        </button>
      ) : (
        <ul className="limits">
          <li>Chrome and Edge: “Install” in the address bar or in the menu</li>
          <li>Safari on a Mac: “Add to Dock” in the File menu</li>
          <li>Firefox on Windows: the symbol for web apps in the address bar</li>
        </ul>
      )}
      {!hasPassphrase && (
        <p>
          Installed or not, your chats open here without a connection.{' '}
          <a href={PASSPHRASE_LINK}>Set a passphrase</a> if others use this device.
        </p>
      )}
    </section>
  );
}
