import { signUpAction } from "@/app/actions";
import { AuthForm } from "@/components/auth/auth-form";
import { getSupabaseConfig } from "@/lib/supabase/config";

export const metadata = { title: "Create account · LeadFlow" };

export default function SignUpPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-4">
      <AuthForm mode="sign-up" action={signUpAction} configured={getSupabaseConfig() !== null} />
    </main>
  );
}
