import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { moveLeadAction } from "@/app/actions";
import { BoardView } from "@/components/leads/board";
import { DashboardShell } from "@/components/dashboard/shell";
import { Button } from "@/components/ui/button";
import { isUuid } from "@/lib/api";
import { boardApi } from "@/lib/leads/api";
import { loadBoard } from "@/lib/leads/board";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Board · LeadFlow" };

export default async function BoardPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  const user = await getSignedInUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/board/${businessId}`)}`);

  const view = await loadBoard(boardApi(user.accessToken), businessId);
  if (view.status === "error") {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-start justify-center gap-4 p-4">
        <h1 className="text-xl font-semibold">Board</h1>
        <p role="alert" className="text-sm text-destructive">
          {view.message}
        </p>
        <Button asChild>
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      </main>
    );
  }

  const { business, board } = view;
  const total = board.columns.reduce((sum, column) => sum + column.total, 0);
  return (
    <DashboardShell
      businessId={business.id}
      businessName={business.name}
      role={business.role}
      active="board"
      email={user.email}
      wide
    >
      <div className="grid gap-4">
        <div>
          <h1 className="text-xl font-semibold">Board</h1>
          <p className="text-sm text-muted-foreground">
            {total === 1 ? "1 lead" : `${total} leads`}, grouped by stage. Choose a stage on a card and
            press Move to update it.
          </p>
        </div>
        {total === 0 ? (
          <div className="grid gap-2 rounded-md border border-dashed p-8 text-center">
            <p className="font-medium">No leads yet</p>
            <p className="text-sm text-muted-foreground">
              Share your capture form and enquiries will show up in the New column.
            </p>
            <div>
              <Button asChild variant="outline" size="sm">
                <Link href={`/forms/${business.id}`}>Open the capture form</Link>
              </Button>
            </div>
          </div>
        ) : (
          <BoardView businessId={business.id} board={board} move={moveLeadAction.bind(null, business.id)} />
        )}
      </div>
    </DashboardShell>
  );
}
