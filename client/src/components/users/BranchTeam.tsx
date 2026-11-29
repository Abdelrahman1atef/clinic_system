import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as usersApi from '../../api/users';
import { roleDisplayName, usePermissions } from '../../hooks/usePermissions';
import { personNames } from '../../utils/names';
import { Alert, Badge, Button, Card, Select, Skeleton } from '../ui';
import { UserDetailsDialog } from './UserDetailsDialog';

export function BranchTeam({ branchId, branchName }: { branchId: string; branchName: string }) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const canManage = can('users', 'write');
  const [members, setMembers] = useState<usersApi.User[] | null>(null);
  const [editing, setEditing] = useState<usersApi.User | null>(null);
  const [candidate, setCandidate] = useState('');
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    void usersApi.list().then((list) => {
      if (!current) return;
      setMembers(list);
      setFailed(false);
    }).catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [revision]);

  const assigned = (member: usersApi.User) => member.branch_id === branchId || member.branch_ids?.includes(branchId);
  const roster = members?.filter(assigned);
  const available = members?.filter((member) => !assigned(member)) ?? [];
  const selected = available.find((member) => member.id === candidate);
  const name = (member: usersApi.User) => personNames(member, i18n.language).primary;

  return (
    <div id="team">
      <Card title={t('branch_settings.section_for', { section: t('branch_settings.team'), branch: branchName })}>
        {failed && <Alert variant="error">{t('branch_settings.team_load_failed')}</Alert>}
        {!members && !failed && <Skeleton variant="block" />}
        {roster?.length === 0 && <p className="text-sm text-text-secondary">{t('branch_settings.team_empty')}</p>}
        {!!roster?.length && (
          <ul className="divide-y divide-border">
            {roster.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center justify-between gap-ds-2 py-ds-2">
                <div className="min-w-0">
                  <p className="break-words font-medium" dir="auto">{name(member)}</p>
                  <p className="text-sm text-text-secondary">
                    {member.roles.map((role) => roleDisplayName(role.slug, t)).join(', ')}
                  </p>
                </div>
                <Badge variant="secondary">
                  {t(member.branch_id === branchId ? 'users.default_branch' : 'branch_settings.additional_branch')}
                </Badge>
                {canManage && (
                  <Button variant="ghost" size="sm" onClick={() => setEditing(member)}>
                    {t('users.edit_details')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && available.length > 0 && (
          <div className="mt-ds-3 grid grid-cols-1 items-end gap-ds-2 sm:grid-cols-2">
            <Select
              name="branch_team_employee"
              label={t('branch_settings.choose_employee')}
              value={candidate}
              onChange={(event) => setCandidate(event.target.value)}
              options={available.map((member) => ({ value: member.id, label: name(member) }))}
              placeholder={t('branch_settings.choose_employee')}
            />
            <Button variant="secondary" disabled={!selected} onClick={() => selected && setEditing(selected)}>
              {t('branch_settings.manage_assignment')}
            </Button>
          </div>
        )}
      </Card>
      {canManage && (
        <UserDetailsDialog
          user={editing}
          suggestedBranchId={editing && !assigned(editing) ? branchId : undefined}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setCandidate('');
            setRevision((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}
