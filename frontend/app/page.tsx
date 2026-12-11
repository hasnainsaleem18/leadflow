import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getHealth } from "@/lib/api";

// Check the API on every request, not once at build time.
export const dynamic = "force-dynamic";

export default async function Home() {
  const online = await getHealth().then(
    () => true,
    () => false,
  );

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>LeadFlow</h1>
          </CardTitle>
          <CardDescription>
            Lead capture, scoring and follow-up for small businesses. In early development.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex gap-2">
            <Button asChild>
              <Link href="/sign-up">Create account</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/sign-in">Sign in</Link>
            </Button>
          </div>
          <Badge variant={online ? "default" : "destructive"}>
            {online ? "API online" : "API unreachable"}
          </Badge>
        </CardContent>
      </Card>
    </main>
  );
}
