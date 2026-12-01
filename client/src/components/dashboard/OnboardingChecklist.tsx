import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Circle, ClipboardCheck } from 'lucide-react';
import * as onboardingApi from '../../api/onboarding';
import * as usersApi from '../../api/users';
import { usePermissions } from '../../hooks/usePermissions';
import { useAuth } from '../../context/AuthContext';
import { Badge, Button, Card, ProgressBar, useToast } from '../ui';
import { isApiError } from '../../api/client';
import { useSetupState } from '../setup/useSetupState';
import { notifySetupChanged } from '../setup/setupSignal';

const STEP_LINK =
  'flex items-center gap-ds-2 rounded-sm px-ds-2 py-ds-2 text-md text-text hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const MISSING_LINK = 'text-primary underline-offset-2 hover:underline';

const personName = (p: onboardingApi.MissingProvider | onboardingApi.MissingMember, language: string) =>
  language === 'ar' && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`.trim();

const branchName = (b: onboardingApi.MissingBranch, language: string) => (language === 'ar' && b.name_ar ? b.name_ar : b.name);

/**
 * §5 SR10: where a listed branch is fixed and how it reads, by step — hours and rooms open that branch's section of *Branches*;
 * a doctor for the branch is assigned in *Users*; services are added in *Services* while working in that branch.
 */
const branchEntry = (key: onboardingApi.OnboardingItemKey, path: string, id: string): { to: string; label: string } => {
  switch (key) {
    case 'hours':
      return { to: `/admin/branch?branch=${id}#hours`, label: 'onboarding.missing_branch' };
    case 'rooms':
      return { to: `/admin/branch?branch=${id}#rooms`, label: 'onboarding.missing_branch_rooms' };
    case 'branch_providers':
      return { to: path, label: 'onboarding.missing_branch_provider' };
    case 'services':
      return { to: path, label: 'onboarding.missing_branch_services' };
    default:
      return { to: path, label: 'onboarding.missing_branch' };
  }
};

/** The doctors, branches or members a step lists — each a link to where it is fixed. */
const MissingList = ({ item }: { item: onboardingApi.OnboardingItem }) => {
  const { t, i18n } = useTranslation();
  const entries = item.missing ?? [];
  if (item.done || entries.length === 0) return null;
  return (
    <ul className="mt-ds-1 flex flex-col gap-ds-1 px-ds-2" data-testid={`setup-missing-${item.key}`}>
      {entries.map((entry) => {
        if (entry.kind === 'provider') {
          return (
            <li key={entry.id} className="text-sm">
              <Link to={`/admin/billing?provider=${entry.id}`} className={MISSING_LINK}>
                {t('onboarding.missing_provider', {
                  name: personName(entry, i18n.language),
                  fees: entry.fees.map((fee) => t(`onboarding.missing_fees.${fee}`)).join(i18n.language === 'ar' ? '، ' : ', '),
                })}
              </Link>
              {entry.invited && <Badge variant="neutral" className="ms-ds-1">{t('onboarding.invited')}</Badge>}
            </li>
          );
        }
        if (entry.kind === 'member') {
          return (
            <li key={`${entry.id}-${entry.reason}`} className="text-sm">
              <Link to={item.path} className={MISSING_LINK}>
                {t(entry.reason === 'invited' ? 'onboarding.missing_member_invited' : 'onboarding.missing_member_not_provider', { name: personName(entry, i18n.language) })}
              </Link>
            </li>
          );
        }
        const { to, label } = branchEntry(item.key, item.path, entry.id);
        return (
          <li key={entry.id} className="text-sm">
            <Link to={to} className={MISSING_LINK}>
              {t(label, { name: branchName(entry, i18n.language) })}
            </Link>
          </li>
        );
      })}
    </ul>
  );
};

/**
 * 031 (MVP v1.26 §26 G22; spec US5): the clinic's first steps on the dashboard — Owners and Admins (Organization Read), until
 * they hide it. Each step links to the screen where it is done and ticks itself from the clinic's data. 049 (MVP v1.47 §5 SR1,
 * SR7): the *Finish setup* list of every clinic — the steps needed before work first, each saying what it holds back and which
 * doctors or branches are missing (each a link to fix it), then the recommended ones. The provider step offers *I treat patients
 * myself* (the user's own *Is provider*, Users Write) and *Add a doctor*; *Hide* appears only once the clinic is ready, and the
 * card comes back by itself when a required step is undone. §5 SR10 (2026-10-29): recommended steps list their branches and
 * members too, and the card also comes back for a branch or member added after *Hide* that still needs setup.
 */
