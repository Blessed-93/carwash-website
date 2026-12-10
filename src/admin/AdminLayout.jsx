import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  CalendarDays,
  ExternalLink,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { adminApi } from '../services/adminApi';
import './admin.css';

const navigation = [
  {
    label: 'Dashboard',
    path: '/admin',
    icon: BarChart3,
    end: true,
  },
  {
    label: 'Bookings',
    path: '/admin/bookings',
    icon: CalendarDays,
  },
];

export default function AdminLayout() {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  useEffect(() => {
    if (!sidebarOpen) return undefined;

    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };

    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [sidebarOpen]);

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError('');

    try {
      await adminApi.logout();
      navigate('/admin/login', { replace: true });
    } catch (error) {
      if (error.status === 401) {
        navigate('/admin/login', { replace: true });
        return;
      }

      setLogoutError(error.message || 'Unable to log out. Please try again.');
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="admin-shell">
      {sidebarOpen && (
        <button
          type="button"
          className="admin-sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        id="admin-sidebar"
        className={`admin-sidebar ${sidebarOpen ? 'admin-sidebar-open' : ''}`}
        aria-label="Administrator sidebar"
      >
        <div className="admin-sidebar-brand">
          <div className="admin-brand-mark" aria-hidden="true">
            EC
          </div>
          <div>
            <h2>
              Express <span>Car Wash</span>
            </h2>
            <p>ADMINISTRATION</p>
          </div>
          <button
            type="button"
            className="admin-mobile-close"
            aria-label="Close navigation"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={20} />
          </button>
        </div>

        <p className="admin-sidebar-section">WORKSPACE</p>

        <nav className="admin-sidebar-nav" aria-label="Admin navigation">
          {navigation.map(({ label, path, icon: Icon, end }) => (
            <NavLink
              key={path}
              to={path}
              end={end}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `admin-nav-link ${isActive ? 'admin-nav-link-active' : ''}`
              }
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="admin-sidebar-bottom">
          <Link to="/" className="admin-public-site-link">
            <ExternalLink size={16} aria-hidden="true" />
            <span>View customer website</span>
          </Link>
          <button
            type="button"
            className="admin-logout-button"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            <LogOut size={18} aria-hidden="true" />
            <span>{loggingOut ? 'Signing out…' : 'Logout'}</span>
          </button>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <button
            type="button"
            className="admin-mobile-menu"
            aria-label="Open navigation"
            aria-controls="admin-sidebar"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={21} />
          </button>
          <div className="admin-topbar-heading">
            <p>EXPRESS CAR WASH</p>
            <h1>Administrator</h1>
          </div>
          <span className="admin-topbar-badge">Admin workspace</span>
        </header>

        <main className="admin-content">
          {logoutError && (
            <div className="admin-alert admin-alert-error" role="alert">
              {logoutError}
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
