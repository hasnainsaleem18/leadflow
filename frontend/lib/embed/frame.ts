/** Message the hosted form sends to a page that embeds it, so the page can size the frame. */
export interface HeightMessage {
  type: "leadflow:height";
  height: number;
}

export interface FrameEnv {
  /** True when this page sits inside another page. */
  framed: boolean;
  parent: { postMessage(message: HeightMessage, targetOrigin: string): void };
  /** The height of the page's content (not of the frame, which would never shrink). */
  contentHeight(): number;
  /** Calls back whenever the content may have resized; returns a function that stops it. */
  watch(callback: () => void): () => void;
}

/** Tells the embedding page how tall the form is, now and whenever it changes.
 *
 * The target origin is "*" because the embedding site is unknown (the frame sends no Referer).
 * The message holds one number and nothing about the visitor, so any listener learns nothing
 * it could not see by looking at the frame. Returns a function that stops reporting. */
export function startHeightReporting(env: FrameEnv): () => void {
  if (!env.framed) return () => {};
  let last = -1;
  const report = () => {
    const height = Math.ceil(env.contentHeight());
    if (!Number.isFinite(height) || height <= 0 || height === last) return;
    last = height;
    env.parent.postMessage({ type: "leadflow:height", height }, "*");
  };
  report();
  return env.watch(report);
}

/** The environment of the real browser page. */
export function browserFrameEnv(): FrameEnv {
  return {
    framed: window.parent !== window,
    parent: window.parent,
    contentHeight: () => document.body.getBoundingClientRect().height,
    watch(callback) {
      const observer = new ResizeObserver(callback);
      observer.observe(document.body);
      return () => observer.disconnect();
    },
  };
}
