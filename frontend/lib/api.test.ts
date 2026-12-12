import { describe, expect, it } from "vitest";

import { createBusiness, getHealth, listBusinesses } from "./api";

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

const wire = {
  id: "b1",
  name: "Acme",
  role: "owner",
  created_at: "2026-12-12T00:00:00Z",
};

function recorder(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, calls, options: { fetchImpl, baseUrl: "http://api.test" } };
}

describe("businesses", () => {
  it("lists with the user's token and maps field names", async () => {
    const { calls, options } = recorder([wire]);
    await expect(listBusinesses("tok", options)).resolves.toEqual([
      { id: "b1", name: "Acme", role: "owner", createdAt: "2026-12-12T00:00:00Z" },
    ]);
    expect(calls[0]).toMatchObject({
      url: "http://api.test/businesses",
      init: { method: "GET", headers: { Authorization: "Bearer tok" }, redirect: "error" },
    });
  });

  it("posts the name as JSON", async () => {
    const { calls, options } = recorder(wire, 201);
    await createBusiness("tok", "Acme", options);
    expect(calls[0]?.init).toMatchObject({
      method: "POST",
      body: '{"name":"Acme"}',
      headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
    });
  });

  it("surfaces a rejected token", async () => {
    const { options } = recorder({ error: { code: "unauthorized", message: "Sign in." } }, 401);
    await expect(listBusinesses("tok", options)).rejects.toMatchObject({
      code: "unauthorized",
      status: 401,
    });
  });

  it.each([{}, [null], [{ ...wire, role: "admin" }], [{ ...wire, id: 7 }]])(
    "rejects an unexpected list body %j",
    async (body) => {
      const { options } = recorder(body);
      await expect(listBusinesses("tok", options)).rejects.toMatchObject({
        code: "invalid_response",
      });
    },
  );
});
