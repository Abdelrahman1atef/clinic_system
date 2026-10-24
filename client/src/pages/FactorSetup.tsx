import { lazy, Suspense, useRef } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import * as mfaApi from '../api/mfa';
import AuthLayout from '../layout/AuthLayout';
import EnrolFlow from '../components/mfa/EnrolFlow';

// Owner request 2026-10-24: *Skip for now* in development only — never in a production build (as DevQuickLogin).
const DevSkipFactorSetup = import.meta.env.DEV ? lazy(() => import('../components/auth/DevSkipFactorSetup')) : null;

/**
 * 028 (MVP v1.23 §6 rule 22, FR-032): Owners and Admins set the second factor up before their first sign-in completes.
 * Arrives from the sign-in (or a password reset) with a challenge token; the session opens only after the user has
 * saved the recovery codes.
 */
export default function FactorSetup() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();
  const challenge = (location.state as { challenge_token?: string } | null)?.challenge_token;
  const pending = useRef<authApi.LoginResult | authApi.Handoff | null>(null);

  if (!challenge) return <Navigate to="/login" replace />;

  return (
    <AuthLayout title={t('mfa.setup_title')}>
      <EnrolFlow
        load={() => mfaApi.startSetupFromChallenge(challenge)}
        confirm={async (code) => {
          const { result, recovery_codes } = await authApi.confirmFactorSetup(challenge, code);
          pending.current = result;
          return recovery_codes;
        }}
        doneLabel={t('mfa.continue')}
        onDone={() => {
          // 034: on another clinic's address the codes are shown here, then the user goes to their own address.
          if (pending.current && authApi.isHandoff(pending.current)) return authApi.followHandoff(pending.current);
          if (pending.current) login(pending.current);
          navigate('/dashboard', { replace: true });
        }}
      />
      {DevSkipFactorSetup && (
        <Suspense fallback={null}>
          <DevSkipFactorSetup challengeToken={challenge} />
        </Suspense>
      )}
    </AuthLayout>
  );
}
