import { Component, type ReactNode } from 'react';
import { APP_NAME } from './Brand.tsx';

/** A whole page with one message and what to do about it. */
export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="notice-screen">
      <h1>{title}</h1>
      {children}
    </main>
  );
}

export function ReloadNotice() {
  return (
    <Notice title="The app could not continue">
      <p>
        Your account and messages are still in this browser. If reloading does not help, check that
        the disk is not full, and that this is not a private window.
      </p>
      <ReloadButton />
    </Notice>
  );
}

/** The chats here were opened with a newer version, and this page cannot read them safely. */
export function NewerDataNotice() {
  return (
    <Notice title="This page is too old">
      <p>
        Your chats were opened with a newer version of {APP_NAME}. They are still in this browser.
        Connect to the internet and reload.
      </p>
      <ReloadButton />
    </Notice>
  );
}

function ReloadButton() {
  return (
    <button
      type="button"
      className="button"
      onClick={() => {
        location.reload();
      }}
    >
      Reload
    </button>
  );
}

/** Without this, an error while drawing would leave an empty page. React logs the error. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  override state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  override render() {
    return this.state.hasFailed ? <ReloadNotice /> : this.props.children;
  }
}
