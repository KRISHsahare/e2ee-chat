import { Component, type ReactNode } from 'react';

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
      <button
        type="button"
        className="button"
        onClick={() => {
          location.reload();
        }}
      >
        Reload
      </button>
    </Notice>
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
