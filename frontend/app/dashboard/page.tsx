import Link from "next/link";
import { redirect } from "next/navigation";

import { signOutAction } from "@/app/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { businessApi } from "@/lib/businesses/api";
import { loadBusinesses } from "@/lib/businesses/service";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · LeadFlow" };

export default async function DashboardPage() {
  const user = await getSignedInUser();
  // The proxy already gates this page; checking again keeps it safe if the proxy is bypassed.
  if (!user) redirect("/sign-in?next=%2Fdashboard");

  // Errors stay on this page: redirecting a signed-in user to sign-in would loop.
  const result = await loadBusinesses(businessApi(user.accessToken));
  if (result.status === "ok" && result.businesses.length === 0) redirect("/onboarding");

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>Dashboard</h1>
          </CardTitle>
          <CardDescription>{user.email}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {result.status === "ok" ? (
            <>
              <ul className="grid gap-2" aria-label="Your businesses">
                {result.businesses.map((business) => (
                  <li
                    key={business.id}
                    className="flex items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <span className="min-w-0 break-words font-medium">{business.name}</span>
                    <span className="flex items-center gap-2">
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/leads/${business.id}`}>
                          Leads<span className="sr-only"> of {business.name}</span>
                        </Link>
                      </Button>
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/forms/${business.id}`}>
                          Form<span className="sr-only"> for {business.name}</span>
                        </Link>
                      </Button>
                      {business.role === "owner" && (
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/team/${business.id}`}>
                            Invite<span className="sr-only"> people to {business.name}</span>
                          </Link>
                        </Button>
                      )}
                      <Badge variant="outline">
                        {business.role === "owner" ? "Owner" : "Member"}
                      </Badge>
                    </span>
                  </li>
                ))}
              </ul>
              <Link className="text-sm underline" href="/invite">
                Join another business with an invite code
              </Link>
            </>
          ) : (
            <>
              <p role="alert" className="text-sm text-destructive">
                {result.message}
              </p>
              <Button asChild>
                <Link href="/dashboard">Try again</Link>
              </Button>
            </>
          )}
          <form action={signOutAction}>
            <Button type="submit" variant="outline">
              Sign out
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
