/** Grey bars where something will appear. Screen readers hear the words instead. */
export function Loading({ label }: { label: string }) {
  return (
    <>
      <p className="visually-hidden">{label}</p>
      <div className="skeleton" aria-hidden>
        <span />
        <span />
        <span />
      </div>
    </>
  );
}
