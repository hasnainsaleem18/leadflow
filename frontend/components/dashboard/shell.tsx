import Link from "next/link";
import type { ReactNode } from "react";

import { signOutAction } from "@/app/actions";
import { Button } from "@/components/ui/button";

export type DashboardSection = "leads" | "board" | "form" | "team";

/**
 * The frame around signed-in business pages: a header with the business, its sections and
 * sign-out, then the page. The navigation only offers what the person may use; the API still
 * enforces it.
 */
export function DashboardShell({
  businessId,
  businessName,
  role,
  active,
  email,
  wide = false,
  children,
}: {
  businessId: string;
  businessName: string;
  role: "owner" | "member";
  active: DashboardSection;
  email: string | null | undefined;
  /** Use the full window width, for pages such as the board that need more than a column. */
  wide?: boolean;
  children: ReactNode;
}) {
  const links: { key: DashboardSection; label: string; href: string }[] = [
    { key: "leads", label: "Leads", href: `/leads/${businessId}` },
    { key: "board", label: "Board", href: `/board/${businessId}` },
    { key: "form", label: "Capture form", href: `/forms/${businessId}` },
    ...(role === "owner"
      ? [{ key: "team" as const, label: "Team", href: `/team/${businessId}` }]
      : []),
  ];
  return (
    <div className="min-h-screen">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 p-4">
          <div className="min-w-0">
            <Link href="/dashboard" className="text-xs text-muted-foreground underline">
              All businesses
            </Link>
            <p className="break-words text-lg font-semibold">{businessName}</p>
          </div>
          <nav aria-label="Business sections" className="flex flex-wrap items-center gap-1">
            {links.map((link) => (
              <Button
                key={link.key}
                asChild
                variant={link.key === active ? "outline" : "ghost"}
                size="sm"
              >
                <Link href={link.href} aria-current={link.key === active ? "page" : undefined}>
                  {link.label}
                </Link>
              </Button>
            ))}
          </nav>
          <form action={signOutAction} className="flex items-center gap-3">
            {email && <span className="hidden break-all text-xs text-muted-foreground sm:inline">{email}</span>}
            <Button type="submit" variant="outline" size="sm">
              Sign out
            </Button>
          </form>
        </div>
      </header>
      <main className={`mx-auto p-4 ${wide ? "max-w-[96rem]" : "max-w-5xl"}`}>{children}</main>
    </div>
  );
}
