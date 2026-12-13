import Link from "next/link";
import { redirect } from "next/navigation";

import { createBusinessAction, signOutAction } from "@/app/actions";
import { OnboardingForm } from "@/components/businesses/onboarding-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { businessApi } from "@/lib/businesses/api";
import { loadBusinesses } from "@/lib/businesses/service";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create your business · LeadFlow" };

export default async function OnboardingPage() {
  const user = await getSignedInUser();
  // The proxy already gates this page; checking again keeps it safe if the proxy is bypassed.
  if (!user) redirect("/sign-in?next=%2Fonboarding");

  const result = await loadBusinesses(businessApi(user.accessToken));
  if (result.status === "ok" && result.businesses.length > 0) redirect("/dashboard");

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>Create your business</h1>
          </CardTitle>
          <CardDescription>
            Your leads are kept under this business. You will be its owner.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {result.status === "error" && (
            <p role="alert" className="rounded-md border p-3 text-sm">
              {result.message}
            </p>
          )}
          <OnboardingForm action={createBusinessAction} />
          <p className="text-sm text-muted-foreground">
            Joining someone else&apos;s business?{" "}
            <Link className="underline" href="/invite">
              Enter your invite code
            </Link>
          </p>
          <form action={signOutAction}>
            <Button type="submit" variant="ghost" size="sm">
              Sign out ({user.email ?? "current account"})
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
