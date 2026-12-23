export const APP_NAME = 'AEGIS';

export function Brand() {
  return (
    <p className="brand">
      <img src="/favicon.svg" alt="" />
      {APP_NAME}
    </p>
  );
}
