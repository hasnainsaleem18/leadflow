import { describe, expect, it } from "vitest";

import { ApiError, createInvite, revokeInvite } from "@/lib/api";

import {
  handleAcceptInvite,
  handleCreateInvite,
  handleRevokeInvite,
  loadInvites,
  type InviteApi,
} from "./service";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const CODE = "a".repeat(43);

function fake(error?: Error) {
  const calls: unknown[] = [];
  const run = async <T>(call: unknown, result: T): Promise<T> => {
    if (error) throw error;
    calls.push(call);
    return result;
  };
  const invite = { id: "i1", email: "sam@example.com", role: "member", expiresAt: "x" } as const;
  const api: InviteApi = {
    list: () => run("list", [invite]),
    create: (_b, input) => run(input, { ...invite, ...input, code: CODE }),
    revoke: (_b, id) => run(id, undefined),
    accept: (code) =>
      run(code, { id: BUSINESS, name: "Acme", role: "member" as const, createdAt: "x" }),
  };
  return { api, calls };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("handleCreateInvite", () => {
  it("sends a tidied address and returns the code", async () => {
    const { api, calls } = fake();
    const state = await handleCreateInvite(api, BUSINESS, form({ email: " Sam@Example.com " }));
    expect(state).toEqual({ status: "created", email: "sam@example.com", code: CODE });
    expect(calls).toEqual([{ email: "sam@example.com", role: "member" }]);
  });

  it("only makes an owner when asked for exactly that", async () => {
    const { api, calls } = fake();
    await handleCreateInvite(api, BUSINESS, form({ email: "a@b.co", role: "owner" }));
    await handleCreateInvite(api, BUSINESS, form({ email: "a@b.co", role: "admin" }));
    expect(calls).toMatchObject([{ role: "owner" }, { role: "member" }]);
  });

  it("rejects a bad address without calling the API", async () => {
    const { api, calls } = fake();
    const state = await handleCreateInvite(api, BUSINESS, form({ email: "nope" }));
    expect(state).toMatchObject({ status: "error", emailError: expect.any(String) });
    expect(calls).toEqual([]);
  });

  it.each([403, 404])("explains a %i as an owner-only action", async (status) => {
    const { api } = fake(new ApiError("x", "x", status));
    const state = await handleCreateInvite(api, BUSINESS, form({ email: "a@b.co" }));
    expect(state).toMatchObject({ message: expect.stringContaining("owner") });
  });
});

describe("loadInvites and handleRevokeInvite", () => {
  it("turns an outage into a message", async () => {
    const { api } = fake(new ApiError("unreachable", "x"));
    await expect(loadInvites(api, BUSINESS)).resolves.toMatchObject({ status: "error" });
    await expect(handleRevokeInvite(api, BUSINESS, "i1")).resolves.toMatchObject({
      status: "error",
    });
  });

  it("treats an already closed invite as revoked", async () => {
    const { api } = fake(new ApiError("not_found", "x", 404));
    await expect(handleRevokeInvite(api, BUSINESS, "i1")).resolves.toEqual({ status: "done" });
  });
});

describe("handleAcceptInvite", () => {
  it("accepts a pasted code with stray spaces", async () => {
    const { api, calls } = fake();
    await expect(handleAcceptInvite(api, form({ code: ` ${CODE}\n` }))).resolves.toEqual({
      status: "done",
    });
    expect(calls).toEqual([CODE]);
  });

  it.each(["", "short", "not a code at all, sorry"])("rejects %j early", async (code) => {
    const { api, calls } = fake();
    await expect(handleAcceptInvite(api, form({ code }))).resolves.toMatchObject({
      status: "error",
    });
    expect(calls).toEqual([]);
  });

  it("explains a refused code", async () => {
    const { api } = fake(new ApiError("invite_invalid", "x", 404));
    await expect(handleAcceptInvite(api, form({ code: CODE }))).resolves.toMatchObject({
      message: expect.stringContaining("invited email"),
    });
  });
});

describe("invite API client", () => {
  const never: typeof fetch = async () => {
    throw new Error("must not be called");
  };

  it("never builds a path from something that is not a UUID", async () => {
    const options = { fetchImpl: never };
    await expect(revokeInvite("t", BUSINESS, "../members", options)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      createInvite("t", "../../me", { email: "a@b.co", role: "member" }, options),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("accepts an empty 204 reply when revoking", async () => {
    const fetchImpl: typeof fetch = async () => new Response(null, { status: 204 });
    await expect(revokeInvite("t", BUSINESS, BUSINESS, { fetchImpl })).resolves.toBeUndefined();
  });
});
