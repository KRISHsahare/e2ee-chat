import { type ReactNode, type RefObject, useId } from 'react';

interface ConfirmDialogProps {
  dialog: RefObject<HTMLDialogElement | null>;
  title: string;
  confirm: string;
  cancel: string;
  onConfirm: () => void;
  children: ReactNode;
}

/** Asks before something that cannot be undone. The harmless answer comes first and has the focus. */
export function ConfirmDialog({
  dialog,
  title,
  confirm,
  cancel,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  const titleId = useId();
  const close = () => dialog.current?.close();

  return (
    <dialog ref={dialog} aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      {children}
      <div className="dialog-actions">
        <button type="button" className="button is-quiet" onClick={close}>
          {cancel}
        </button>
        <button
          type="button"
          className="button is-danger"
          onClick={() => {
            close();
            onConfirm();
          }}
        >
          {confirm}
        </button>
      </div>
    </dialog>
  );
}
