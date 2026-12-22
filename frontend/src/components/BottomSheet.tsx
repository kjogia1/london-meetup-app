import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

export type Snap = "peek" | "half" | "full";
export const SNAP_ORDER: Snap[] = ["peek", "half", "full"];

/** Visible height of the sheet for each snap, in px. */
export function snapHeights(vh: number): Record<Snap, number> {
  return {
    peek: Math.max(120, Math.round(vh * 0.18)),
    half: Math.round(vh * 0.48),
    full: Math.round(vh * 0.9),
  };
}

interface Props {
  snap: Snap;
  onSnapChange: (s: Snap) => void;
  header: ReactNode;
  children: ReactNode;
  isDesktop: boolean;
  /** When this value changes, the sheet content scrolls back to the top. */
  resetKey?: string;
}

export function useIsDesktop() {
  const query = "(min-width: 768px)";
  const [isDesktop, set] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const l = () => set(mq.matches);
    mq.addEventListener("change", l);
    return () => mq.removeEventListener("change", l);
  }, []);
  return isDesktop;
}

export function useViewportHeight() {
  const [vh, setVh] = useState(() => (typeof window !== "undefined" ? window.innerHeight : 800));
  useEffect(() => {
    const l = () => setVh(window.visualViewport?.height ?? window.innerHeight);
    window.addEventListener("resize", l);
    window.visualViewport?.addEventListener("resize", l);
    return () => {
      window.removeEventListener("resize", l);
      window.visualViewport?.removeEventListener("resize", l);
    };
  }, []);
  return vh;
}

export default function BottomSheet({ snap, onSnapChange, header, children, isDesktop, resetKey }: Props) {
  const vh = useViewportHeight();
  const heights = snapHeights(vh);
  const [dragH, setDragH] = useState<number | null>(null);
  const drag = useRef<{ startY: number; startH: number; moved: boolean; lastY: number; lastT: number; v: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (isDesktop) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startH: heights[snap], moved: false, lastY: e.clientY, lastT: performance.now(), v: 0 };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = d.startY - e.clientY;
    if (Math.abs(dy) > 4) d.moved = true;
    const now = performance.now();
    d.v = (d.lastY - e.clientY) / Math.max(1, now - d.lastT);
    d.lastY = e.clientY;
    d.lastT = now;
    setDragH(Math.min(heights.full, Math.max(heights.peek * 0.6, d.startH + dy)));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      // tap cycles peek -> half -> full -> half
      const next: Snap = snap === "peek" ? "half" : snap === "half" ? "full" : "half";
      onSnapChange(next);
      setDragH(null);
      return;
    }
    const h = dragH ?? heights[snap];
    // Project with a little fling velocity
    const projected = h + d.v * 120;
    let best: Snap = "peek";
    let bestD = Infinity;
    for (const s of SNAP_ORDER) {
      const dist = Math.abs(heights[s] - projected);
      if (dist < bestD) {
        bestD = dist;
        best = s;
      }
    }
    onSnapChange(best);
    setDragH(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = SNAP_ORDER.indexOf(snap);
    if (e.key === "ArrowUp" && i < 2) onSnapChange(SNAP_ORDER[i + 1]);
    if (e.key === "ArrowDown" && i > 0) onSnapChange(SNAP_ORDER[i - 1]);
  };

  const scrollToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, []);
  // Keep the sheet scrolled to the top when it is collapsed/expanded or the stage changes.
  useEffect(() => {
    scrollToTop();
    const t1 = window.setTimeout(scrollToTop, 50);
    const t2 = window.setTimeout(scrollToTop, 400);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [snap, resetKey, scrollToTop]);
  useEffect(() => {
    if (snap === "peek") scrollToTop();
  }, [snap, scrollToTop]);

  if (isDesktop) {
    return (
      <aside className="absolute inset-y-0 left-0 z-20 flex w-[400px] flex-col border-r border-slate-200 bg-white shadow-xl" aria-label="Meetup panel">
        <div className="shrink-0 border-b border-slate-100">{header}</div>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </aside>
    );
  }

  const h = dragH ?? heights[snap];
  return (
    <section
      className={`absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-2xl bg-white shadow-[0_-4px_24px_rgb(15_23_42/0.18)] ${dragH === null ? "transition-[height] duration-300 ease-out" : ""}`}
      style={{ height: h, paddingBottom: "env(safe-area-inset-bottom)" }}
      aria-label="Meetup panel"
      data-snap={snap}
    >
      <div
        className="shrink-0 cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        role="button"
        tabIndex={0}
        aria-label={`Panel is ${snap}. Tap or drag to resize.`}
      >
        <div className="flex justify-center pb-1 pt-2.5">
          <div className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>
        {header}
      </div>
      <div ref={scrollRef} className={`min-h-0 flex-1 overscroll-contain ${snap === "peek" ? "overflow-hidden" : "overflow-y-auto"}`}>
        {children}
      </div>
    </section>
  );
}
