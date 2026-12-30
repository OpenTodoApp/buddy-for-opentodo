import { slotForStep, slotNear, type Slot } from "./reorderModel";
import { useSectionDrag } from "./useSectionDrag";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { CaptureSuggestions } from "./captureSuggestions";
import type { ListMenuAt } from "./ListMenu";
import { favouriteLists, findLists, projectTree, siblingIds, type Finding, type ListCounts, type ListRef, type SavedView, type SidebarChoices } from "./sidebarModel";

const hue = (color: string | null) => (color?.startsWith("#") ? { "--hue": color } as CSSProperties : undefined);

function Mark({ kind, color }: { kind: ListRef["kind"]; color: string | null }) {
  if (kind === "view") return <i className="side-view" style={hue(color)} aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M1 2h8M2.500 5h5M4 8h2" /></svg></i>;
  return <i className={kind === "project" ? "side-dot" : "side-at"} style={hue(color)} aria-hidden="true">{kind === "label" && "@"}</i>;
}

function Head({ name, open, keys, onToggle, onKeys, onNew }: { name: string; open: boolean; keys?: string; onToggle: () => void; onKeys?: () => void; onNew?: () => void }) {
  return (
    <div className="side-head">
      <button type="button" className="side-fold" aria-expanded={open} onClick={onToggle}>{name}</button>
      {onNew && <button type="button" className="side-new" aria-label={`New ${name.toLowerCase().slice(0, -1)}`} title={`New ${name.toLowerCase().slice(0, -1)}`} onClick={onNew}>+</button>}
      {keys && <button type="button" className="side-keys" aria-label={`Find among ${name.toLowerCase()}`} title={`Find (${keys})`} onClick={onKeys}>{keys}</button>}
    </div>
  );
}

