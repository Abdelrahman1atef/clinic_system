import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { useCurrency } from '../../hooks/useCurrency';
import * as organizationsApi from '../../api/organizations';
import * as settingsApi from '../../api/billing-settings';
import { ApiError, isApiError } from '../../api/client';
import { Alert, Button, Card, Checkbox, Input, useToast } from '../ui';
import { notifySetupChanged } from '../setup/setupSignal';

/** MVP v1.16 §5: the follow-up window of an organisation that never set one. */
const DEFAULT_WINDOW_DAYS = 14;

interface Props {
  /** The clinic's billing settings as loaded by the page (the default follow-up fee, the currency). */
  settings: settingsApi.BillingSettings;
  /** The page learns the saved default follow-up fee. */
  onFeeSaved: (fee: string | null) => void;
}

/**
 * 054 (MVP v1.54 §5, §9 rule 23, FR-006, owner decision D2): the owner's follow-up policy in one place — how many days the window
 * lasts, how many follow-ups it holds (or no limit) and the clinic's follow-up fee (0 = free). One *Save* writes the organisation's
 * window and allowance and, when the fee changed, the billing default; the first save clears the *Finish setup* item.
 */
export default function FollowUpPolicyCard({ settings, onFeeSaved }: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const units = useCurrency();
  const toast = useToast();
  const [loaded, setLoaded] = useState(false);
  const [days, setDays] = useState(String(DEFAULT_WINDOW_DAYS));
  const [allowance, setAllowance] = useState('1');
  const [noLimit, setNoLimit] = useState(false);
  const [fee, setFee] = useState(settings.default_follow_up_fee ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!user?.organization_id) return;
    organizationsApi
      .get(user.organization_id)
      .then((org) => {
        setDays(String(org.follow_up_window_days ?? DEFAULT_WINDOW_DAYS));
        setNoLimit(org.free_follow_ups == null);
        setAllowance(org.free_follow_ups == null ? '1' : String(org.free_follow_ups));
        setLoaded(true);
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected')));
  }, [user?.organization_id, t]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user?.organization_id) return;
    reset();
    setError(null);
    const window = Number(days);
    const windowLimits = organizationsApi.FOLLOW_UP_WINDOW_DAYS;
    if (!/^\d+$/.test(days.trim()) || window < windowLimits.min || window > windowLimits.max) {
      setFromError(new ApiError(400, t('errors.validation_failed'), { follow_up_window_days: t('organization.follow_up_window_invalid') }));
      return;
    }
    const count = Number(allowance);
    const countLimits = organizationsApi.FREE_FOLLOW_UPS;
    if (!noLimit && (!/^\d+$/.test(allowance.trim()) || count < countLimits.min || count > countLimits.max)) {
      setFromError(new ApiError(400, t('errors.validation_failed'), { free_follow_ups: t('organization.free_follow_ups_invalid') }));
      return;
    }
    setSaving(true);
    try {
      // This card owns two fields: it sends those two and nothing else, so it can never write back a column it does not edit (and it no longer re-reads the
      // organisation to carry its name along, which also removes the window in which a read-then-write pair could revert someone else's change).
      await organizationsApi.update(user.organization_id, { follow_up_window_days: window, free_follow_ups: noLimit ? null : count });
      const typed = fee.trim();
      if (typed !== '' && typed !== (settings.default_follow_up_fee ?? '')) {
        const saved = await settingsApi.update({ default_follow_up_fee: typed });
        onFeeSaved(saved.default_follow_up_fee ?? typed);
      }
      toast.show({ variant: 'success', message: t('followUpPolicy.saved') });
      // The *Finish setup* list loses its *Follow-up policy* item.
      notifySetupChanged();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const currency = settings.currency;

  return (
    <Card id="follow-up-policy" title={t('followUpPolicy.title')}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-ds-4" aria-label={t('followUpPolicy.title')}>
        <p className="text-sm text-text-secondary">{t('followUpPolicy.intro')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        {banner && <Alert variant="error">{banner}</Alert>}
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Input
            type="number"
            dir="ltr"
            inputMode="numeric"
            name="follow_up_window_days"
            min={organizationsApi.FOLLOW_UP_WINDOW_DAYS.min}
            max={organizationsApi.FOLLOW_UP_WINDOW_DAYS.max}
            step={1}
            label={t('organization.follow_up_window_days')}
            hint={t('followUpPolicy.window_hint')}
            value={days}
            disabled={!loaded}
            error={fieldErrors.follow_up_window_days}
            onChange={(e) => {
              setDays(e.target.value);
              clearField('follow_up_window_days');
            }}
          />
          <div className="flex flex-col gap-ds-2">
            <Input
              type="number"
              dir="ltr"
              inputMode="numeric"
              name="free_follow_ups"
              min={organizationsApi.FREE_FOLLOW_UPS.min}
              max={organizationsApi.FREE_FOLLOW_UPS.max}
              step={1}
              label={t('followUpPolicy.count')}
              hint={t('followUpPolicy.count_hint')}
              value={noLimit ? '' : allowance}
              placeholder={noLimit ? t('organization.free_follow_ups_none') : undefined}
              disabled={!loaded || noLimit}
              error={fieldErrors.free_follow_ups}
              onChange={(e) => {
                setAllowance(e.target.value);
                clearField('free_follow_ups');
              }}
            />
            <div className="flex flex-col gap-ds-1">
              <Checkbox name="follow_ups_no_limit" label={t('organization.free_follow_ups_none')} checked={noLimit} disabled={!loaded} onChange={(e) => setNoLimit(e.target.checked)} />
              <p className="text-xs text-text-secondary">{t('followUpPolicy.no_limit_hint')}</p>
            </div>
          </div>
          <Input
            name="default_follow_up_fee_policy"
            label={`${t('billingSettings.default_follow_up_fee')} (${currency})`}
            type="number"
            min="0"
            step={units.step}
            inputMode="decimal"
            placeholder={t('billingSettings.not_set')}
            hint={t('followUpPolicy.fee_hint')}
            value={fee}
            onChange={(e) => setFee(e.target.value)}
          />
        </div>
        <div>
          <Button type="submit" isLoading={saving} disabled={!loaded}>
            {t('followUpPolicy.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
