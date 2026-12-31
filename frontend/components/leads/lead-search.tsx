import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LeadQuery } from "@/lib/api";
import { LEAD_STAGES } from "@/lib/api";
import {
  hasFilters,
  LEAD_SOURCES,
  leadQueryString,
  MAX_SEARCH_LENGTH,
  withoutFilters,
  withSearch,
} from "@/lib/leads/query";
import { sourceLabel, stageLabel } from "@/lib/leads/service";

/** How many of the four filters (stage, source, from, to) are in use; stages and sources count once each. */
export function activeFilterCount(query: LeadQuery): number {
  return [query.stages?.length, query.sources?.length, query.from, query.to].filter(Boolean).length;
}

/**
 * A plain GET form for search and filters, so it works with the keyboard and without scripts.
 * Sorting and page size are carried along as hidden fields; submitting always returns to page 1.
 * The filter panel is a native disclosure that starts open when a filter is already in use.
 */
export function LeadSearch({ businessId, query }: { businessId: string; query: LeadQuery }) {
  const base = withSearch(query, "");
  const filtered = hasFilters(query);
  return (
    <form
      action={`/leads/${businessId}`}
      method="get"
      role="search"
      aria-label="Search leads"
      className="flex flex-wrap items-center gap-2"
    >
      {query.archived && <input type="hidden" name="view" value="archived" />}
      {query.pageSize !== 25 && <input type="hidden" name="size" value={query.pageSize} />}
      {query.sort !== "created_at" && <input type="hidden" name="sort" value={query.sort} />}
      {query.order !== "desc" && <input type="hidden" name="order" value={query.order} />}
      <label htmlFor="lead-search" className="sr-only">
        Search by name, email, company or message
      </label>
      <Input
        id="lead-search"
        name="q"
        type="search"
        defaultValue={query.q ?? ""}
        maxLength={MAX_SEARCH_LENGTH}
        placeholder="Search name, email, company or message"
        autoComplete="off"
        className="w-full sm:w-80"
      />
      <Button type="submit" size="sm">
        Search
      </Button>
      {query.q && (
        <Button asChild variant="outline" size="sm">
          <Link href={`/leads/${businessId}${leadQueryString(base)}`}>Clear search</Link>
        </Button>
      )}
      <details open={filtered} className="w-full rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          Filters{filtered ? ` (${activeFilterCount(query)} in use)` : ""}
        </summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">Stage</legend>
            {LEAD_STAGES.map((stage) => (
              <label key={stage} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="stage"
                  value={stage}
                  defaultChecked={query.stages?.includes(stage)}
                  className="size-4"
                />
                {stageLabel(stage)}
              </label>
            ))}
          </fieldset>
          <fieldset className="grid content-start gap-1">
            <legend className="mb-1 text-sm font-medium">Source</legend>
            {LEAD_SOURCES.map((source) => (
              <label key={source} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="source"
                  value={source}
                  defaultChecked={query.sources?.includes(source)}
                  className="size-4"
                />
                {sourceLabel(source)}
              </label>
            ))}
          </fieldset>
          <fieldset className="grid content-start gap-2 sm:col-span-2">
            <legend className="mb-1 text-sm font-medium">Received (UTC dates, both included)</legend>
            <div className="flex flex-wrap items-center gap-3">
              <label className="grid gap-1 text-sm">
                From
                <Input id="lead-from" name="from" type="date" defaultValue={query.from ?? ""} />
              </label>
              <label className="grid gap-1 text-sm">
                To
                <Input id="lead-to" name="to" type="date" defaultValue={query.to ?? ""} />
              </label>
            </div>
          </fieldset>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm">
            Apply filters
          </Button>
          {filtered && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/leads/${businessId}${leadQueryString(withoutFilters(query))}`}>Clear filters</Link>
            </Button>
          )}
        </div>
      </details>
    </form>
  );
}
