import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Circle } from 'lucide-react';
import * as onboardingApi from '../../api/onboarding';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Card, ProgressBar, useToast } from '../ui';
import { isApiError } from '../../api/client';

/**
 * 031 (MVP v1.26 §26 G22; spec US5): the new clinic's first steps on the dashboard — Owners and Admins (Organization
 * Read) of a clinic that signed up on its own, until they hide it. Each step links to the screen where it is done and
 * ticks itself from the clinic's data when the dashboard is opened again; *Hide* appears once every required step is done.
 */
export const OnboardingChecklist = () => {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const allowed = can('organization', 'read');
  const [state, setState] = useState<onboardingApi.Onboarding | null>(null);
  const [hiding, setHiding] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    // The card is a helper: when it cannot load, the dashboard simply goes without it.
    onboardingApi
      .onboarding()
      .then((data) => {
        if (!cancelled) setState(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [allowed]);

  if (!allowed || !state || state.hidden || !state.signup_at) return null;

  const required = state.items.filter((item) => item.required);
  const doneCount = state.items.filter((item) => item.done).length;
  const canHide = required.every((item) => item.done);

  const hide = async () => {
    setHiding(true);
    try {
      await onboardingApi.hideOnboarding();
      setState({ ...state, hidden: true });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setHiding(false);
    }
  };

  return (
    <Card
      className="mb-ds-6"
      title={t('onboarding.title')}
      actions={
        canHide && (
          <Button variant="ghost" size="sm" isLoading={hiding} onClick={hide}>
            {t('onboarding.hide')}
          </Button>
        )
      }
      data-testid="onboarding-checklist"
    >
      <p className="mb-ds-3 text-sm text-text-secondary">{t('onboarding.intro')}</p>
      <p className="mb-ds-1 text-sm text-text-secondary">{t('onboarding.progress', { done: doneCount, total: state.items.length })}</p>
      <ProgressBar value={doneCount} max={state.items.length} />
      <ul className="mt-ds-4 grid grid-cols-1 gap-ds-2 sm:grid-cols-2 xl:grid-cols-3">
        {state.items.map((item) => (
          <li key={item.key}>
            <Link
              to={item.path}
              className="flex items-center gap-ds-2 rounded-sm px-ds-2 py-ds-2 text-md text-text hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {item.done ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <Circle className="h-5 w-5 shrink-0 text-text-faint" aria-hidden="true" />
              )}
              <span className={item.done ? 'text-text-secondary line-through' : ''}>{t(`onboarding.items.${item.key}`)}</span>
              <span className="sr-only">{item.done ? t('onboarding.done') : t('onboarding.open')}</span>
              {!item.required && <span className="text-sm text-text-faint">{t('onboarding.optional')}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
};

export default OnboardingChecklist;
