import { AuthScreen } from '@/components/auth/auth-screen';
import { FinishAuthRedirect } from '@/components/auth/finish-auth-redirect';

export const dynamic = 'force-dynamic';

export default function SignInCallbackPage() {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim()) {
    return (
      <AuthScreen>
        <p className="text-sm text-zinc-200">Входът не е настроен на този сървър.</p>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
      <FinishAuthRedirect message="Влизането с Google завърши. Отваряме таблото." />
    </AuthScreen>
  );
}
