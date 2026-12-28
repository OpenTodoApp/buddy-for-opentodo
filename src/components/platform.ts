export const IS_MAC = /mac/i.test(navigator.platform);
export const IS_LINUX = /linux/i.test(navigator.platform);

export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl";
export const ALT_KEY = IS_MAC ? "⌥" : "Alt";

const KEY_SYMBOLS: Record<string, string> = {
  Period: ".", Comma: ",", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'",
  BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`",
};

export type System = "mac" | "windows" | "linux";

/** The modifiers in the order each system writes them. */
const MODIFIERS: Record<System, readonly (readonly [string, string])[]> = {
  mac: [["super", "⌘"], ["control", "⌃"], ["alt", "⌥"], ["shift", "⇧"]],
  windows: [["super", "Win"], ["control", "Ctrl"], ["alt", "Alt"], ["shift", "Shift"]],
  linux: [["super", "Super"], ["control", "Ctrl"], ["alt", "Alt"], ["shift", "Shift"]],
};

/** A stored shortcut, such as "shift+super+KeyA", as the system's own menus write it. */
export function displayShortcut(shortcut: string, system: System = IS_MAC ? "mac" : IS_LINUX ? "linux" : "windows"): string {
  const parts = shortcut.split("+").map((part) => part.trim());
  const names = parts.map((part) => part.toLowerCase().replace(/^ctrl$/, "control").replace(/^option$/, "alt"));
  const modifiers = MODIFIERS[system];
  const keys = parts
    .filter((_, index) => !modifiers.some(([name]) => name === names[index]))
    .map((part) => (part.toLowerCase() === "space" ? "Space" : KEY_SYMBOLS[part] ?? part.replace(/^Key/, "").replace(/^Digit/, "")));
  return [...modifiers.filter(([name]) => names.includes(name)).map(([, shown]) => shown), ...keys].join(system === "mac" ? " " : " + ");
}
