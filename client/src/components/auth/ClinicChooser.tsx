import { useTranslation } from 'react-i18next';
import { Building2, ChevronRight } from 'lucide-react';
import type { MembershipChoice } from '../../api/auth';
import { tenantLogoUrl } from '../../api/public';
import { roleDisplayName } from '../../hooks/usePermissions';
import { Button } from '../ui';

interface Props {
  memberships: MembershipChoice[];
  /** The membership being opened (shows it busy and holds the others). */
  busyId: string | null;
  onChoose: (userId: string) => void;
}

/**
 * 035 (MVP v1.31 §6 rules 29–30): the person's clinics, one row each — the clinic's name in the page language, its logo,
 * the person's roles there and a state note (read-only / cancelled / current) — opened in one click. Used after sign-in
 * and by *Switch clinic*.
 */
export default function ClinicChooser({ memberships, busyId, onChoose }: Props) {
  const { t, i18n } = useTranslation();
  const nameOf = (m: MembershipChoice) => (i18n.language.startsWith('ar') && m.organization.name_ar ? m.organization.name_ar : m.organization.name);
  const separator = i18n.language.startsWith('ar') ? '، ' : ', ';

  return (
    <ul className="space-y-ds-3" aria-label={t('clinic_choice.list')}>
      {memberships.map((m) => (
        <li key={m.user_id}>
          <Button
            variant="secondary"
            disabled={busyId !== null || m.current === true}
            aria-current={m.current ? 'true' : undefined}
            onClick={() => onChoose(m.user_id)}
            className="h-auto w-full justify-start gap-ds-4 rounded-md p-ds-4 text-start font-normal"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-table-header text-text-secondary" aria-hidden="true">
              {m.organization.has_logo ? <img src={tenantLogoUrl(m.organization.slug)} alt="" className="h-10 w-10 object-contain" /> : <Building2 className="h-5 w-5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-md font-semibold text-text">{nameOf(m)}</span>
              <span className="block truncate text-sm text-text-secondary">
                {m.roles.map((slug) => roleDisplayName(slug, t)).join(separator)}
                {m.organization.status === 'suspended' && ` · ${t('clinic_choice.read_only')}`}
                {m.organization.status === 'cancelled' && ` · ${t('clinic_choice.cancelled')}`}
                {m.current && ` · ${t('clinic_choice.current')}`}
              </span>
            </span>
            <span className="shrink-0 text-sm text-text-secondary">
              {busyId === m.user_id ? t('clinic_choice.opening') : <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
