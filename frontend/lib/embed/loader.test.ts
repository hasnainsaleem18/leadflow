import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(fileURLToPath(new URL("../../public/embed.js", import.meta.url)), "utf8");
const KEY = `lf_${"0f".repeat(16)}`;

type Frame = { attrs: Record<string, string>; style: { cssText: string; height: string }; src: string; title: string };
type Listener = (event: { source: unknown; origin: string; data: unknown }) => void;

/** Runs public/embed.js against a minimal fake page. */
function run(attributes: Record<string, string>, src = "https://app.example.com/embed.js") {
  const listeners: Listener[] = [];
  const inserted: Array<{ attrs: Record<string, string>; style: { cssText: string; height: string }; [k: string]: unknown }> = [];
  const contentWindow = {};
  const warnings: string[] = [];
  const script = {
    src,
    getAttribute: (name: string) => attributes[name] ?? null,
    nextSibling: null,
    parentNode: { insertBefore: (node: (typeof inserted)[number]) => inserted.push(node) },
  };
  const document = {
    currentScript: script,
    createElement: () => {
      const attrs: Record<string, string> = {};
      return {
        attrs,
        style: { cssText: "", height: "" },
        contentWindow,
        setAttribute: (k: string, v: string) => (attrs[k] = v),
      } as unknown as (typeof inserted)[number];
    },
  };
  const window = { addEventListener: (_: string, fn: Listener) => listeners.push(fn), console: { warn: (m: string) => warnings.push(m) } };
  vm.runInNewContext(SOURCE, { document, window, URL, isFinite, Math, console: window.console });
  return { frame: inserted[0] as Frame, count: () => inserted.length, contentWindow, send: (e: Parameters<Listener>[0]) => listeners.forEach((l) => l(e)), warnings, listeners };
}

describe("embed.js", () => {
  it("adds a sandboxed frame that points at the address the script came from", () => {
    const { frame } = run({ "data-leadflow-form": KEY });
    expect(frame.src).toBe(`https://app.example.com/f/${KEY}`);
    expect(frame.attrs.sandbox).toBe("allow-scripts allow-same-origin allow-forms");
    expect(frame.attrs.referrerpolicy).toBe("no-referrer");
    expect(frame.title).toBe("Contact form");
  });

  it("does not follow the page it is embedded in or the script's path", () => {
    const { frame } = run({ "data-leadflow-form": KEY }, "https://cdn.example.net:8443/some/where/embed.js?v=1");
    expect(frame.src).toBe(`https://cdn.example.net:8443/f/${KEY}`);
  });

  it.each(["", "lf_short", `${KEY}"`, `lf_${"G".repeat(32)}`])("refuses the key %j", (key) => {
    const { count, warnings } = run({ "data-leadflow-form": key });
    expect(count()).toBe(0);
    expect(warnings).toHaveLength(1);
  });

  it("refuses a script address that is not http(s)", () => {
    expect(run({ "data-leadflow-form": KEY }, "data:text/javascript,1").count()).toBe(0);
    expect(run({ "data-leadflow-form": KEY }, "not a url").count()).toBe(0);
  });

  it("resizes the frame for a message from that frame and address", () => {
    const { frame, contentWindow, send } = run({ "data-leadflow-form": KEY });
    send({ source: contentWindow, origin: "https://app.example.com", data: { type: "leadflow:height", height: 812.4 } });
    expect(frame.style.height).toBe("813px");
  });

  it("keeps the height within sane bounds", () => {
    const { frame, contentWindow, send } = run({ "data-leadflow-form": KEY });
    const post = (height: unknown) =>
      send({ source: contentWindow, origin: "https://app.example.com", data: { type: "leadflow:height", height } });
    post(5);
    expect(frame.style.height).toBe("200px");
    post(10_000_000);
    expect(frame.style.height).toBe("4000px");
  });

  it("ignores messages from other windows, other origins and malformed data", () => {
    const { frame, contentWindow, send } = run({ "data-leadflow-form": KEY });
    const good = { type: "leadflow:height", height: 700 };
    send({ source: {}, origin: "https://app.example.com", data: good });
    send({ source: contentWindow, origin: "https://evil.example", data: good });
    send({ source: contentWindow, origin: "https://app.example.com", data: null });
    send({ source: contentWindow, origin: "https://app.example.com", data: { type: "other", height: 700 } });
    for (const height of ["700", Number.NaN, Number.POSITIVE_INFINITY, undefined, {}]) {
      send({ source: contentWindow, origin: "https://app.example.com", data: { type: "leadflow:height", height } });
    }
    expect(frame.style.height).toBe("");
  });

  it("uses the title the page asks for, as plain text", () => {
    const { frame } = run({ "data-leadflow-form": KEY, "data-title": "Ask us <b>anything</b>" });
    expect(frame.title).toBe("Ask us <b>anything</b>"); // set as a property, never parsed as HTML
  });
});
