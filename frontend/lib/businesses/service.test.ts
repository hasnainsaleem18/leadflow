import { describe, expect, it } from "vitest";

import { ApiError, type Business } from "@/lib/api";

import { handleCreateBusiness, loadBusinesses, type BusinessApi } from "./service";

const acme: Business = { id: "b1", name: "Acme", role: "owner", createdAt: "2026-12-12T00:00:00Z" };

function fake(options: { existing?: Business[]; listError?: Error; createError?: Error } = {}) {
  const created: string[] = [];
  const api: BusinessApi = {
    async list() {
      if (options.listError) throw options.listError;
      return options.existing ?? [];
    },
    async create(name) {
      if (options.createError) throw options.createError;
      created.push(name);
      return { ...acme, name };
    },
  };
  return { api, created };
}

function form(name: string): FormData {
  const data = new FormData();
  data.set("name", name);
  return data;
}

describe("handleCreateBusiness", () => {
  it("creates the first business with a trimmed name", async () => {
    const { api, created } = fake();
    await expect(handleCreateBusiness(api, form("  Acme  "))).resolves.toEqual({ status: "done" });
    expect(created).toEqual(["Acme"]);
  });

  it.each(["", "   ", "a".repeat(121), "Ac\u0000me", "Acme\nLtd"])(
    "rejects %j without calling the API",
    async (name) => {
      const { api, created } = fake({ listError: new Error("must not be called") });
      const state = await handleCreateBusiness(api, form(name));
      expect(state).toMatchObject({ status: "error", nameError: expect.any(String) });
      expect(created).toEqual([]);
    },
  );

  it("counts an emoji as one character, like the API", async () => {
    const { api, created } = fake();
    await handleCreateBusiness(api, form("🌱".repeat(120)));
    expect(created).toHaveLength(1);
  });

  it("does not create a second business when the form is sent again", async () => {
    const { api, created } = fake({ existing: [acme] });
    await expect(handleCreateBusiness(api, form("Again"))).resolves.toEqual({ status: "done" });
    expect(created).toEqual([]);
  });

  it.each([
    [new ApiError("unreachable", "x"), "unavailable"],
    [new ApiError("service_unavailable", "x", 503), "unavailable"],
    [new ApiError("unauthorized", "x", 401), "sign in again"],
    [new ApiError("internal_error", "x", 500, "abc123"), "reference abc123"],
  ])("explains %o and keeps what was typed", async (createError, expected) => {
    const state = await handleCreateBusiness(fake({ createError }).api, form("Acme"));
    expect(state).toMatchObject({
      status: "error",
      name: "Acme",
      message: expect.stringContaining(expected),
    });
  });

  it("puts a name the API refuses next to the field", async () => {
    const createError = new ApiError("validation_error", "x", 422);
    const state = await handleCreateBusiness(fake({ createError }).api, form("Acme"));
    expect(state).toMatchObject({ status: "error", nameError: expect.any(String) });
  });

  it("does not hide programming errors", async () => {
    const { api } = fake({ createError: new TypeError("bug") });
    await expect(handleCreateBusiness(api, form("Acme"))).rejects.toThrow("bug");
  });
});

describe("loadBusinesses", () => {
  it("returns the list", async () => {
    await expect(loadBusinesses(fake({ existing: [acme] }).api)).resolves.toEqual({
      status: "ok",
      businesses: [acme],
    });
  });

  it("turns an API failure into a message", async () => {
    const listError = new ApiError("unreachable", "x");
    await expect(loadBusinesses(fake({ listError }).api)).resolves.toMatchObject({
      status: "error",
    });
  });
});
