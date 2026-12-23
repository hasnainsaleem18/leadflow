import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { LeadPage, LeadQuery } from "@/lib/api";
import { leadQueryString, PAGE_SIZES, withPage, withPageSize } from "@/lib/leads/query";
import { rangeLabel } from "@/lib/leads/service";

export function Pagination({
  businessId,
  leads,
  query,
  lastPage,
}: {
  businessId: string;
  leads: LeadPage;
  query: LeadQuery;
  lastPage: number;
}) {
  const href = (next: LeadQuery) => `/leads/${businessId}${leadQueryString(next)}`;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p aria-live="polite">
        {rangeLabel(leads)} · page {query.page} of {lastPage}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Per page:</span>
        {PAGE_SIZES.map((size) => (
          <Link
            key={size}
            className={size === query.pageSize ? "font-semibold underline" : "underline-offset-4 hover:underline"}
            aria-current={size === query.pageSize ? "true" : undefined}
            href={href(withPageSize(query, size))}
          >
            {size}
          </Link>
        ))}
        {query.page > 1 ? (
          <Button asChild variant="outline" size="sm">
            <Link href={href(withPage(query, query.page - 1))} rel="prev">
              Previous
            </Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Previous
          </Button>
        )}
        {leads.hasMore ? (
          <Button asChild variant="outline" size="sm">
            <Link href={href(withPage(query, query.page + 1))} rel="next">
              Next
            </Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Next
          </Button>
        )}
      </div>
    </nav>
  );
}
