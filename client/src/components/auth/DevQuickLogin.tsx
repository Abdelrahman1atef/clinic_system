import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as authApi from '../../api/auth';
import type { QuickLoginUser } from '../../api/auth';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { roleDisplayName } from '../../hooks/usePermissions';
import { foldSearchText } from '../../utils/arabic';
import { namePair, personNames } from '../../utils/names';
import { Alert, Badge, Button, Card, Input } from '../ui';

/**
 * DEVELOPMENT ONLY — one-click sign-in as any active user (server `DEV_QUICK_LOGIN`). The login page loads this
 * component lazily behind `import.meta.env.DEV`, so a production build contains neither it nor its requests.
 * When the server does not offer the list (flag off, or not a development server) it renders nothing.
 */

/** Above this many users a search box filters the list. */
export const SEARCH_THRESHOLD = 12;

interface RoleGroup {
  slug: string;
  label: string;
  users: QuickLoginUser[];
}

interface OrganizationGroup {
  id: string;
  name: string;
  roles: RoleGroup[];
}

/** Keeps the server's order (organisation → role → name) while grouping. */
const groupUsers = (users: QuickLoginUser[], language: string, roleLabel: (slug: string) => string): OrganizationGroup[] => {
  const groups: OrganizationGroup[] = [];
  for (const user of users) {
    let organization = groups.find((g) => g.id === user.organization.id);
    if (!organization) {
      organization = { id: user.organization.id, name: namePair(user.organization.name, user.organization.name_ar, language).primary, roles: [] };
      groups.push(organization);
    }
    const slug = user.roles[0] ?? '';
    let role = organization.roles.find((r) => r.slug === slug);
    if (!role) {
      role = { slug, label: roleLabel(slug), users: [] };
      organization.roles.push(role);
    }
    role.users.push(user);
  }
  return groups;
};

export default function DevQuickLogin() {
  const { t, i18n } = useTranslation();
  const { login } = useAuth();
  const [users, setUsers] = useState<QuickLoginUser[] | null>(null);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const language = i18n.language;

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = await authApi.quickLoginUsers();
        if (alive && Array.isArray(list) && list.length > 0) setUsers(list);
      } catch {
        // The server does not offer quick sign-in (DEV_QUICK_LOGIN off, or not a development server): show nothing.
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, []);

  const roleLabel = useMemo(() => (slug: string) => (slug ? roleDisplayName(slug, t) : t('dev_login.no_role')), [t]);

  const groups = useMemo(() => {
    if (!users) return [];
    const needle = foldSearchText(query);
    const visible = needle
      ? users.filter((user) => {
          const names = personNames(user, language);
          const haystack = [
            names.primary,
            names.secondary,
            user.username,
            user.email,
            ...user.roles.map(roleLabel),
            user.organization.name,
            user.organization.name_ar,
            user.branch.name,
            user.branch.name_ar,
          ]
            .filter(Boolean)
            .join(' ');
          return foldSearchText(haystack).includes(needle);
        })
      : users;
    return groupUsers(visible, language, roleLabel);
  }, [users, query, language, roleLabel]);

  if (!users || users.length === 0) return null;

  const signIn = async (user: QuickLoginUser) => {
    setError(null);
    setBusyId(user.id);
    try {
      const result = await authApi.quickLogin(user.id);
      // As after a typed sign-in: the login page's effect then routes to the return path or the dashboard.
      login(result);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card title={t('dev_login.title')} className="w-full max-w-[420px]" aria-label={t('dev_login.title')}>
      <p className="mb-ds-4 text-sm text-text-secondary">{t('dev_login.hint')}</p>

      {error && (
        <Alert variant="error" className="mb-ds-4" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {users.length > SEARCH_THRESHOLD && (
        <div className="mb-ds-4">
          <Input
            type="search"
            name="dev-login-search"
            label={t('dev_login.search')}
            placeholder={t('dev_login.search_placeholder')}
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {groups.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('dev_login.no_match')}</p>
      ) : (
        <div className="space-y-ds-5">
          {groups.map((organization) => (
            <section key={organization.id} aria-label={organization.name}>
              <h3 className="mb-ds-2 text-md font-semibold text-text">{organization.name}</h3>
              <div className="space-y-ds-3">
                {organization.roles.map((role) => (
                  <div key={role.slug} role="group" aria-label={`${organization.name}: ${role.label}`}>
                    <p className="mb-ds-1 text-sm font-semibold text-text-secondary">{role.label}</p>
                    <ul className="space-y-ds-2">
                      {role.users.map((user) => (
                        <li key={user.id}>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-full"
                            isLoading={busyId === user.id}
                            disabled={busyId !== null}
                            onClick={() => void signIn(user)}
                          >
                            <span className="flex min-w-0 flex-1 items-center justify-between gap-ds-3">
                              <span className="flex min-w-0 flex-col items-start text-start">
                                <span className="max-w-full truncate">{personNames(user, language).primary}</span>
                                <span className="max-w-full truncate text-[12px] font-normal text-text-secondary" dir="ltr">
                                  {user.email ?? user.username}
                                </span>
                              </span>
                              <span className="flex shrink-0 flex-wrap justify-end gap-ds-1">
                                {user.roles.length === 0 ? (
                                  <Badge variant="secondary">{t('dev_login.no_role')}</Badge>
                                ) : (
                                  user.roles.map((slug) => (
                                    <Badge key={slug} variant="primary">
                                      {roleDisplayName(slug, t)}
                                    </Badge>
                                  ))
                                )}
                              </span>
                            </span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
