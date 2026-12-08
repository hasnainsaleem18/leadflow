import { Badge } from "@/components/ui/badge";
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
        <CardContent>
          <Badge variant={online ? "default" : "destructive"}>
            {online ? "API online" : "API unreachable"}
          </Badge>
        </CardContent>
      </Card>
    </main>
  );
}
