/** Turning the address bar's search parameters into a safe lead list query, and back. */
import { LEAD_STAGES, type LeadQuery, type LeadSort, type LeadSource, type LeadStage, type SortOrder } from "@/lib/api";

export const DEFAULT_QUERY: LeadQuery = { page: 1, pageSize: 25, sort: "created_at", order: "desc" };
export const PAGE_SIZES = [10, 25, 50, 100] as const;
const SORTS: readonly LeadSort[] = ["created_at", "name", "company", "email"];
const MAX_PAGE = 10_000;
export const MAX_SEARCH_LENGTH = 100;
export const LEAD_SOURCES: readonly LeadSource[] = ["manual", "form", "import", "api"];

type Params = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function whole(value: string | undefined, min: number, max: number): number | null {
  if (value === undefined || !/^\d{1,6}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= min && parsed <= max ? parsed : null;
}

/** Search text as typed: control characters become spaces, ends are trimmed, length is capped. */
export function cleanSearch(value: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  return (value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_SEARCH_LENGTH).trim();
}

function all(value: string | string[] | undefined): string[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/** The known values among those given, once each and in canonical order; the rest are ignored. */
function pick<T extends string>(known: readonly T[], value: string | string[] | undefined): T[] {
  const given = new Set(all(value));
  return known.filter((item) => given.has(item));
}

/** A real calendar day as YYYY-MM-DD (so 2026-02-30 is not one), or undefined. */
export function cleanDay(value: string | undefined): string | undefined {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : undefined;
}

/** True when any filter (not search, sorting or paging) is set. */
export function hasFilters(query: LeadQuery): boolean {
  return Boolean(query.stages?.length || query.sources?.length || query.from || query.to);
}

/** Anything unrecognised falls back to the default, so a hand-edited link never errors. */
export function parseLeadQuery(params: Params): LeadQuery {
  const sort = first(params.sort);
  const order = first(params.order);
  const size = whole(first(params.size), 1, 100);
  const q = cleanSearch(first(params.q));
  const stages = pick<LeadStage>(LEAD_STAGES, params.stage);
  const sources = pick<LeadSource>(LEAD_SOURCES, params.source);
  let from = cleanDay(first(params.from));
  let to = cleanDay(first(params.to));
  if (from && to && from > to) from = to = undefined; // a backwards range means nothing
  return {
    ...(first(params.view) === "archived" ? { archived: "only" as const } : {}),
    ...(q ? { q } : {}),
    ...(stages.length ? { stages } : {}),
    ...(sources.length ? { sources } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    page: whole(first(params.page), 1, MAX_PAGE) ?? DEFAULT_QUERY.page,
    pageSize: size !== null && (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_QUERY.pageSize,
    sort: SORTS.find((s) => s === sort) ?? DEFAULT_QUERY.sort,
    order: order === "asc" || order === "desc" ? order : DEFAULT_QUERY.order,
  };
}

/** The query string for a query, leaving out anything that is the default. */
export function leadQueryString(query: LeadQuery): string {
  const params = new URLSearchParams();
  if (query.archived) params.set("view", "archived");
  if (query.q) params.set("q", query.q);
  for (const stage of query.stages ?? []) params.append("stage", stage);
  for (const source of query.sources ?? []) params.append("source", source);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.page !== DEFAULT_QUERY.page) params.set("page", String(query.page));
  if (query.pageSize !== DEFAULT_QUERY.pageSize) params.set("size", String(query.pageSize));
  if (query.sort !== DEFAULT_QUERY.sort) params.set("sort", query.sort);
  if (query.order !== DEFAULT_QUERY.order) params.set("order", query.order);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Clicking a column: the same column flips direction, a new one starts ascending (newest first for dates). */
export function sortedBy(query: LeadQuery, sort: LeadSort): LeadQuery {
  const order: SortOrder =
    query.sort === sort ? (query.order === "asc" ? "desc" : "asc") : sort === "created_at" ? "desc" : "asc";
  return { ...query, sort, order, page: 1 };
}

/** A new search starts again from page 1; an empty search clears it. */
export function withSearch(query: LeadQuery, text: string): LeadQuery {
  const q = cleanSearch(text);
  const { q: _old, ...rest } = query;
  return { ...rest, ...(q ? { q } : {}), page: 1 };
}

/** Dropping every filter keeps the search; it starts again from page 1. */
export function withoutFilters(query: LeadQuery): LeadQuery {
  const { stages: _s, sources: _o, from: _f, to: _t, ...rest } = query;
  return { ...rest, page: 1 };
}

export function withPage(query: LeadQuery, page: number): LeadQuery {
  return { ...query, page: Math.max(1, Math.min(page, MAX_PAGE)) };
}

export function withPageSize(query: LeadQuery, pageSize: number): LeadQuery {
  return { ...query, pageSize, page: 1 };
}

/** Switches between active leads and archived ones. The search and filters are kept; paging restarts. */
export function withArchivedView(query: LeadQuery, archived: boolean): LeadQuery {
  const { archived: _old, ...rest } = query;
  return { ...rest, ...(archived ? { archived: "only" as const } : {}), page: 1 };
}
