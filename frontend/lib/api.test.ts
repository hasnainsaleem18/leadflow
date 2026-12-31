import { describe, expect, it } from "vitest";

import {
  MAX_NOTE_LENGTH,
  addNote,
  createBusiness,
  deleteNote,
  editLead,
  editNote,
  getBoard,
  getHealth,
  setLeadArchived,
  getLead,
  getStageHistory,
  listBusinesses,
  listLeads,
  listNotes,
  moveLead,
} from "./api";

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
    updated_at: "2026-12-02T09:00:00Z",
    archived_at: null,
    created_at: "2026-12-01T10:00:00Z",
  };

  it("sends search text, encoded, only when there is some", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ items: [], page: 1, page_size: 10, total: 0, has_more: false }));
    };
    const options = { fetchImpl, baseUrl: "http://api.test" };
    await listLeads("tok", BUSINESS, { ...QUERY, q: "a&b=c 100%" }, options);
    await listLeads("tok", BUSINESS, { ...QUERY, q: "" }, options);
    expect(urls[0]).toContain("&q=a%26b%3Dc+100%25");
    expect(urls[1]).not.toContain("q=");
  });

  it("sends filters as repeated parameters and leaves them out when unset", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ items: [], page: 1, page_size: 10, total: 0, has_more: false }));
    };
    const options = { fetchImpl, baseUrl: "http://api.test" };
    await listLeads(
      "tok",
      BUSINESS,
      { ...QUERY, stages: ["new", "won"], sources: ["form"], from: "2026-12-01", to: "2026-12-20" },
      options,
    );
    await listLeads("tok", BUSINESS, { ...QUERY, stages: [], sources: [] }, options);
    const first = new URL(urls[0] ?? "").searchParams;
    expect(first.getAll("stage")).toEqual(["new", "won"]);
    expect(first.getAll("source")).toEqual(["form"]);
    expect(first.get("created_from")).toBe("2026-12-01");
    expect(first.get("created_to")).toBe("2026-12-20");
    expect(urls[1]).not.toMatch(/stage=|source=|created_/);
  });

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

