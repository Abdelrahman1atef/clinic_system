import { useTranslation } from 'react-i18next';
import { roleDescription, roleDisplayName } from '../../hooks/usePermissions';
import type * as rolesApi from '../../api/roles';
import { Checkbox, FormField } from '../ui';

/** Checkbox list of the organisation's roles (spec §6 rule 3: at least one) — adding, inviting and editing a user. */
export function RolePicker({
  roles, selected, onChange, error, disabledSlugs = [],
}: { roles: rolesApi.Role[]; selected: string[]; onChange: (ids: string[]) => void; error?: string; disabledSlugs?: string[] }) {
  const { t } = useTranslation();
  const toggle = (id: string, checked: boolean) => onChange(checked ? [...selected, id] : selected.filter((r) => r !== id));
  return (
    <FormField label={t('users.roles')} required error={error}>
      <div className="grid grid-cols-1 gap-ds-2 md:grid-cols-2" role="group" aria-label={t('users.roles')}>
        {roles.map((role) => (
          <Checkbox
            key={role.id}
            name="role_ids"
            value={role.id}
            label={roleDisplayName(role.slug, t)}
            hint={roleDescription(role.slug, role.description, t)}
            checked={selected.includes(role.id)}
            disabled={disabledSlugs.includes(role.slug)}
            onChange={(e) => toggle(role.id, e.target.checked)}
          />
        ))}
      </div>
    </FormField>
  );
}
