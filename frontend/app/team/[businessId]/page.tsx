import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { createInviteAction, revokeInviteAction } from "@/app/actions";
import { InviteForm } from "@/components/invites/invite-form";
import { RevokeButton } from "@/components/invites/revoke-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isUuid } from "@/lib/api";
import { inviteApi } from "@/lib/invites/api";
import { loadInvites } from "@/lib/invites/service";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invite people · LeadFlow" };

export default async function TeamPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Fdashboard");

  // The API only answers owners, so this is also the access check.
  const result = await loadInvites(inviteApi(user.accessToken), businessId);

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>Invite people</h1>
          </CardTitle>
          <CardDescription>Codes expire after 7 days and work once.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {result.status === "error" ? (
            <p role="alert" className="text-sm text-destructive">
              {result.message}
            </p>
          ) : (
            <>
              <InviteForm action={createInviteAction.bind(null, businessId)} />
              <h2 className="text-sm font-medium">Waiting to be accepted</h2>
              {result.invites.length === 0 ? (
                <p className="text-sm text-muted-foreground">No open invites.</p>
              ) : (
                <ul className="grid gap-2">
                  {result.invites.map((invite) => (
                    <li
                      key={invite.id}
                      className="flex items-center justify-between gap-3 rounded-md border p-3"
                    >
                      <span className="min-w-0 break-all text-sm">
                        {invite.email} ({invite.role})
                      </span>
                      <RevokeButton
                        email={invite.email}
                        action={revokeInviteAction.bind(null, businessId, invite.id)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <Link className="text-sm underline" href="/dashboard">
            Back to dashboard
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
