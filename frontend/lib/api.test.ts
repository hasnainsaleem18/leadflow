import { describe, expect, it } from "vitest";

import { createBusiness, getHealth, listBusinesses, listLeads } from "./api";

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

describe("listLeads", () => {
  const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
  const QUERY = { page: 2, pageSize: 10, sort: "name", order: "asc" } as const;
  const wire = {
    id: "l1",
    name: "Sam",
    email: "sam@example.com",
    phone: null,
    company: "Acme",
    message: null,
    source: "form",
    duplicate_of: null,
    consented_at: null,
    stage: "contacted",
    stage_changed_at: "2026-12-02T09:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
  };

  it("sends the query and parses the page", async () => {
    let url = "";
    let auth: string | undefined = "";
    const fetchImpl: typeof fetch = async (input, init) => {
      url = String(input);
      auth = (init?.headers as Record<string, string | undefined>).Authorization;
      return new Response(
        JSON.stringify({ items: [wire], page: 2, page_size: 10, total: 11, has_more: false }),
      );
    };
    const page = await listLeads("tok", BUSINESS, QUERY, { fetchImpl, baseUrl: "http://api.test" });
    expect(url).toBe(`http://api.test/businesses/${BUSINESS}/leads?page=2&page_size=10&sort=name&order=asc`);
    expect(auth).toBe("Bearer tok");
    expect(page).toMatchObject({ page: 2, pageSize: 10, total: 11, hasMore: false });
    expect(page.items[0]).toMatchObject({
      name: "Sam",
      email: "sam@example.com",
      duplicateOf: null,
      stage: "contacted",
      stageChangedAt: "2026-12-02T09:00:00Z",
    });
  });

  it("refuses an id that is not a UUID before calling the API", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response("{}");
    };
    await expect(listLeads("tok", "../x", QUERY, { fetchImpl })).rejects.toMatchObject({ status: 404 });
    expect(called).toBe(false);
  });

  it.each([
    ["a missing list", { page: 1, page_size: 1, total: 0, has_more: false }],
    ["a lead with an unknown source", { items: [{ ...wire, source: "magic" }], page: 1, page_size: 1, total: 1, has_more: false }],
    ["a lead with an unknown stage", { items: [{ ...wire, stage: "archived" }], page: 1, page_size: 1, total: 1, has_more: false }],
    ["a lead with no stage", { items: [{ ...wire, stage: undefined }], page: 1, page_size: 1, total: 1, has_more: false }],
    ["a lead with no stage time", { items: [{ ...wire, stage_changed_at: null }], page: 1, page_size: 1, total: 1, has_more: false }],
    ["a lead with a numeric name", { items: [{ ...wire, name: 5 }], page: 1, page_size: 1, total: 1, has_more: false }],
    ["a non-numeric total", { items: [], page: 1, page_size: 1, total: "1", has_more: false }],
  ])("rejects %s", async (_label, body) => {
    const fetchImpl: typeof fetch = async () => new Response(JSON.stringify(body));
    await expect(listLeads("tok", BUSINESS, QUERY, { fetchImpl })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("passes a 404 through", async () => {
    const body = '{"error":{"code":"not_found","message":"Not found"}}';
    await expect(listLeads("tok", BUSINESS, QUERY, { fetchImpl: reply(body, 404) })).rejects.toMatchObject({
      status: 404,
    });
  });
});
