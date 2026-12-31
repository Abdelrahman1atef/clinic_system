import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Wallet } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Card } from '../ui';
import { ImageAvatar } from '../ImageAvatar';
import { SecondName } from '../SecondName';
import { personNames } from '../../utils/names';

/** One label/value pair on a single line (the card's compact detail row). */
const Detail = ({ label, value }: { label: string; value: ReactNode }) => (
  <div className="flex min-w-0 items-baseline gap-ds-1">
    <dt className="text-text-secondary">{label}</dt>
    <dd className="truncate text-text">{value}</dd>
  </div>
);

/**
 * 021 US16 (FR-104; MVP v1.16 §8 rule 19): the signed-in user's card on the dashboard — photo (initials without one),
 * name and role; a provider also sees their employee number, default room and specialty, and (022 US10) *My income*
 * when they hold Invoices Read; more reports can be added here later.
 *
 * Reception notes N10/N17 (2026-10-21/22): compact — no title bar (the card keeps its name for screen readers), a smaller
 * photo, the details on one line and *My income* beside the name — so the waiting room below shows without scrolling.
 */
export function MyCard() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { roleLabel, isProvider, can } = usePermissions();
  const navigate = useNavigate();
  if (!user) return null;

  // Smoke walk 1: the reader's language first (the Arabic name in Arabic), the other one under it.
  const names = personNames(user, i18n.language);
  const name = names.primary || user.username || user.email || '';
  const role = roleLabel || (isProvider ? t('common.provider') : t('common.staff'));
  const none = <span className="text-text-faint">—</span>;
  const title = t('dashboard.my_card');

  return (
    <Card aria-label={title} padding="none" className="min-w-0 p-ds-4">
      <div className="flex items-center gap-ds-3">
        <ImageAvatar size="md" name={name} src={user.avatar_url} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-md font-semibold text-text">{name}</p>
          <SecondName names={names} className="truncate text-sm" />
          <p className="truncate text-sm text-text-secondary">{role}</p>
        </div>
        {/* 050 (MVP v1.48 §20): *My income* follows Income Read (was Invoices Read). */}
        {can('income', 'read') && (
          <Button size="sm" variant="secondary" onClick={() => navigate('/billing/income')}>
            <Wallet className="h-4 w-4" aria-hidden="true" />
            {t('income.my_income')}
          </Button>
        )}
      </div>
      {isProvider && (
        <dl className="mt-ds-2 flex flex-wrap gap-x-ds-4 gap-y-ds-1 text-sm">
          <Detail label={t('dashboard.employee_number')} value={user.employee_number ? <span dir="ltr">{user.employee_number}</span> : none} />
          <Detail label={t('dashboard.room')} value={user.default_room?.name ?? none} />
          <Detail label={t('dashboard.specialty')} value={user.specialty || none} />
        </dl>
      )}
    </Card>
  );
}

export default MyCard;
