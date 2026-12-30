const KEY = "buddy.device";

/** A random name for this installation, which OpenTodo asks of an app that writes the account's settings. */
export function deviceId(store: Pick<Storage, "getItem" | "setItem"> = localStorage): string {
  const saved = store.getItem(KEY);
  if (saved && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(saved)) return saved;
  const made = crypto.randomUUID();
  store.setItem(KEY, made);
  return made;
}
