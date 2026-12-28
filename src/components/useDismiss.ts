import { useEffect, useRef, type RefObject } from "react";

type Menu = { root: RefObject<HTMLElement | null>; close: () => void };
const menus = new Set<Menu>();

/** Closes an open menu on a click elsewhere, when another one opens, or on Escape without leaving the page. */
export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void): RefObject<T | null> {
  const root = useRef<T>(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const menu: Menu = { root, close: () => latest.current() };
    for (const other of menus) if (!other.root.current?.contains(root.current)) other.close();
    menus.add(menu);
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) latest.current();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    window.addEventListener("mousedown", outside, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      menus.delete(menu);
      window.removeEventListener("mousedown", outside, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return root;
}