describe("getBoard and moveLead", () => {
  const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
  const LEAD = "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d";
  const STAGES = ["new", "contacted", "qualified", "proposal", "won", "lost"];
  const wire = {
    id: LEAD,
    name: "Sam",
    email: null,
    phone: null,
    company: null,
    message: null,
    source: "form",
    duplicate_of: null,
    consented_at: null,
    stage: "new",
    stage_changed_at: "2026-12-02T09:00:00Z",
    updated_at: "2026-12-02T09:00:00Z",
    archived_at: null,
    created_at: "2026-12-01T10:00:00Z",
  };
  const columns = (overrides: Record<string, unknown> = {}) =>
    STAGES.map((stage) => ({
      stage,
      total: stage === "new" ? 1 : 0,
      items: stage === "new" ? [wire] : [],
      has_more: false,
      ...(overrides[stage] as object | undefined),
    }));

  it("asks for a capped board and parses every column", async () => {
    const { options, calls } = recorder({ columns: columns() });
    const board = await getBoard("tok", BUSINESS, 7, options);
    expect(calls[0]?.url).toBe(`http://api.test/businesses/${BUSINESS}/leads/board?per_stage=7`);
    expect(board.columns.map((c) => c.stage)).toEqual(STAGES);
    expect(board.columns[0]).toMatchObject({ total: 1, hasMore: false });
    expect(board.columns[0]?.items[0]).toMatchObject({ id: LEAD, stage: "new", stageChangedAt: wire.stage_changed_at });
  });

  it.each([
    ["too few columns", { columns: columns().slice(0, 5) }],
    ["columns out of order", { columns: [...columns()].reverse() }],
    ["no columns", {}],
    ["a lead in the wrong column", { columns: columns({ won: { total: 1, items: [wire] } }) }],
    ["a bad total", { columns: columns({ new: { total: "1" } }) }],
    ["a bad lead", { columns: columns({ new: { items: [{ ...wire, stage: "archived" }] } }) }],
  ])("refuses a board with %s", async (_name, body) => {
    const { options } = recorder(body);
    await expect(getBoard("tok", BUSINESS, 20, options)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("refuses a business id that is not a UUID before any request", async () => {
    const { options, calls } = recorder({ columns: columns() });
    await expect(getBoard("tok", "../x", 20, options)).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(0);
  });

  it("moves a lead with a PATCH and returns it", async () => {
    const { options, calls } = recorder({ ...wire, stage: "won" });
    const moved = await moveLead("tok", BUSINESS, LEAD, "won", options);
    expect(calls[0]?.url).toBe(`http://api.test/businesses/${BUSINESS}/leads/${LEAD}/stage`);
    expect(calls[0]?.init.method).toBe("PATCH");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ stage: "won" });
    expect(moved.stage).toBe("won");
  });

  it("refuses a lead id that is not a UUID before any request", async () => {
    const { options, calls } = recorder(wire);
    await expect(moveLead("tok", BUSINESS, "1/../../x", "won", options)).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(0);
  });

  it("passes the API's refusal through", async () => {
    const { options } = recorder({ error: { code: "not_found", message: "Not found." } }, 404);
    await expect(moveLead("tok", BUSINESS, LEAD, "won", options)).rejects.toMatchObject({ status: 404 });
  });

  it("reads one lead from its own path", async () => {
    const { options, calls } = recorder(wire);
    const lead = await getLead("tok", BUSINESS, LEAD, options);
    expect(calls[0]?.url).toBe(`http://api.test/businesses/${BUSINESS}/leads/${LEAD}`);
    expect(calls[0]?.init.method ?? "GET").toBe("GET");
    expect(lead).toMatchObject({ id: LEAD, name: "Sam", stage: "new", duplicateOf: null });
  });

  it("refuses a bad lead id before any request, for the lead and its history", async () => {
    const { options, calls } = recorder(wire);
    await expect(getLead("tok", BUSINESS, "../x", options)).rejects.toMatchObject({ status: 404 });
    await expect(getStageHistory("tok", BUSINESS, "../x", options)).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(0);
  });

  it("rejects a lead with an unknown stage", async () => {
    const { options } = recorder({ ...wire, stage: "archived" });
    await expect(getLead("tok", BUSINESS, LEAD, options)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("parses the stage history, including a deleted member", async () => {
    const change = {
      id: "c1",
      lead_id: LEAD,
      from_stage: "new",
      to_stage: "contacted",
      changed_by: null,
      changed_at: "2026-12-02T09:00:00Z",
    };
    const { options, calls } = recorder([change]);
    const history = await getStageHistory("tok", BUSINESS, LEAD, options);
    expect(calls[0]?.url).toBe(`http://api.test/businesses/${BUSINESS}/leads/${LEAD}/stage-history`);
    expect(history).toEqual([
      { id: "c1", leadId: LEAD, fromStage: "new", toStage: "contacted", changedBy: null, changedAt: "2026-12-02T09:00:00Z" },
    ]);
  });

  it.each([
    ["not a list", { items: [] }],
    ["an unknown stage", [{ id: "c", lead_id: "l", from_stage: "new", to_stage: "gone", changed_at: "x" }]],
    ["a missing time", [{ id: "c", lead_id: "l", from_stage: "new", to_stage: "won" }]],
  ])("rejects a history that is %s", async (_label, body) => {
    const { options } = recorder(body);
    await expect(getStageHistory("tok", BUSINESS, LEAD, options)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});

describe("notes", () => {
  const B = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
  const L = "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d";
  const N = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  const note = {
    id: N,
    lead_id: L,
    author_id: null,
    body: "Called back",
    created_at: "2026-12-30T09:00:00Z",
    updated_at: "2026-12-30T09:30:00Z",
  };

  it("lists notes, asks for the most the API allows and maps field names", async () => {
    const { options, calls } = recorder({ items: [note], total: 3, has_more: true });
    const page = await listNotes("tok", B, L, options);
    expect(calls[0]?.url).toBe(`http://api.test/businesses/${B}/leads/${L}/notes?limit=100`);
    expect(page).toEqual({
      items: [
        { id: N, leadId: L, authorId: null, body: "Called back", createdAt: note.created_at, updatedAt: note.updated_at },
      ],
      total: 3,
      hasMore: true,
    });
  });

  it.each([
    ["not a page", []],
    ["a missing total", { items: [], has_more: false }],
    ["a note without text", { items: [{ ...note, body: 5 }], total: 1, has_more: false }],
    ["a note with a numeric author", { items: [{ ...note, author_id: 7 }], total: 1, has_more: false }],
  ])("rejects notes that are %s", async (_label, body) => {
    const { options } = recorder(body);
    await expect(listNotes("tok", B, L, options)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("posts only the text; the author is never sent", async () => {
    const { options, calls } = recorder(note, 201);
    await addNote("tok", B, L, "Called back", options);
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ body: "Called back" });
  });

  it("patches one note by id", async () => {
    const { options, calls } = recorder(note);
    await editNote("tok", B, L, N, "New text", options);
    expect(calls[0]).toMatchObject({ url: `http://api.test/businesses/${B}/leads/${L}/notes/${N}` });
    expect(calls[0]?.init.method).toBe("PATCH");
  });

  it("deletes with no response body and surfaces a 403", async () => {
    const calls: string[] = [];
    const ok: typeof fetch = async (url, init) => {
      calls.push(`${init?.method} ${String(url)}`);
      return new Response(null, { status: 204 });
    };
    await expect(deleteNote("tok", B, L, N, { fetchImpl: ok, baseUrl: "http://api.test" })).resolves.toBeUndefined();
    expect(calls).toEqual([`DELETE http://api.test/businesses/${B}/leads/${L}/notes/${N}`]);
    const { options } = recorder({ error: { code: "forbidden", message: "No." } }, 403);
    await expect(deleteNote("tok", B, L, N, options)).rejects.toMatchObject({ status: 403 });
  });

  it("refuses ids that are not UUIDs before any request", async () => {
    const { options, calls } = recorder(note);
    await expect(listNotes("tok", B, "../x", options)).rejects.toMatchObject({ status: 404 });
    await expect(editNote("tok", B, L, "../x", "t", options)).rejects.toMatchObject({ status: 404 });
    await expect(deleteNote("tok", "nope", L, N, options)).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(0);
  });

  it("exports the limit the API enforces", () => {
    expect(MAX_NOTE_LENGTH).toBe(5000);
  });
});

describe("editing and archiving leads", () => {
  const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
  const LEAD = "0f0e0d0c-0b0a-4908-8706-050403020100";
  const wire = {
    id: LEAD,
    name: "Sam",
    email: "sam@example.com",
    phone: null,
    company: null,
    message: null,
    source: "form",
    duplicate_of: null,
    consented_at: null,
    stage: "new",
    stage_changed_at: "2026-12-02T09:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-31T09:00:00Z",
    archived_at: null,
  };
  const options = (reply: Response, seen: { url?: string; init?: RequestInit } = {}) => ({
    baseUrl: "http://api.test",
    fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen.url = String(url);
      seen.init = init;
      return reply;
    }) as typeof fetch,
  });

  it("sends only the changed fields to the lead's own address", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const lead = await editLead("tok", BUSINESS, LEAD, { company: null, name: "Samuel" }, options(
      new Response(JSON.stringify({ ...wire, name: "Samuel" })),
      seen,
    ));
    expect(seen.url).toBe(`http://api.test/businesses/${BUSINESS}/leads/${LEAD}`);
    expect(seen.init?.method).toBe("PATCH");
    expect(JSON.parse(String(seen.init?.body))).toEqual({ company: null, name: "Samuel" });
    expect(lead).toMatchObject({ name: "Samuel", archivedAt: null, updatedAt: wire.updated_at });
  });

  it("archives and restores with POST and reads the archive time", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const archived = await setLeadArchived("tok", BUSINESS, LEAD, true, options(
      new Response(JSON.stringify({ ...wire, archived_at: "2026-12-31T10:00:00Z" })),
      seen,
    ));
    expect(seen.url).toBe(`http://api.test/businesses/${BUSINESS}/leads/${LEAD}/archive`);
    expect(seen.init?.method).toBe("POST");
    expect(archived.archivedAt).toBe("2026-12-31T10:00:00Z");
    await setLeadArchived("tok", BUSINESS, LEAD, false, options(new Response(JSON.stringify(wire)), seen));
    expect(seen.url).toBe(`http://api.test/businesses/${BUSINESS}/leads/${LEAD}/restore`);
  });

  it("refuses an id that is not a UUID before calling the API", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response("{}");
    };
    await expect(editLead("tok", BUSINESS, "../x", { name: "x" }, { fetchImpl })).rejects.toMatchObject({ status: 404 });
    await expect(setLeadArchived("tok", BUSINESS, "../x", true, { fetchImpl })).rejects.toMatchObject({ status: 404 });
    expect(called).toBe(false);
  });

  it("keeps the API's error code, so the screen can explain an archived lead", async () => {
    const reply = new Response(JSON.stringify({ error: { code: "lead_archived", message: "no" } }), { status: 409 });
    await expect(editLead("tok", BUSINESS, LEAD, { name: "x" }, options(reply))).rejects.toMatchObject({
      code: "lead_archived",
      status: 409,
    });
  });

  it("rejects a lead with no update time as an unexpected response", async () => {
    const { updated_at: _gone, ...broken } = wire;
    await expect(setLeadArchived("tok", BUSINESS, LEAD, true, options(new Response(JSON.stringify(broken))))).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("asks only for archived leads when the query says so", async () => {
    const seen: { url?: string } = {};
    const empty = new Response(JSON.stringify({ items: [], page: 1, page_size: 10, total: 0, has_more: false }));
    await listLeads("tok", BUSINESS, { page: 1, pageSize: 10, sort: "name", order: "asc", archived: "only" }, options(empty, seen));
    expect(seen.url).toContain("&archived=only");
  });
});
