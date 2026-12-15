import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

const SLIDES = [
  { clip: "bulk", title: "Change many tasks at once", text: "Press x on a task, mark a few more, then complete them or set their date, priority, project, or label together." },
  { clip: "habits", title: "Habits, complete", text: "Make a habit, log it with a tap, and watch your streaks and your week grow. Graduate a habit when it has become yours." },
  { clip: "fields", title: "Your own fields on a task", text: "The fields you defined in OpenTodo, such as a client, a cost, or a stage, show on the task and change in place." },
  { clip: "split", title: "Change a repeating task from a date on", text: "Open a coming date in the calendar and choose Change from here on to give the series a new time or rhythm." },
  { clip: "journal", title: "Your days in a Journal", text: "Beside List in Notes, Journal shows your daily notes one after another, with the calendar beside them." },
  { clip: "settings", title: "More of OpenTodo in Settings", text: "Notification channels, your weekly digest, e-mail to task, calendar subscriptions, connected apps, your picture, and an export of your data." },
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
