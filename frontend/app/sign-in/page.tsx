import { signInAction } from "@/app/actions";
import { AuthForm } from "@/components/auth/auth-form";
import { safeNextPath } from "@/lib/auth/validation";
import { getSupabaseConfig } from "@/lib/supabase/config";

export const metadata = { title: "Sign in · LeadFlow" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <AuthForm
        mode="sign-in"
        action={signInAction}
        next={safeNextPath(Array.isArray(next) ? next[0] : next)}
        configured={getSupabaseConfig() !== null}
      />
    </main>
  );
}
