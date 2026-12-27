import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LeadQuery } from "@/lib/api";
import { leadQueryString, MAX_SEARCH_LENGTH, withSearch } from "@/lib/leads/query";

/**
 * A plain GET form, so it works with the keyboard and without scripts. Sorting and page size
 * are carried along as hidden fields; submitting always returns to page 1.
 */
export function LeadSearch({ businessId, query }: { businessId: string; query: LeadQuery }) {
  const base = withSearch(query, "");
  return (
    <form
      action={`/leads/${businessId}`}
      method="get"
      role="search"
      aria-label="Search leads"
      className="flex flex-wrap items-center gap-2"
    >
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
    </form>
  );
}
