import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Lead } from "@/lib/api";

import { ArchiveLeadForm } from "./archive-lead-form";
import { EditLeadForm } from "./edit-lead-form";

const lead: Lead = {
  id: "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d",
  name: `Sam "<b>Rivera</b>"`,
  email: "sam@example.com",
  phone: null,
  company: null,
  message: "x",
  source: "form",
  duplicateOf: null,
  consentedAt: null,
  stage: "new",
  stageChangedAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  archivedAt: null,
  createdAt: "2026-12-01T10:00:00Z",
};
const idle = async () => ({ status: "idle" as const });

describe("EditLeadForm", () => {
  it("starts as one button whose name says whose details it edits", () => {
    const html = renderToStaticMarkup(<EditLeadForm lead={lead} action={idle} />);
    expect(html).toContain("Edit details");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });
});

describe("EditLeadForm when open", () => {
  const html = renderToStaticMarkup(<EditLeadForm lead={lead} action={idle} initiallyOpen />);

  it("has a label for every field and starts with the current values", () => {
    for (const id of ["edit-name", "edit-company", "edit-email", "edit-phone", "edit-message"]) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('value="sam@example.com"');
    expect(html).toContain("Save changes");
    expect(html).toContain("Cancel");
  });

  it("escapes the lead's text instead of treating it as markup", () => {
    expect(html).not.toContain("<b>Rivera</b>");
    expect(html).toContain("&lt;b&gt;Rivera&lt;/b&gt;");
  });

  it("tells people an email or phone is needed", () => {
    expect(html).toContain("An email address or a phone number is needed");
  });
});

describe("ArchiveLeadForm", () => {
  it("explains what archiving does and that nothing is deleted", () => {
    const html = renderToStaticMarkup(<ArchiveLeadForm archived={false} leadName="Sam" action={idle} />);
    expect(html).toContain("Archive lead");
    expect(html).toContain("notes and history are kept");
    expect(html).toContain("<form");
  });

  it("offers to restore an archived lead", () => {
    const html = renderToStaticMarkup(<ArchiveLeadForm archived leadName="Sam" action={idle} />);
    expect(html).toContain("Restore lead");
    expect(html).not.toContain("Archive lead");
  });
});
