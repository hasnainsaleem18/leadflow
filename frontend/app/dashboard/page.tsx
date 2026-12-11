import { redirect } from "next/navigation";

import { signOutAction } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · LeadFlow" };

export default async function DashboardPage() {
  const supabase = await createSupabase();
  const { data } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  // The proxy already gates this page; checking again keeps it safe if the proxy is bypassed.
  if (!data.user) redirect("/sign-in?next=%2Fdashboard");

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>You are signed in</h1>
          </CardTitle>
          <CardDescription>{data.user.email}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <p className="text-sm text-muted-foreground">
            Creating your business comes next. Leads will appear here.
          </p>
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
