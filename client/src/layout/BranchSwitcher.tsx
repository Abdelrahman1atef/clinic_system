import { useTranslation } from 'react-i18next';
import { Select } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { chooseActiveBranch } from '../context/activeBranch';

/**
 * 047 (MVP v1.45 §6 rule 35): the branch the member is working in, switched from the header — shown only to someone who
 * works in more than one branch. A change reloads the page in view for the new branch (AppShell keys the content by it).
 */
export default function BranchSwitcher({ className = '' }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const { user, updateUser } = useAuth();
  const branches = user?.branches ?? [];
  if (!user || branches.length < 2) return null;

  const options = branches.map((b) => ({ value: b.id, label: (i18n.language === 'ar' && b.name_ar) || b.name }));
  return (
    <div className={className}>
      <Select
        aria-label={t('topbar.branch')}
        title={t('topbar.branch')}
        options={options}
        value={user.branch_id}
        onChange={(e) => updateUser(chooseActiveBranch(user, e.target.value))}
      />
    </div>
  );
}
