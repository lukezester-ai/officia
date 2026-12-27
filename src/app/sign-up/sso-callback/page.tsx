import { AuthScreen } from '@/components/auth/auth-screen';
import { FinishAuthRedirect } from '@/components/auth/finish-auth-redirect';

export const dynamic = 'force-dynamic';

export default function SignUpCallbackPage() {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim()) {
    return (
      <AuthScreen>
        <p className="text-sm text-zinc-200">Регистрацията не е настроена на този сървър.</p>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
      <FinishAuthRedirect message="Регистрацията с Google завърши. Отваряме таблото." />
    </AuthScreen>
  );
}