function Finder({ suggestions, views, finding, onOpen, onClose }: {
  suggestions: CaptureSuggestions;
  views: readonly SavedView[];
  finding: Finding;
  onOpen: (list: ListRef) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const found = findLists(suggestions, views, finding, text);
  const current = Math.min(index, found.length - 1);
  useEffect(() => input.current?.focus(), [finding]);
  useEffect(() => {
    document.getElementById(`found-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      setIndex(Math.max(0, Math.min(current + (event.key === "ArrowDown" ? 1 : -1), found.length - 1)));
    } else if (event.key === "Enter") {
      const chosen = found[current];
      if (chosen) onOpen({ kind: chosen.kind, id: chosen.id });
    } else if (event.key === "Escape") onClose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const what = finding === "projects" ? "a project" : finding === "labels" ? "a label" : finding === "views" ? "a view" : views.length > 0 ? "a project, label, or view" : "a project or label";
  return (
    <div className="side-finder">
      <input
        ref={input}
        type="text"
        value={text}
        placeholder={`Find ${what}`}
        aria-label={`Find ${what}`}
        aria-controls="side-found"
        aria-activedescendant={current >= 0 ? `found-${current}` : undefined}
        spellCheck={false}
        onChange={(event) => { setText(event.target.value); setIndex(0); }}
        onKeyDown={onKeyDown}
        onBlur={onClose}
      />
      <ul id="side-found" role="listbox">
        {found.map((item, position) => (
          <li
            key={`${item.kind}-${item.id}`}
            id={`found-${position}`}
            role="option"
            aria-selected={position === current}
            className="side-row"
            onMouseMove={() => setIndex(position)}
            onMouseDown={(event) => { event.preventDefault(); onOpen({ kind: item.kind, id: item.id }); }}
          >
            <Mark kind={item.kind} color={item.color} />
            <span>{item.name}</span>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p>{finding === "views" && views.length === 0 ? "No saved views here. Create them in OpenTodo." : "Nothing by that name."}</p>}
    </div>
  );
}

export function Sidebar({ suggestions, views, favourites: account, counts, current, choices, finding, onChoose, onOpen, onFinding, onNew, onMenu, onPlaceLabel, onPlaceProject, children }: {
  suggestions: CaptureSuggestions | null;
  views: readonly SavedView[];
  /** The account's favourites; null when OpenTodo does not share them. */
  favourites: readonly string[] | null;
  counts: ListCounts | null;
  current: ListRef | null;
  choices: SidebarChoices;
  finding: Finding | null;
  onChoose: (choices: SidebarChoices) => void;
  onOpen: (list: ListRef) => void;
  onFinding: (finding: Finding | null) => void;
  onNew: (kind: "project" | "label") => void;
  /** The menu of a list, asked for with a right click or from the keyboard. */
  onMenu: (at: ListMenuAt) => void;
  /** A label put between two others, or at an end. */
  onPlaceLabel: (id: string, slot: Slot) => void;
  /** A project put between two others of the same parent, or at an end. */
  onPlaceProject: (id: string, slot: Slot) => void;
  /** The destinations above the lists. */
  children: ReactNode;
}) {
  const folded = new Set(choices.folded);
  const labelIds = (suggestions?.labels ?? []).map((label) => ({ id: label.id }));
  const labelDrag = useSectionDrag((id, _section, near) => {
    const slot = near && slotNear(labelIds, id, near.id, near.after);
    if (slot) onPlaceLabel(id, slot);
  }, "label");
  // A project moves among the projects of its own parent: moving it to another parent is done in OpenTodo.
  const projectDrag = useSectionDrag((id, _section, near) => {
    const slot = near && slotNear(siblingIds(suggestions?.projects ?? [], id), id, near.id, near.after);
    if (slot) onPlaceProject(id, slot);
  }, "project");
  const fold = (id: string, closed: boolean) => {
    if (closed === folded.has(id)) return;
    onChoose({ ...choices, folded: closed ? [...choices.folded, id] : choices.folded.filter((other) => other !== id) });
  };
  const isCurrent = (kind: ListRef["kind"], id: string) => (current?.kind === kind && current.id === id ? "page" as const : undefined);

  const menuOf = (list: ListRef) => {
    const under = (row: HTMLElement) => {
      const box = row.getBoundingClientRect();
      onMenu({ list, left: box.left + 16, top: box.bottom + 2 });
    };
    return {
      onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
        event.preventDefault();
        // Asked for from the keyboard, it may come without a place.
        if (event.clientX === 0 && event.clientY === 0) under(event.currentTarget);
        else onMenu({ list, left: event.clientX, top: event.clientY });
      },
      onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
        if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
        event.preventDefault();
        under(event.currentTarget);
      },
    };
  };

  const favourites = suggestions ? favouriteLists(suggestions, views, choices, account) : [];

  return (
    <>
      {children}
      <div className="side-lists">
        {suggestions && finding && (
          <Finder suggestions={suggestions} views={views} finding={finding} onOpen={onOpen} onClose={() => onFinding(null)} />
        )}
        {suggestions && !finding && (
          <>
            {favourites.length > 0 && (
              <>
                <Head name="Favourites" open={choices.favouritesOpen} onToggle={() => onChoose({ ...choices, favouritesOpen: !choices.favouritesOpen })} />
                {choices.favouritesOpen && (
                  <ul>
                    {favourites.map((item) => {
                      const count = (item.kind === "project" ? counts?.projects[item.id] : isCurrent("label", item.id) && counts?.labels[item.id]) || 0;
                      return (
                        <li key={`${item.kind}-${item.id}`} {...menuOf({ kind: item.kind, id: item.id })}>
                          <button type="button" className="side-row" aria-current={isCurrent(item.kind, item.id)} onClick={() => onOpen({ kind: item.kind, id: item.id })}>
                            <Mark kind={item.kind} color={item.color} />
                            <span>{item.name}</span>
                            {count > 0 && <b>{count}</b>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
            <Head name="Projects" open={choices.projectsOpen} keys="g ⇧P" onToggle={() => onChoose({ ...choices, projectsOpen: !choices.projectsOpen })} onKeys={() => onFinding("projects")} onNew={() => onNew("project")} />
            {choices.projectsOpen && (
              <ul>
                {projectTree(suggestions.projects, counts?.projects ?? {}, folded).map((row) => (
                  <li
                    key={row.project.id}
                    style={{ "--depth": row.depth } as CSSProperties}
                    {...menuOf({ kind: "project", id: row.project.id })}
                    data-project={row.project.id}
                    data-dragged={projectDrag.drag?.id === row.project.id || undefined}
                    data-drop-before={(projectDrag.drag?.near?.id === row.project.id && projectDrag.drag.id !== row.project.id && !projectDrag.drag.near.after) || undefined}
                    data-drop-after={(projectDrag.drag?.near?.id === row.project.id && projectDrag.drag.id !== row.project.id && projectDrag.drag.near.after) || undefined}
                  >
                    {row.parent && (
                      <button type="button" className="side-twist" tabIndex={-1} aria-label={`${row.folded ? "Show" : "Hide"} the sub-projects of ${row.project.name}`} aria-expanded={!row.folded} onClick={() => fold(row.project.id, !row.folded)} />
                    )}
                    <button
                      type="button"
                      className="side-row"
                      aria-current={isCurrent("project", row.project.id)}
                      data-folded={row.folded || undefined}
                      title="Drag to reorder, or Alt ↑ ↓"
                      {...(siblingIds(suggestions.projects, row.project.id).length > 1 ? projectDrag.handlers(row.project.id) : {})}
                      onClick={() => onOpen({ kind: "project", id: row.project.id })}
                      onKeyDown={(event) => {
                        if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                          event.preventDefault();
                          event.stopPropagation();
                          const step = event.shiftKey ? (event.key === "ArrowUp" ? "top" : "bottom") : event.key === "ArrowUp" ? "up" : "down";
                          const slot = slotForStep(siblingIds(suggestions.projects, row.project.id), row.project.id, step);
                          if (slot) onPlaceProject(row.project.id, slot);
                          return;
                        }
                        if (!row.parent || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
                        event.preventDefault();
                        fold(row.project.id, event.key === "ArrowLeft");
                      }}
                    >
                      <Mark kind="project" color={row.project.color} />
                      <span>{row.project.name}</span>
                      {row.count > 0 && <b>{row.count}</b>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Head name="Labels" open={choices.labelsOpen} keys="g l" onToggle={() => onChoose({ ...choices, labelsOpen: !choices.labelsOpen })} onKeys={() => onFinding("labels")} onNew={() => onNew("label")} />
            {choices.labelsOpen && (
              <ul>
                {suggestions.labels.map((label) => (
                  <li
                    key={label.id}
                    {...menuOf({ kind: "label", id: label.id })}
                    data-label={label.id}
                    data-dragged={labelDrag.drag?.id === label.id || undefined}
                    data-drop-before={(labelDrag.drag?.near?.id === label.id && labelDrag.drag.id !== label.id && !labelDrag.drag.near.after) || undefined}
                    data-drop-after={(labelDrag.drag?.near?.id === label.id && labelDrag.drag.id !== label.id && labelDrag.drag.near.after) || undefined}
                  >
                    <button
                      type="button"
                      className="side-row"
                      aria-current={isCurrent("label", label.id)}
                      title="Drag to reorder, or Alt ↑ ↓"
                      {...(labelIds.length > 1 ? labelDrag.handlers(label.id) : {})}
                      onKeyDown={(event) => {
                        if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const step = event.shiftKey ? (event.key === "ArrowUp" ? "top" : "bottom") : event.key === "ArrowUp" ? "up" : "down";
                        const slot = slotForStep(labelIds, label.id, step);
                        if (slot) onPlaceLabel(label.id, slot);
                      }}
                      onClick={() => onOpen({ kind: "label", id: label.id })}
                    >
                      <Mark kind="label" color={label.color} />
                      <span>{label.name}</span>
                      {isCurrent("label", label.id) && (counts?.labels[label.id] ?? 0) > 0 && <b>{counts!.labels[label.id]}</b>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {views.length > 0 && (
              <Head name="Views" open={choices.viewsOpen} keys="g ⇧V" onToggle={() => onChoose({ ...choices, viewsOpen: !choices.viewsOpen })} onKeys={() => onFinding("views")} />
            )}
            {views.length > 0 && choices.viewsOpen && (
              <ul>
                {views.map((view) => (
                  <li key={view.id} {...menuOf({ kind: "view", id: view.id })}>
                    <button type="button" className="side-row" aria-current={isCurrent("view", view.id)} onClick={() => onOpen({ kind: "view", id: view.id })}>
                      <Mark kind="view" color={view.color} />
                      <span>{view.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </>
  );
}
