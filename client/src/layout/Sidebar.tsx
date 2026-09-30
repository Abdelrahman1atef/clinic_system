import { NavLink, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { LogOut, MonitorOff, Stethoscope } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { Avatar, Button, Modal, cn } from '../components/ui';
import { visibleSections } from './navigation';
import { usePermissions } from '../hooks/usePermissions';

/** 264px sidebar: brand, grouped navigation with inset-bar active state, profile block (reference: .sidebar*). */
export default function Sidebar() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const { canAny, roleLabel } = usePermissions();
  const navigate = useNavigate();
  const sections = visibleSections(canAny);

  // 013 B005-1: ending every session (a lost or shared device) is confirmed first — it signs this device out too.
  const [confirmAll, setConfirmAll] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleLogoutAll = async () => {
    setSigningOut(true);
    await logout(true);
    navigate('/login');
  };

  const fullName = [user?.first_name, user?.last_name].filter(Boolean).join(' ');

  return (
    <aside className="flex h-full w-sidebar shrink-0 flex-col border-e border-border bg-surface" aria-label={t('common.open_menu')}>
      <div className="flex h-header items-center gap-ds-2 border-b border-border px-ds-6">
        <Stethoscope className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
        <span className="truncate text-lg font-bold text-text">{t('common.app_name')}</span>
      </div>

      <nav className="flex-1 overflow-y-auto overscroll-contain px-[14px] py-ds-4">
        {sections.map((section) => (
          <div key={section.labelKey}>
            <div className="mb-[10px] mt-ds-5 px-[14px] text-[11px] font-bold uppercase tracking-[0.8px] text-text-faint first:mt-0">
              {t(section.labelKey)}
            </div>
            {section.items.map((item) => {
              const Icon = item.icon;
              const label = t(item.labelKey);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      'mb-[2px] flex items-center gap-ds-3 rounded-sm px-[14px] py-ds-3 text-md font-medium text-text transition-colors duration-base ease-ds hover:bg-sidebar-hover',
                      isActive && 'inset-bar-start bg-primary-light font-bold text-primary'
                    )
                  }
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="truncate" title={label}>
                    {label}
                  </span>
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="flex items-center gap-ds-3 border-t border-border p-ds-3">
        <Avatar size="sm" name={fullName || user?.email} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-md font-medium text-text" title={fullName}>
            {fullName}
          </p>
          <p className="truncate text-[12px] text-text-secondary">{roleLabel || (user?.is_provider ? t('common.provider') : t('common.staff'))}</p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={t('common.logout')}
          title={t('common.logout')}
          onClick={handleLogout}
          className="hover:text-danger"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={t('common.logout_all')}
          title={t('common.logout_all')}
          onClick={() => setConfirmAll(true)}
          className="hover:text-danger"
        >
          <MonitorOff className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <Modal
        open={confirmAll}
        size="sm"
        onClose={() => setConfirmAll(false)}
        title={t('common.logout_all')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAll(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" isLoading={signingOut} onClick={handleLogoutAll}>{t('common.logout_all')}</Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">{t('common.logout_all_confirm')}</p>
      </Modal>
    </aside>
  );
}
