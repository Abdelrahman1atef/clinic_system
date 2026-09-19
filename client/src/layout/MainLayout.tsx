import React from 'react';
import { Outlet, Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { LayoutDashboard, Users, Settings, LogOut, Stethoscope } from 'lucide-react';

export default function MainLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="flex h-screen bg-gray-50">
      {/* Sidebar */}
      <div className="w-64 bg-white border-r border-gray-200 flex flex-col">
        <div className="h-16 flex items-center px-6 border-b border-gray-200">
          <Stethoscope className="text-blue-600 mr-2" />
          <span className="font-bold text-lg">Clinic System</span>
        </div>
        <div className="flex-1 overflow-y-auto py-4">
          <nav className="px-4 space-y-1">
            <Link to="/dashboard" className="flex items-center px-2 py-2 text-gray-700 hover:bg-blue-50 hover:text-blue-600 rounded-md">
              <LayoutDashboard className="mr-3 h-5 w-5" />
              Dashboard
            </Link>
            <Link to="/patients" className="flex items-center px-2 py-2 text-gray-700 hover:bg-blue-50 hover:text-blue-600 rounded-md">
              <Users className="mr-3 h-5 w-5" />
              Patients
            </Link>
            <Link to="/admin/users" className="flex items-center px-2 py-2 text-gray-700 hover:bg-blue-50 hover:text-blue-600 rounded-md">
              <Users className="mr-3 h-5 w-5" />
              User Management
            </Link>
            <Link to="/admin/org" className="flex items-center px-2 py-2 text-gray-700 hover:bg-blue-50 hover:text-blue-600 rounded-md">
              <Settings className="mr-3 h-5 w-5" />
              Organization
            </Link>
          </nav>
        </div>
        <div className="p-4 border-t border-gray-200">
          <div className="flex items-center">
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900">{user?.first_name} {user?.last_name}</p>
              <p className="text-xs text-gray-500">{user?.email}</p>
            </div>
            <button onClick={handleLogout} className="p-2 text-gray-400 hover:text-red-600">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="h-16 bg-white border-b border-gray-200 flex items-center justify-end px-6">
           <span className="text-sm text-gray-500">Welcome, {user?.first_name}</span>
        </header>
        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
