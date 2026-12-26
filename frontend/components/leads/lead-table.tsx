import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import type { Lead, LeadQuery, LeadSort } from "@/lib/api";
import { leadQueryString, sortedBy } from "@/lib/leads/query";
import { formatDate, sourceLabel, stageLabel, stageTone } from "@/lib/leads/service";

const COLUMNS: { sort: LeadSort; label: string }[] = [
  { sort: "name", label: "Name" },
  { sort: "company", label: "Company" },
  { sort: "email", label: "Email" },
  { sort: "created_at", label: "Received" },
];

function SortHeader({
  businessId,
  query,
  column,
}: {
  businessId: string;
  query: LeadQuery;
  column: { sort: LeadSort; label: string };
}) {
  const active = query.sort === column.sort;
  const next = sortedBy(query, column.sort);
  return (
    <th
      scope="col"
      className="px-3 py-2 text-left font-medium"
      aria-sort={active ? (query.order === "asc" ? "ascending" : "descending") : undefined}
    >
      <Link
        className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
        href={`/leads/${businessId}${leadQueryString(next)}`}
      >
        {column.label}
        <span aria-hidden="true" className="text-muted-foreground">
          {active ? (query.order === "asc" ? "▲" : "▼") : ""}
        </span>
        <span className="sr-only">
          {active ? `, sorted ${query.order === "asc" ? "ascending" : "descending"}` : ", sort"}
        </span>
      </Link>
    </th>
  );
}

/** Shows lead text as plain text only: React escapes it, and nothing from a lead becomes a link. */
export function LeadTable({
  businessId,
  leads,
  query,
}: {
  businessId: string;
  leads: Lead[];
  query: LeadQuery;
}) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[40rem] text-sm">
        <caption className="sr-only">Leads</caption>
        <thead className="bg-muted/50">
          <tr>
            {COLUMNS.map((column) => (
              <SortHeader key={column.sort} businessId={businessId} query={query} column={column} />
            ))}
            <th scope="col" className="px-3 py-2 text-left font-medium">
              Stage
            </th>
            <th scope="col" className="px-3 py-2 text-left font-medium">
              Source
            </th>
          </tr>
        </thead>
        <tbody>
          {leads.map((lead) => (
            <tr key={lead.id} className="border-t align-top">
              <th scope="row" className="max-w-[14rem] break-words px-3 py-2 text-left font-medium">
                <Link
                  href={`/leads/${businessId}/${lead.id}`}
                  className="underline-offset-4 hover:underline"
                >
                  {lead.name}
                </Link>
                {lead.duplicateOf && (
                  <Badge variant="outline" className="ml-2">
                    Repeat enquiry
                  </Badge>
                )}
                {lead.phone && (
                  <span className="block text-xs font-normal text-muted-foreground">{lead.phone}</span>
                )}
              </th>
              <td className="max-w-[12rem] break-words px-3 py-2">{lead.company ?? "-"}</td>
              <td className="max-w-[14rem] break-all px-3 py-2">{lead.email ?? "-"}</td>
              <td className="whitespace-nowrap px-3 py-2">
                <time dateTime={lead.createdAt}>{formatDate(lead.createdAt)}</time>
              </td>
              <td className="whitespace-nowrap px-3 py-2">
                <Badge variant={stageTone(lead.stage)}>{stageLabel(lead.stage)}</Badge>
              </td>
              <td className="whitespace-nowrap px-3 py-2">{sourceLabel(lead.source)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
