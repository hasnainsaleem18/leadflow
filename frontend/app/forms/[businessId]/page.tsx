import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { rotateKeyAction, saveFormAction } from "@/app/actions";
import { RotateKeyForm } from "@/components/forms/rotate-key-form";
import { SettingsForm } from "@/components/forms/settings-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isUuid } from "@/lib/api";
import { hostedFormUrl, requestOrigin } from "@/lib/capture/link";
import { embedSnippets } from "@/lib/embed/snippet";
import { formApi } from "@/lib/forms/api";
import { loadCaptureForm } from "@/lib/forms/service";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Capture form · LeadFlow" };

export default async function CaptureFormPage({
  params,
}: {
  params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Fdashboard");

  const view = await loadCaptureForm(formApi(user.accessToken), businessId);
  const requestHeaders = await headers();
  const link =
    view.status === "ok"
      ? hostedFormUrl(
          view.form.publicKey,
          requestHeaders.get("host"),
          requestHeaders.get("x-forwarded-proto"),
        )
      : null;

  const snippets =
    view.status === "ok"
      ? embedSnippets(
          requestOrigin(requestHeaders.get("host"), requestHeaders.get("x-forwarded-proto")) ?? "",
          view.form.publicKey,
        )
      : null;

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>Capture form</h1>
          </CardTitle>
          {view.status === "ok" && (
            <CardDescription className="break-words">{view.business.name}</CardDescription>
          )}
        </CardHeader>
        <CardContent className="grid gap-4">
          {view.status === "error" ? (
            <p role="alert" className="text-sm text-destructive">
              {view.message}
            </p>
          ) : (
            <>
              <div className="grid gap-2 text-sm">
                <h2 className="font-medium">Public key</h2>
                <code className="select-all break-all rounded bg-muted p-2">
                  {view.form.publicKey}
                </code>
                {link && (
                  <>
                    <h2 className="font-medium">Page for visitors</h2>
                    <a className="break-all underline" href={link} target="_blank" rel="noreferrer">
                      {link}
                    </a>
                  </>
                )}
                <p className="text-muted-foreground">
                  {view.form.enabled
                    ? "Share this link. Visitors need no account."
                    : "The form is switched off, so this link shows a not-available page."}
                </p>
              </div>
              {snippets && (
                <div className="grid gap-2 text-sm">
                  <h2 className="font-medium">Put the form on your website</h2>
                  <p className="text-muted-foreground">
                    Paste this where the form should appear. It resizes itself to fit.
                  </p>
                  <code className="select-all whitespace-pre-wrap break-all rounded bg-muted p-2">
                    {snippets.script}
                  </code>
                  <details>
                    <summary className="cursor-pointer text-muted-foreground">
                      Or use a plain frame (no script)
                    </summary>
                    <code className="mt-2 block select-all whitespace-pre-wrap break-all rounded bg-muted p-2">
                      {snippets.iframe}
                    </code>
                  </details>
                  <p className="text-muted-foreground">
                    The form has to be switched on. Rotating the key stops embedded copies until you
                    paste the new snippet.
                  </p>
                </div>
              )}
              {view.business.role === "owner" ? (
                <>
                  <SettingsForm
                    action={saveFormAction.bind(null, businessId)}
                    heading={view.form.heading}
                    enabled={view.form.enabled}
                    consentText={view.form.consentText}
                  />
                  <RotateKeyForm
                    action={rotateKeyAction.bind(null, businessId)}
                  />
                </>
              ) : (
                <p className="break-words text-sm">
                  Heading: {view.form.heading}. The form is switched{" "}
                  {view.form.enabled ? "on" : "off"}.{" "}
                  {view.form.consentText
                    ? `Visitors must agree to: ${view.form.consentText}`
                    : "Visitors are not asked for consent."}{" "}
                  Only an owner can change it.
                </p>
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
