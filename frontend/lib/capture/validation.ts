/** Checks a visitor's entries before they are sent. The API repeats every check; these exist so a
 * mistake is explained next to the field instead of as a failed request. Limits mirror the API
 * (`backend/app/forms.py`): if one changes, change both. */
import type { LeadInput, PublicForm } from "@/lib/capture/client";

export type Field = "name" | "email" | "phone" | "company" | "message" | "consent";

export interface Entries {
  name: string;
  email: string;
  phone: string;
  company: string;
  message: string;
  consent: boolean;
  website: string;
}

export const EMPTY_ENTRIES: Entries = {
  name: "",
  email: "",
  phone: "",
  company: "",
  message: "",
  consent: false,
  website: "",
};

/** Reads the browser's form submission. A missing or non-text field counts as empty. */
export function readEntries(data: FormData): Entries {
  const text = (name: string) => {
    const value = data.get(name);
    return typeof value === "string" ? value : "";
  };
  return {
    name: text("name"),
    email: text("email"),
    phone: text("phone"),
    company: text("company"),
    message: text("message"),
    consent: data.get("consent") === "on",
    website: text("website"),
  };
}

const EMAIL = /^[^@\s\p{Cc}]+@[^@\s\p{Cc}]+\.[^@\s\p{Cc}]+$/u;
const PHONE = /^\+?[0-9][0-9 ()./-]{1,38}[0-9]$/;
const CONTROL = /\p{Cc}/u;
// Newlines and tabs are fine in a message; every other control character is not.
const CONTROL_EXCEPT_BREAKS = /[^\P{Cc}\n\r\t]/u;

function length(value: string): number {
  return [...value].length; // characters, not UTF-16 units, as the API counts them
}

export type Checked =
  | { ok: true; lead: LeadInput }
  | { ok: false; errors: Partial<Record<Field, string>> };

export function checkEntries(entries: Entries, form: Pick<PublicForm, "consent">): Checked {
  const name = entries.name.trim();
  const email = entries.email.trim().toLowerCase();
  const phone = entries.phone.trim();
  const company = entries.company.trim();
  const message = entries.message.trim();
  const errors: Partial<Record<Field, string>> = {};

  if (length(name) < 1 || length(name) > 200 || CONTROL.test(name)) {
    errors.name = "Enter your name (up to 200 characters).";
  }
  if (email && (length(email) > 254 || !EMAIL.test(email))) {
    errors.email = "Enter a valid email address, or leave it empty.";
  }
  if (phone && !PHONE.test(phone)) {
    errors.phone = "Enter a phone number using digits, spaces, + ( ) - . /, or leave it empty.";
  }
  if (!email && !phone) {
    // Show it on both fields' shared concern: the first one they are likely to fill.
    errors.email ??= "Give an email address or a phone number so we can reply.";
  }
  if (length(company) > 200 || CONTROL.test(company)) {
    errors.company = "Keep the company name to 200 characters on one line.";
  }
  if (length(message) > 5000 || CONTROL_EXCEPT_BREAKS.test(message)) {
    errors.message = "Keep your message to 5,000 characters.";
  }
  if (form.consent && !entries.consent) {
    errors.consent = "Please tick the box to agree before sending.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const lead: LeadInput = { name };
  if (email) lead.email = email;
  if (phone) lead.phone = phone;
  if (company) lead.company = company;
  if (message) lead.message = message;
  // Pass the honeypot through untouched: the API answers a bot as it would a person.
  if (entries.website) lead.website = entries.website;
  if (form.consent) lead.consent_version = form.consent.version;
  return { ok: true, lead };
}
