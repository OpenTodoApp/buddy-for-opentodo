import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { favouriteText, listActions, type FavouriteIn, type ListAction, type ListRef } from "./sidebarModel";
import { useDismiss } from "./useDismiss";

/** A list of the sidebar whose menu is open, and where. */
export type ListMenuAt = { list: ListRef; left: number; top: number };

/** What can be done with a project, label, or saved view without opening it. */
export function ListMenu({ at, name, favourite, onChoose, onClose }: {
  at: ListMenuAt;
  name: string;
  favourite: FavouriteIn;
  onChoose: (action: ListAction) => void;
  onClose: () => void;
}) {
  const root = useDismiss<HTMLDivElement>(true, onClose);
  const latest = useRef(onClose);
  latest.current = onClose;
  const texts: Record<ListAction, string> = {
    rename: "Rename…",
    favourite: favouriteText(favourite),
    archive: "Archive…",
    delete: "Delete…",
  };

  // Keeps the menu inside the window.
  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu) return;
    menu.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(at.top, window.innerHeight - menu.offsetHeight - 8))}px`;
  }, [at, root]);

  // The arrows work at once, and closing gives the focus back to where it was.
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.querySelector("button")?.focus({ preventScroll: true });
    return () => before?.focus({ preventScroll: true });
  }, [root]);

  // The row the menu belongs to moves away when the wheel turns or the window changes size. A scroll is not
  // listened to, since pressing a row that is partly hidden scrolls it into view as its menu opens.
  useEffect(() => {
    const away = (event: Event) => {
      if (!(event.target instanceof Node && root.current?.contains(event.target))) latest.current();
    };
    window.addEventListener("wheel", away, { capture: true, passive: true });
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("wheel", away, true);
      window.removeEventListener("resize", away);
    };
  }, [root]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") items[(index + 1) % items.length]?.focus();
    else if (event.key === "ArrowUp") items[(Math.max(index, 0) + items.length - 1) % items.length]?.focus();
    else if (event.key === "Home") items[0]?.focus();
    else if (event.key === "End") items[items.length - 1]?.focus();
    else if (event.key === "Tab") onClose();
    else return;
    event.preventDefault();
  };

  return (
    <div className="toolbar-popover planner-popover" data-menu="list" ref={root} role="menu" aria-label={name} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      {listActions(at.list.kind).map((action) => (
        <button type="button" key={action} role="menuitem" tabIndex={-1} className="toolbar-item" data-danger={action === "delete" || undefined} onClick={() => onChoose(action)}>
          <span>{texts[action]}</span>
        </button>
      ))}
    </div>
  );
}
