import { describe, expect, it } from "vitest";

import { decideRoute } from "./routes";

describe("decideRoute", () => {
  it("sends signed-out visitors from the dashboard to sign-in, remembering where they were going", () => {
    expect(decideRoute("/dashboard/leads", false)).toEqual({
      action: "redirect",
      to: "/sign-in?next=%2Fdashboard%2Fleads",
    });
  });
  it("protects onboarding", () => {
    expect(decideRoute("/onboarding", false)).toEqual({
      action: "redirect",
      to: "/sign-in?next=%2Fonboarding",
    });
    expect(decideRoute("/onboarding", true)).toEqual({ action: "allow" });
  });
  it("protects the team and invite pages", () => {
    for (const path of ["/team/abc", "/invite", "/leads/abc", "/board/abc"]) {
      expect(decideRoute(path, false)).toMatchObject({ action: "redirect" });
      expect(decideRoute(path, true)).toEqual({ action: "allow" });
    }
  });
  it("lets signed-in users in", () => {
    expect(decideRoute("/dashboard", true)).toEqual({ action: "allow" });
  });
  it("sends signed-in users away from sign-in and sign-up", () => {
    expect(decideRoute("/sign-in", true)).toEqual({ action: "redirect", to: "/dashboard" });
    expect(decideRoute("/sign-up", true)).toEqual({ action: "redirect", to: "/dashboard" });
  });
  it("allows guests on public pages and does not match look-alike paths", () => {
    expect(decideRoute("/", false)).toEqual({ action: "allow" });
    expect(decideRoute("/sign-in", false)).toEqual({ action: "allow" });
    expect(decideRoute("/dashboardx", false)).toEqual({ action: "allow" });
  });
});
