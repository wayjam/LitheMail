import { flush } from "solid-js";

const TRANSITION_DURATION_MS = 400;
const TRANSITION_EASING = "cubic-bezier(0.4, 0, 0.2, 1)";
const MORPH_NAME = "mail-card-morph";

interface ViewTransitionLike {
  finished: Promise<void>;
  skipTransition?: () => void;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => ViewTransitionLike;
};

let activeTransition: ViewTransitionLike | null = null;
let transitionSeq = 0;

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export function isSplitDesktop(): boolean {
  return window.matchMedia?.("(min-width: 680px)").matches ?? false;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

function findMailCard(id: string | null): HTMLElement | null {
  if (!id) return null;
  const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id;
  return document.querySelector<HTMLElement>(`[data-mail-id="${escaped}"]`);
}

function findReaderPane(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".reader-pane");
}

function readBorderRadius(el: HTMLElement | null, fallback: string): string {
  if (!el) return fallback;
  const radius = window.getComputedStyle(el).borderRadius;
  return radius && radius !== "0px" ? radius : "0px";
}

function clearAllMorphNames() {
  for (const el of document.querySelectorAll<HTMLElement>("[data-vt-morph]")) {
    el.style.viewTransitionName = "";
    delete el.dataset.vtMorph;
  }
}

function setMorphName(el: HTMLElement | null) {
  if (!el) return;
  el.style.viewTransitionName = MORPH_NAME;
  el.dataset.vtMorph = "true";
}

function cancelActiveTransition() {
  if (activeTransition) {
    const prev = activeTransition;
    activeTransition = null;
    try {
      prev.skipTransition?.();
    } catch {
      // ignore if already finished
    }
  }
  clearAllMorphNames();
  delete document.documentElement.dataset.vtDir;
}

function runFlipFallback(
  fromRect: DOMRect,
  fromRadius: string,
  targetEl: HTMLElement | null,
): void {
  if (!targetEl || typeof targetEl.animate !== "function") return;
  const toRect = targetEl.getBoundingClientRect();
  if (toRect.width <= 0 || toRect.height <= 0 || fromRect.width <= 0 || fromRect.height <= 0) {
    return;
  }
  const dx = fromRect.left - toRect.left;
  const dy = fromRect.top - toRect.top;
  const sx = fromRect.width / toRect.width;
  const sy = fromRect.height / toRect.height;
  const toRadius = readBorderRadius(targetEl, "0px");

  targetEl.animate(
    [
      {
        transformOrigin: "top left",
        transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
        borderRadius: fromRadius,
      },
      {
        transformOrigin: "top left",
        transform: "translate(0px, 0px) scale(1, 1)",
        borderRadius: toRadius,
      },
    ],
    {
      duration: TRANSITION_DURATION_MS,
      easing: TRANSITION_EASING,
    },
  );
}

/**
 * Shared Element Transition from a message card in the list into the reader detail pane.
 * Synchronously morphs position, size, and border-radius over 400ms.
 */
export function transitionMailOpen(id: string, applyState: () => void): void {
  cancelActiveTransition();

  if (prefersReducedMotion()) {
    applyState();
    return;
  }

  const cardEl = findMailCard(id);
  const readerEl = findReaderPane();
  if (!cardEl || !readerEl) {
    applyState();
    return;
  }

  const doc = document as DocumentWithViewTransition;
  const rootStyle = document.documentElement.style;
  const fromRadius = readBorderRadius(cardEl, "8px");

  if (typeof doc.startViewTransition !== "function") {
    const fromRect = cardEl.getBoundingClientRect();
    applyState();
    void nextFrame().then(() => {
      runFlipFallback(fromRect, fromRadius, findReaderPane());
    });
    return;
  }

  const seq = ++transitionSeq;
  rootStyle.setProperty("--vt-from-radius", fromRadius);
  document.documentElement.dataset.vtDir = "open";
  setMorphName(cardEl);

  const vt = doc.startViewTransition(() => {
    clearAllMorphNames();
    applyState();
    flush();
    const nextReader = findReaderPane();
    if (nextReader) {
      rootStyle.setProperty("--vt-to-radius", readBorderRadius(nextReader, "10px"));
      setMorphName(nextReader);
    }
  });

  activeTransition = vt;
  void vt.finished
    .catch(() => {})
    .finally(() => {
      if (seq === transitionSeq) {
        activeTransition = null;
        clearAllMorphNames();
        delete document.documentElement.dataset.vtDir;
      }
    });
}

/**
 * Reverse Shared Element Transition from the reader detail pane back to the originating card.
 * Restores along the exact original path over 400ms.
 */
export function transitionMailClose(closingId: string | null, applyState: () => void): void {
  cancelActiveTransition();

  if (!closingId || prefersReducedMotion()) {
    applyState();
    return;
  }

  const readerEl = findReaderPane();
  if (!readerEl) {
    applyState();
    return;
  }

  const readerRect = readerEl.getBoundingClientRect();
  if (readerRect.width <= 0 || readerRect.height <= 0) {
    applyState();
    return;
  }

  const doc = document as DocumentWithViewTransition;
  const rootStyle = document.documentElement.style;
  const fromRadius = readBorderRadius(readerEl, "10px");

  if (typeof doc.startViewTransition !== "function") {
    applyState();
    void nextFrame().then(() => {
      const targetCard = findMailCard(closingId);
      targetCard?.scrollIntoView({ block: "nearest" });
      runFlipFallback(readerRect, fromRadius, targetCard);
    });
    return;
  }

  const seq = ++transitionSeq;
  rootStyle.setProperty("--vt-from-radius", fromRadius);
  document.documentElement.dataset.vtDir = "close";
  setMorphName(readerEl);

  const vt = doc.startViewTransition(() => {
    clearAllMorphNames();
    applyState();
    flush();
    const targetCard = findMailCard(closingId);
    if (targetCard) {
      targetCard.scrollIntoView({ block: "nearest" });
      rootStyle.setProperty("--vt-to-radius", readBorderRadius(targetCard, "8px"));
      setMorphName(targetCard);
    }
  });

  activeTransition = vt;
  void vt.finished
    .catch(() => {})
    .finally(() => {
      if (seq === transitionSeq) {
        activeTransition = null;
        clearAllMorphNames();
        delete document.documentElement.dataset.vtDir;
      }
    });
}
