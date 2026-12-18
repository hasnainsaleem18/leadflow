import { describe, expect, it } from "vitest";

import { checkEntries, EMPTY_ENTRIES, readEntries, type Entries } from "./validation";

const NO_CONSENT = { consent: null };
const CONSENT = { consent: { text: "I agree", version: 4 } };

function entries(over: Partial<Entries>): Entries {
  return { ...EMPTY_ENTRIES, ...over };
}

describe("checkEntries", () => {
  it("trims, lowercases the email and leaves out empty fields", () => {
    const result = checkEntries(
      entries({ name: "  Sam Rivera ", email: " Sam@Example.COM ", message: "  hi  " }),
      NO_CONSENT,
    );
    expect(result).toEqual({
      ok: true,
      lead: { name: "Sam Rivera", email: "sam@example.com", message: "hi" },
    });
  });

  it("needs a name", () => {
    const result = checkEntries(entries({ email: "a@b.co" }), NO_CONSENT);
    expect(result).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
  });

  it("needs an email or a phone number", () => {
    const result = checkEntries(entries({ name: "S" }), NO_CONSENT);
    expect(result).toMatchObject({ ok: false, errors: { email: expect.stringContaining("phone") } });
    expect(checkEntries(entries({ name: "S", phone: "+44 7700 900123" }), NO_CONSENT).ok).toBe(true);
  });

  it.each(["no-at-sign", "a@b", "a b@c.de", "a@@b.co"])("rejects the email %j", (email) => {
    expect(checkEntries(entries({ name: "S", email }), NO_CONSENT)).toMatchObject({
      ok: false,
      errors: { email: expect.any(String) },
    });
  });

  it.each(["abc", "12", "+", "1".repeat(41)])("rejects the phone %j", (phone) => {
    expect(checkEntries(entries({ name: "S", email: "a@b.co", phone }), NO_CONSENT)).toMatchObject({
      ok: false,
      errors: { phone: expect.any(String) },
    });
  });

  it("counts characters the way the API does", () => {
    const emoji = "😀".repeat(200); // 400 UTF-16 units, 200 characters
    expect(checkEntries(entries({ name: emoji, email: "a@b.co" }), NO_CONSENT).ok).toBe(true);
    expect(checkEntries(entries({ name: emoji + "x", email: "a@b.co" }), NO_CONSENT).ok).toBe(false);
  });

  it("allows line breaks in a message but not in a name", () => {
    expect(checkEntries(entries({ name: "S", email: "a@b.co", message: "a\nb" }), NO_CONSENT).ok).toBe(true);
    expect(checkEntries(entries({ name: "S\nx", email: "a@b.co" }), NO_CONSENT).ok).toBe(false);
    expect(checkEntries(entries({ name: "S", email: "a@b.co", message: "a\u0000b" }), NO_CONSENT).ok).toBe(
      false,
    );
  });

  it("caps the message at 5000 characters", () => {
    const long = "x".repeat(5001);
    expect(checkEntries(entries({ name: "S", email: "a@b.co", message: long }), NO_CONSENT).ok).toBe(false);
  });

  it("requires the consent box and sends the version shown", () => {
    const base = entries({ name: "S", email: "a@b.co" });
    expect(checkEntries(base, CONSENT)).toMatchObject({ ok: false, errors: { consent: expect.any(String) } });
    expect(checkEntries({ ...base, consent: true }, CONSENT)).toMatchObject({
      ok: true,
      lead: { consent_version: 4 },
    });
  });

  it("passes the honeypot through and never invents consent", () => {
    const result = checkEntries(entries({ name: "S", email: "a@b.co", website: "spam.test" }), NO_CONSENT);
    expect(result).toMatchObject({ ok: true, lead: { website: "spam.test" } });
    expect((result as { lead: object }).lead).not.toHaveProperty("consent_version");
  });
});

describe("readEntries", () => {
  it("reads text fields and the consent checkbox", () => {
    const data = new FormData();
    data.set("name", "Sam");
    data.set("consent", "on");
    data.set("email", new File(["x"], "x.txt")); // a file is not text
    expect(readEntries(data)).toMatchObject({ name: "Sam", email: "", consent: true, phone: "" });
  });
});
