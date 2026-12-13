/** Блокировка кнопки на время async-операции. */

export async function withBusy(
  busy: boolean,
  setBusy: (v: boolean) => void,
  fn: () => Promise<void>,
): Promise<void> {
  if (busy) return;
  setBusy(true);
  try {
    await fn();
  } finally {
    setBusy(false);
  }
}
