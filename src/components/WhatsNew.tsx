import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

const SLIDES = [
  { clip: "objectives", title: "Keep your objectives in sight", text: "Write up to five for this quarter, this week, and next week, check them off, and carry over what is still open. The calendar's Plan shows them above the days." },
  { clip: "views", title: "Your saved views", text: "The list views you made in OpenTodo are in the sidebar. Open one and work on its tasks as in any list." },
  { clip: "focus", title: "Today's focus comes first", text: "The tasks you pick for Today's focus in the OpenTodo web app now lead your Today and the tray panel, in the same order." },
  { clip: "menu", title: "A menu on projects and labels", text: "Right-click one in the sidebar to rename it, add it to Favourites, or delete it, and to archive a project." },
  { clip: "signin", title: "Sign in with your password", text: "Connect with your server, e-mail, and password, and your two-factor code if you use one. No token to copy." },
  { clip: "opens", title: "Quick Add opens where you want", text: "In Settings, choose where you left it, the center of a screen, or right at the pointer." },
];
const OPEN = "buddy-for-opentodo-whats-new";

/** Asks the screen already on view to show the news again. */
export const showWhatsNew = () => window.dispatchEvent(new Event(OPEN));

/** Shows the news once after an update, and again when asked for. */
export function WhatsNew() {
  const [index, setIndex] = useState<number | null>(null);
  const next = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setIndex(null);
    void invoke("whats_new_seen").catch(() => undefined);
  }, []);

  useEffect(() => {
    void invoke<boolean>("whats_new_due").then((due) => { if (due) setIndex(0); }).catch(() => undefined);
    const open = () => setIndex(0);
    window.addEventListener(OPEN, open);
    return () => window.removeEventListener(OPEN, open);
  }, []);

  const shown = index !== null;
  useEffect(() => {
    if (!shown) return;
    next.current?.focus();
    // The screen behind keeps still while this one is up.
    const keys = (event: KeyboardEvent) => {
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const step = event.key === "ArrowRight" ? 1 : -1;
        setIndex((at) => at === null ? at : Math.max(0, Math.min(SLIDES.length - 1, at + step)));
      }
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [shown, close]);

  if (index === null) return null;
  const slide = SLIDES[index]!;
  const last = index === SLIDES.length - 1;
  const media = `${import.meta.env.BASE_URL}whats-new/${slide.clip}`;
  return (
    <div className="whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
      <div className="whats-new-card">
        <picture key={slide.clip}>
          <source srcSet={`${media}.jpg`} media="(prefers-reduced-motion: reduce)" />
          <img src={`${media}.gif`} alt="" width={840} height={570} />
        </picture>
        <div className="whats-new-words" aria-live="polite">
          <p>What's new</p>
          <h2 id="whats-new-title">{slide.title}</h2>
          <p>{slide.text}</p>
        </div>
        <footer>
          <button type="button" className="whats-new-skip" onClick={close}>Skip</button>
          <div className="whats-new-dots" role="group" aria-label="Pages">
            {SLIDES.map((item, at) => (
              <button type="button" key={item.clip} aria-label={item.title} aria-current={at === index ? "step" : undefined} onClick={() => setIndex(at)} />
            ))}
          </div>
          <button type="button" ref={next} className="whats-new-next" onClick={() => last ? close() : setIndex(index + 1)}>{last ? "Done" : "Next"}</button>
        </footer>
      </div>
    </div>
  );
}
