import { describe, expect, it } from "vitest";

import { getHealth } from "./api";

const reply = (body: string, status = 200): typeof fetch => {
  return async () => new Response(body, { status });
};

describe("getHealth", () => {
  it("returns ok for a healthy API", async () => {
    await expect(getHealth({ fetchImpl: reply('{"status":"ok"}') })).resolves.toEqual({
      status: "ok",
    });
  });

  it("reports an unreachable API", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError("connection refused");
    };
    await expect(getHealth({ fetchImpl })).rejects.toMatchObject({ code: "unreachable" });
  });

  it("surfaces the API error shape", async () => {
    const body = '{"error":{"code":"internal_error","message":"Nope","request_id":"abc"}}';
    await expect(getHealth({ fetchImpl: reply(body, 500) })).rejects.toMatchObject({
      code: "internal_error",
      status: 500,
      requestId: "abc",
    });
  });

  it("handles a non-JSON error page", async () => {
    await expect(getHealth({ fetchImpl: reply("<html>", 502) })).rejects.toMatchObject({
      code: "http_error",
      status: 502,
    });
  });

  it("rejects an unexpected success body", async () => {
    await expect(getHealth({ fetchImpl: reply("{}") })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
