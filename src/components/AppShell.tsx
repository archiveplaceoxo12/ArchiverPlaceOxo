import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  CircleUserRound,
  ExternalLink,
  Flame,
  Home,
  Layers,
  Menu,
  MessageCircle,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Settings,
  ShieldCheck,
  ShoppingBag,
  X,
} from 'lucide-react';

export const FACEBOOK_PAGE_URL = 'https://www.facebook.com/SeroCatzAep/';

const NAV_GROUPS = [
  {
    label: 'Main',
    links: [
      { to: '/', label: 'Home', icon: Home, end: true },
      { to: '/services', label: 'Our Services', icon: Layers, end: false },
    ],
  },
  {
    label: 'AI',
    links: [{ to: '/chat', label: 'AI Chat', icon: MessageSquare, end: false }],
  },
  {
    label: 'Tools',
    links: [
      { to: '/speed-test', label: 'Speed Test', icon: Activity, end: false },
      { to: '/free-fire', label: 'Free Fire Lookup', icon: CircleUserRound, end: false },
      { to: '/free-fire-services', label: 'Free Fire Services', icon: Flame, end: false },
      { to: '/track-orders', label: 'Track Orders', icon: ReceiptText, end: false },
    ],
  },
  {
    label: 'Other',
    links: [
      { to: '/store', label: 'Store', icon: ShoppingBag, end: false },
      { to: '/contact', label: 'Contact Us', icon: MessageCircle, end: false },
      { to: '/owner', label: 'Owner Dashboard', icon: ShieldCheck, end: false },
      { to: '/settings', label: 'Settings', icon: Settings, end: false },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Home — ArchiverPlaceOxo',
  '/services': 'Our Services — ArchiverPlaceOxo',
  '/chat': 'AI Chat (Groq) — ArchiverPlaceOxo',
  '/speed-test': 'Speed Test — ArchiverPlaceOxo',
  '/free-fire': 'Free Fire Lookup — ArchiverPlaceOxo',
  '/free-fire-services': 'Free Fire Services — ArchiverPlaceOxo',
  '/track-orders': 'Track Orders — ArchiverPlaceOxo',
  '/owner': 'Private Owner Dashboard — ArchiverPlaceOxo',
  '/admin': 'Private Owner Dashboard — ArchiverPlaceOxo',
  '/store': 'Store — ArchiverPlaceOxo',
  '/contact': 'Contact Us — ArchiverPlaceOxo',
  '/settings': 'Settings — ArchiverPlaceOxo',
  '/privacy': 'Privacy — ArchiverPlaceOxo',
  '/terms': 'Terms — ArchiverPlaceOxo',
  '/thanks': 'Return & Order Status — ArchiverPlaceOxo',
};

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    document.title = ROUTE_TITLES[location.pathname] ?? 'ArchiverPlaceOxo';
  }, [location.pathname]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen]);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Mobile Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-zinc-200 bg-white/95 px-4 backdrop-blur lg:hidden dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="flex items-center gap-3">
          <button
            ref={menuButtonRef}
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            aria-controls="primary-sidebar"
            onClick={() => setMobileOpen((open) => !open)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-zinc-700 transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            {mobileOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
          <NavLink
            to="/"
            className="font-semibold tracking-tight text-zinc-950 whitespace-nowrap shrink-0 dark:text-white"
          >
            ArchiverPlaceOxo
          </NavLink>
        </div>
      </header>

      {/* Mobile Overlay */}
      {mobileOpen && (
        <div
          aria-hidden="true"
          onClick={() => {
            setMobileOpen(false);
            menuButtonRef.current?.focus();
          }}
          className="fixed inset-0 z-30 bg-zinc-950/50 backdrop-blur-[1px] lg:hidden"
        />
      )}

      {/* Persistent Responsive Sidebar */}
      <aside
        id="primary-sidebar"
        aria-label="Main navigation"
        className={`fixed inset-y-0 left-0 z-40 flex w-[min(84vw,272px)] flex-col border-r border-zinc-200 bg-white transition-transform duration-200 ease-out lg:translate-x-0 dark:border-zinc-800 dark:bg-zinc-950 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'lg:w-[76px]' : 'lg:w-[260px]'}`}
      >
        <div className="flex h-14 items-center justify-between border-b border-zinc-200 px-4 lg:h-16 dark:border-zinc-800">
          <NavLink
            to="/"
            className={`font-semibold tracking-tight text-zinc-950 whitespace-nowrap shrink-0 dark:text-white ${
              collapsed ? 'lg:hidden' : ''
            }`}
          >
            ArchiverPlaceOxo
          </NavLink>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => {
              setMobileOpen(false);
              menuButtonRef.current?.focus();
            }}
            aria-label="Close navigation drawer"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-blue-600 lg:hidden dark:text-zinc-400 dark:hover:bg-zinc-900"
          >
            <X size={19} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden h-9 w-9 items-center justify-center rounded-lg text-zinc-600 transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-blue-600 lg:inline-flex dark:text-zinc-400 dark:hover:bg-zinc-900"
          >
            {collapsed ? (
              <PanelLeftOpen size={18} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={18} aria-hidden="true" />
            )}
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto p-3" aria-label="Sidebar routes">
          {NAV_GROUPS.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h2
                className={`mb-1.5 px-3 text-xs font-medium text-zinc-500 dark:text-zinc-400 ${
                  collapsed ? 'lg:sr-only' : ''
                }`}
              >
                {group.label}
              </h2>
              <div className="space-y-1">
                {group.links.map(({ to, label, icon: Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    title={collapsed ? label : undefined}
                    className={({ isActive }) =>
                      `flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 ${
                        isActive
                          ? 'bg-blue-600 text-white dark:bg-blue-600 dark:text-white'
                          : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-white'
                      }`
                    }
                  >
                    <Icon size={18} className="shrink-0" aria-hidden="true" />
                    <span
                      className={`whitespace-nowrap ${collapsed ? 'lg:hidden' : ''}`}
                    >
                      {label}
                    </span>
                  </NavLink>
                ))}
              </div>
            </section>
          ))}
        </nav>

        <footer className="border-t border-zinc-200 p-3 dark:border-zinc-800">
          <a
            href={FACEBOOK_PAGE_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="Contact on Facebook"
            className="flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-sm text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-white"
          >
            <ExternalLink size={17} className="shrink-0" aria-hidden="true" />
            <span className={`whitespace-nowrap ${collapsed ? 'lg:hidden' : ''}`}>
              Contact on Facebook
            </span>
          </a>

          <div
            className={`mt-2 flex items-center gap-3 px-3 text-xs text-zinc-500 dark:text-zinc-400 ${
              collapsed ? 'lg:hidden' : ''
            }`}
          >
            <NavLink
              to="/privacy"
              className="hover:text-zinc-900 hover:underline dark:hover:text-zinc-200"
            >
              Privacy
            </NavLink>
            <span aria-hidden="true">·</span>
            <NavLink
              to="/terms"
              className="hover:text-zinc-900 hover:underline dark:hover:text-zinc-200"
            >
              Terms
            </NavLink>
            <span aria-hidden="true">·</span>
            <NavLink
              to="/owner"
              className="hover:text-zinc-900 hover:underline dark:hover:text-zinc-200"
            >
              Owner
            </NavLink>
          </div>
        </footer>
      </aside>

      {/* Main Content Area */}
      <main
        className={`min-h-screen transition-[margin] duration-200 ${
          collapsed ? 'lg:ml-[76px]' : 'lg:ml-[260px]'
        }`}
      >
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
