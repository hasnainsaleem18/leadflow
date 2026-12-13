import Link from "next/link";
import { redirect } from "next/navigation";

import { acceptInviteAction } from "@/app/actions";
import { AcceptForm } from "@/components/invites/accept-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Join a business · LeadFlow" };

export default async function InvitePage() {
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Finvite");

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>Join a business</h1>
          </CardTitle>
          <CardDescription>
            You are signed in as {user.email ?? "an account with no email"}. The code only works for
            the address it was made for.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <AcceptForm action={acceptInviteAction} />
          <Link className="text-sm underline" href="/dashboard">
            Back to dashboard
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
