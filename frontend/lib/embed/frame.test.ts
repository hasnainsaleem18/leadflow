import { describe, expect, it } from "vitest";

import { startHeightReporting, type FrameEnv, type HeightMessage } from "./frame";

function fakeEnv(framed: boolean, height = 500) {
  const sent: Array<{ message: HeightMessage; target: string }> = [];
  let callback: (() => void) | null = null;
  let stopped = false;
  const env: FrameEnv & { height: number } = {
    framed,
    height,
    parent: { postMessage: (message, target) => sent.push({ message, target }) },
    contentHeight() {
      return this.height;
    },
    watch(cb) {
      callback = cb;
      return () => {
        stopped = true;
      };
    },
  };
  return { env, sent, resize: () => callback?.(), isStopped: () => stopped };
}

describe("startHeightReporting", () => {
  it("does nothing when the page is not in a frame", () => {
    const { env, sent } = fakeEnv(false);
    startHeightReporting(env)();
    expect(sent).toEqual([]);
  });

  it("reports the height at once and again when it changes", () => {
    const { env, sent, resize } = fakeEnv(true, 480.2);
    startHeightReporting(env);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({ message: { type: "leadflow:height", height: 481 }, target: "*" });
    env.height = 700;
    resize();
    expect(sent.at(-1)?.message.height).toBe(700);
  });

  it("does not repeat an unchanged height", () => {
    const { env, sent, resize } = fakeEnv(true);
    startHeightReporting(env);
    resize();
    resize();
    expect(sent).toHaveLength(1);
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])("ignores a height of %s", (height) => {
    const { env, sent } = fakeEnv(true, height);
    startHeightReporting(env);
    expect(sent).toEqual([]);
  });

  it("sends only the type and the height", () => {
    const { env, sent } = fakeEnv(true);
    startHeightReporting(env);
    expect(Object.keys(sent[0]?.message ?? {}).sort()).toEqual(["height", "type"]);
  });

  it("stops watching when cleaned up", () => {
    const { env, isStopped } = fakeEnv(true);
    startHeightReporting(env)();
    expect(isStopped()).toBe(true);
  });
});