export const OnboardingChecklist = ({ compact = false, alwaysVisible = false }: { compact?: boolean; alwaysVisible?: boolean } = {}) => {
  const { t } = useTranslation();
  const toast = useToast();
  const { hash } = useLocation();
  const { can, isProvider } = usePermissions();
  const { user, updateUser } = useAuth();
  const { state, setState } = useSetupState();
  const [hiding, setHiding] = useState(false);
  const [marking, setMarking] = useState(false);
  const shown = !!state && (alwaysVisible || !state.hidden) && state.items.length > 0;
  const hasHiddenTasks = !alwaysVisible && !!state?.hidden && state.items.length > 0;

  // The banner's *Finish setup* lands here (`/dashboard#setup`).
  useEffect(() => {
    if (shown && hash === '#setup') document.getElementById('setup')?.scrollIntoView?.({ block: 'start' });
  }, [shown, hash]);

  if (!state || (!shown && !hasHiddenTasks)) return null;

  if (hasHiddenTasks) {
    return (
      <Card className="flex h-full min-h-12 items-center p-ds-4" aria-label={t('onboarding.title')}>
        <div className="flex w-full items-center justify-between gap-ds-3">
          <div className="flex min-w-0 items-center gap-ds-2">
            <ClipboardCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate text-md font-semibold text-text">{t('onboarding.title')}</span>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setState({ ...state, hidden: false })}>
            {t('onboarding.show_tasks')}
          </Button>
        </div>
      </Card>
    );
  }

  const required = state.items.filter((item) => item.required);
  const recommended = state.items.filter((item) => !item.required);
  const ready = state.ready ?? required.every((item) => item.done);
  const visibleRequired = compact ? required.filter((item) => !item.done) : required;
  const doneCount = state.items.filter((item) => item.done).length;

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

  // 049 (§5 SR7): the Owner who treats patients marks themselves a provider in one click (the same audited `PUT /users/:id`).
  const markMeProvider = async () => {
    if (!user) return;
    setMarking(true);
    try {
      await usersApi.update(user.id, { is_provider: true });
      updateUser({ is_provider: true });
      toast.show({ variant: 'success', message: t('onboarding.marked_provider') });
      notifySetupChanged();
    } catch (err) {
      // A plan's provider limit answers with its own toast (028).
      if (!(isApiError(err) && err.status === 403)) toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setMarking(false);
    }
  };

  const mark = (done: boolean) =>
    done ? <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" /> : <Circle className="h-5 w-5 shrink-0 text-text-faint" aria-hidden="true" />;

  return (
    <Card
      id="setup"
      className="mb-ds-8"
      title={t('onboarding.title')}
      actions={ready && !compact && !alwaysVisible && (
        <Button variant="ghost" size="sm" isLoading={hiding} onClick={hide}>
          {t('onboarding.hide')}
        </Button>
      )}
      data-testid="onboarding-checklist"
    >
      <p className="mb-ds-1 text-sm text-text-secondary">{t('onboarding.progress', { done: doneCount, total: state.items.length })}</p>
      <ProgressBar value={doneCount} max={state.items.length} />
      <p className="mb-ds-3 text-sm text-text-secondary">{t(ready ? 'onboarding.intro_ready' : 'onboarding.intro')}</p>

      {visibleRequired.length > 0 && (
        <section aria-labelledby="setup-required-title" className="mt-ds-4">
          <h3 id="setup-required-title" className="mb-ds-2 text-md font-semibold text-text">{t('onboarding.required_title')}</h3>
          <ul className="grid grid-cols-1 gap-ds-2 lg:grid-cols-2">
            {visibleRequired.map((item) => (
              <li key={item.key} className="rounded-md border border-border p-ds-2" data-testid={`setup-step-${item.key}`}>
                <Link to={item.path} className={STEP_LINK}>
                  {mark(item.done)}
                  <span className={item.done ? 'text-text-secondary line-through' : 'font-semibold'}>{t(`onboarding.items.${item.key}`)}</span>
                  <span className="sr-only">{item.done ? t('onboarding.done') : t('onboarding.open')}</span>
                </Link>
                {!item.done && (item.blocks ?? []).length > 0 && (
                  <p className="flex flex-wrap items-center gap-ds-1 px-ds-2 text-sm text-text-secondary">
                    <span>{t('onboarding.blocks_label')}</span>
                    {(item.blocks ?? []).map((block) => (
                      <Badge key={block} variant="warning">{t(`onboarding.blocks.${block}`)}</Badge>
                    ))}
                  </p>
                )}
                <MissingList item={item} />
                {item.key === 'provider' && !item.done && (
                  <div className="mt-ds-2 flex flex-wrap gap-ds-2 px-ds-2">
                    {can('users', 'write') && !isProvider && (
                      <Button size="sm" isLoading={marking} onClick={() => void markMeProvider()}>
                        {t('onboarding.treat_myself')}
                      </Button>
                    )}
                    {can('users', 'write') && (
                      <Link to="/admin/users" className="inline-flex items-center px-ds-2 text-sm font-semibold text-primary underline-offset-2 hover:underline">
                        {t('onboarding.add_doctor')}
                      </Link>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!compact && recommended.length > 0 && (
        <section aria-labelledby="setup-recommended-title" className="mt-ds-4">
          <h3 id="setup-recommended-title" className="mb-ds-2 text-md font-semibold text-text">{t('onboarding.recommended_title')}</h3>
          <ul className="grid grid-cols-1 gap-ds-2 sm:grid-cols-2 xl:grid-cols-3">
            {recommended.map((item) => (
              <li key={item.key} data-testid={`setup-step-${item.key}`}>
                <Link to={item.path} className={STEP_LINK}>
                  {mark(item.done)}
                  <span className={item.done ? 'text-text-secondary line-through' : ''}>{t(`onboarding.items.${item.key}`)}</span>
                  <span className="sr-only">{item.done ? t('onboarding.done') : t('onboarding.open')}</span>
                  <span className="text-sm text-text-faint">{t('onboarding.optional')}</span>
                </Link>
                <MissingList item={item} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
};

export default OnboardingChecklist;
