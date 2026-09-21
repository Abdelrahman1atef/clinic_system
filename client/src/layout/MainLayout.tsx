import { useEffect } from 'react';
import { Outlet, Link, useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, Settings, LogOut, Stethoscope, Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/Button';

export default function MainLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { t, i18n } = useTranslation();

  useEffect(() => {
    document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const toggleLanguage = () => {
    void i18n.changeLanguage(i18n.language === 'en' ? 'ar' : 'en');
  };

  const getLinkClass = (path: string) => {
    const isActive = location.pathname.startsWith(path);
    return `flex items-center px-2 py-2 rounded-md ${
      isActive ? 'bg-blue-100 text-blue-700 font-medium' : 'text-gray-700 hover:bg-blue-50 hover:text-blue-600'
    }`;
  };

  return (
    <div className="flex h-screen bg-gray-50">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-e border-gray-200 flex flex-col">
        <div className="h-16 flex items-center px-6 border-b border-gray-200">
          <Stethoscope className="text-blue-600 me-2" />
          <span className="font-bold text-lg">{t('common.app_name')}</span>
        </div>
        <div className="flex-1 overflow-y-auto py-4">
          <nav className="px-4 space-y-1">
            <Link to="/dashboard" className={getLinkClass('/dashboard')}>
              <LayoutDashboard className="me-3 h-5 w-5" />
              {t('common.dashboard')}
            </Link>
            <Link to="/patients" className={getLinkClass('/patients')}>
              <Users className="me-3 h-5 w-5" />
              {t('common.patients')}
            </Link>
            <Link to="/admin/users" className={getLinkClass('/admin/users')}>
              <Users className="me-3 h-5 w-5" />
              {t('common.users_management')}
            </Link>
            <Link to="/admin/org" className={getLinkClass('/admin/org')}>
              <Settings className="me-3 h-5 w-5" />
              {t('common.settings')}
            </Link>
          </nav>
        </div>
        <div className="p-4 border-t border-gray-200">
          <div className="flex items-center">
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900">{user?.first_name} {user?.last_name}</p>
              <p className="text-xs text-gray-500">{user?.email}</p>
            </div>
            <Button variant="ghost" onClick={handleLogout} title={t('common.logout')} aria-label={t('common.logout')} className="hover:text-red-600">
              <LogOut className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="h-16 bg-white border-b border-gray-200 flex items-center justify-between px-6">
          <div></div>
          <div className="flex items-center gap-4">
            <Button variant="secondary" onClick={toggleLanguage} aria-label={t('common.language')} className="text-sm py-1">
              <Globe className="w-4 h-4 me-2" />
              {i18n.language === 'en' ? 'العربية' : 'English'}
            </Button>
            <span className="text-sm text-gray-500">{t('dashboard.welcome_nav')}, {user?.first_name}</span>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
