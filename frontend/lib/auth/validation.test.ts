import { describe, expect, it } from "vitest";

import {
  normaliseEmail,
  safeNextPath,
  validateEmail,
  validateNewPassword,
  validateSignIn,
  validateSignUp,
} from "./validation";

describe("email", () => {
  it("normalises case and whitespace", () => {
    expect(normaliseEmail("  Ann@Example.COM ")).toBe("ann@example.com");
    expect(normaliseEmail(null)).toBe("");
  });
  it.each(["", "ann", "ann@", "@x.com", "a b@x.com", "ann@x", `${"a".repeat(250)}@x.com`])(
    "rejects %j",
    (value) => expect(validateEmail(value)).toBeDefined(),
  );
  it("accepts a normal address", () => expect(validateEmail("ann@example.com")).toBeUndefined());
});

describe("password", () => {
  it("requires 10 characters", () => {
    expect(validateNewPassword("123456789")).toBeDefined();
    expect(validateNewPassword("1234567890")).toBeUndefined();
  });
  it("limits length in bytes, not characters", () => {
    expect(validateNewPassword("a".repeat(72))).toBeUndefined();
    expect(validateNewPassword("a".repeat(73))).toBeDefined();
    expect(validateNewPassword("é".repeat(37))).toBeDefined(); // 74 bytes
  });
});

describe("forms", () => {
  it("sign-up reports each problem by field", () => {
    expect(validateSignUp({ email: "x", password: "short", confirm: "" })).toEqual({
      email: expect.any(String),
      password: expect.any(String),
    });
  });
  it("sign-up checks the confirmation only once the password is valid", () => {
    expect(validateSignUp({ email: "a@b.co", password: "longenough1", confirm: "other" })).toEqual({
      confirm: "The passwords do not match.",
    });
    expect(validateSignUp({ email: "a@b.co", password: "longenough1", confirm: "longenough1" })).toEqual(
      {},
    );
  });
  it("sign-in does not enforce password rules, so old passwords still work", () => {
    expect(validateSignIn({ email: "a@b.co", password: "x" })).toEqual({});
    expect(validateSignIn({ email: "a@b.co", password: "" }).password).toBeDefined();
  });
});

describe("safeNextPath", () => {
  it("keeps local paths", () => {
    expect(safeNextPath("/dashboard/leads?x=1")).toBe("/dashboard/leads?x=1");
  });
  it.each([
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "evil",
    "/ok\nSet-Cookie: a=b",
    undefined,
    42,
    `/${"a".repeat(300)}`,
  ])("falls back for %j", (value) => expect(safeNextPath(value)).toBe("/dashboard"));
});
