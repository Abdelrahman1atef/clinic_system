import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, CreditCard, KeyRound, LogOut, MonitorOff, Repeat, ShieldCheck, UserRound } from 'lucide-react';
import * as authApi from '../api/auth';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { Button, Modal, Popover, ThemeChoiceControl, Toggle } from '../components/ui';
import { useBillAlerts } from '../components/billing/BillAlerts';
import { setPreference, usePreference } from '../preferences/store';
import { ImageAvatar } from '../components/ImageAvatar';
import { namePair, personNames } from '../utils/names';
import LanguageToggle from './LanguageToggle';
import TimeFormatToggle from './TimeFormatToggle';
import MyProfileDialog from './MyProfileDialog';
import ChangePasswordDialog from '../components/auth/ChangePasswordDialog';
import SecurityDialog from '../components/mfa/SecurityDialog';
import SwitchClinicDialog from '../components/auth/SwitchClinicDialog';

/**
 * 021 US17 (FR-108, research R31): the user button at the end of the control bar — name and role, *My profile*,
 * *Sign out* and *Sign out of all devices* (moved here from the sidebar, which can now be a rail). On narrow screens,
 * where the bar has no room for them, it also holds the time-format and language switches. 030: the theme switch.
 */
export default function UserMenu() {
  const { t, i18n } = useTranslation();
  const { user, logout } = useAuth();
  const { roleLabel, can } = usePermissions();
  const navigate = useNavigate();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  // 013 B005-1: ending every session (a lost or shared device) is confirmed first — it signs this device out too.
  const [confirmAll, setConfirmAll] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const theme = usePreference('theme');
  const staffChatSound = usePreference('staff_chat_sound');
  const billSound = usePreference('bill_alert_sound');
  const desk = useBillAlerts().eligible;
  // 035 (MVP v1.31 §6 rule 30): a person in several clinics switches here — two clicks (menu, clinic).
  const [clinics, setClinics] = useState<authApi.MembershipChoice[]>([]);
  const [switchOpen, setSwitchOpen] = useState(false);
  const supportSession = Boolean(user?.support_session);
  useEffect(() => {
    if (!user || supportSession) return;
    let live = true;
    void (async () => {
      try {
        const list = await authApi.memberships();
        if (live) setClinics(Array.isArray(list) ? list : []);
      } catch {
        // No list, no *Switch clinic* — the rest of the menu works as before.
        if (live) setClinics([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [user?.id, supportSession]); // eslint-disable-line react-hooks/exhaustive-deps

  // Smoke walk 1: the Arabic name in the Arabic interface (English without one).
  const fullName = user ? personNames(user, i18n.language).primary : '';
  const shortName = user ? namePair(user.first_name, user.first_name_ar, i18n.language).primary : '';
  const role = roleLabel || (user?.is_provider ? t('common.provider') : t('common.staff'));
  const label = t('topbar.user_menu', { name: fullName || user?.email || '' });

  const signOut = async () => {
    setOpen(false);
    await logout();
    navigate('/login');
  };

  const signOutEverywhere = async () => {
    setSigningOut(true);
    await logout(true);
    navigate('/login');
  };

  const itemClass = 'w-full justify-start';

  return (
    <>
      <Button
        ref={anchor}
        variant="ghost"
        size="sm"
        className="gap-ds-2 px-ds-1"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ImageAvatar size="sm" name={fullName || user?.email || ''} src={user?.avatar_url} />
        <span className="hidden max-w-[140px] truncate text-md font-medium text-text lg:inline">{shortName}</span>
        <ChevronDown className="h-4 w-4" aria-hidden="true" />
      </Button>

      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={label} placement="bottom" className="w-[280px]">
        <div className="flex items-center gap-ds-3 border-b border-border px-ds-1 pb-ds-3">
          <ImageAvatar size="md" name={fullName || user?.email || ''} src={user?.avatar_url} />
          <div className="min-w-0">
            <p className="truncate text-md font-semibold text-text" title={fullName}>
              {fullName}
            </p>
            <p className="truncate text-sm text-text-secondary">{role}</p>
          </div>
        </div>
        <div className="flex flex-col gap-ds-1 pt-ds-2">
          {clinics.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              className={itemClass}
              onClick={() => {
                setOpen(false);
                setSwitchOpen(true);
              }}
            >
              <Repeat className="h-4 w-4" aria-hidden="true" />
              {t('clinic_choice.switch')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className={itemClass}
            onClick={() => {
              setOpen(false);
              setProfileOpen(true);
            }}
          >
            <UserRound className="h-4 w-4" aria-hidden="true" />
            {t('topbar.my_profile')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={itemClass}
            onClick={() => {
              setOpen(false);
              setChangePasswordOpen(true);
            }}
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            {t('auth.change_password')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={itemClass}
            onClick={() => {
              setOpen(false);
              setSecurityOpen(true);
            }}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {t('mfa.title')}
          </Button>
          {/* 032: the Owner's subscription — two clicks from anywhere. */}
          {can('subscription', 'read') && (
            <Button
              variant="ghost"
              size="sm"
              className={itemClass}
              onClick={() => {
                setOpen(false);
                navigate('/admin/subscription');
              }}
            >
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              {t('nav.subscription')}
            </Button>
          )}
          {/* 030 (FR-010): open the menu, pick a theme — two clicks. */}
          <div className="px-ds-2 py-ds-1">
            <ThemeChoiceControl value={theme} onChange={(choice) => setPreference('theme', choice)} showLabel />
          </div>
          {/* 060 (MVP v1.60 §6 rule 9): the chime of the desk's bill pop-up, switched here. */}
          {desk && (
            <div className="px-ds-2 py-ds-1">
              <Toggle checked={billSound} onChange={(on) => setPreference('bill_alert_sound', on)} label={t('bill_alerts.sound')} />
            </div>
          )}
          {can('staff_chat', 'read') && (
            <div className="px-ds-2 py-ds-1">
              <Toggle checked={staffChatSound} onChange={(on) => setPreference('staff_chat_sound', on)} label={t('staffChat.sound')} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-ds-2 px-ds-2 py-ds-1 lg:hidden">
            <TimeFormatToggle />
            <LanguageToggle />
          </div>
          <Button variant="ghost" size="sm" className={itemClass} onClick={() => void signOut()}>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            {t('common.logout')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={`${itemClass} hover:text-danger`}
            onClick={() => {
              setOpen(false);
              setConfirmAll(true);
            }}
          >
            <MonitorOff className="h-4 w-4" aria-hidden="true" />
            {t('common.logout_all')}
          </Button>
        </div>
      </Popover>

      <MyProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
      <ChangePasswordDialog open={changePasswordOpen} onClose={() => setChangePasswordOpen(false)} />
      <SecurityDialog open={securityOpen} onClose={() => setSecurityOpen(false)} />
      {switchOpen && <SwitchClinicDialog open={switchOpen} memberships={clinics} onClose={() => setSwitchOpen(false)} />}

      <Modal
        open={confirmAll}
        size="sm"
        onClose={() => setConfirmAll(false)}
        title={t('common.logout_all')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAll(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" isLoading={signingOut} onClick={() => void signOutEverywhere()}>
              {t('common.logout_all')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">{t('common.logout_all_confirm')}</p>
      </Modal>
    </>
  );
}
