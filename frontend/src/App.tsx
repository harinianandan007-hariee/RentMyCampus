import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MotionConfig } from 'motion/react';
import {
  Bell,
  Boxes,
  ClipboardList,
  Layers,
  LayoutDashboard,
  Package,
  PackagePlus,
  PenTool,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Truck,
  User,
  Users,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandLogo } from './components/BrandLogo';
import { DatabaseSetupNotice } from './components/DatabaseSetupNotice';
import { AuthLandingPage } from './pages/AuthLandingPage';
import { SplashScreen } from './pages/SplashScreen';
import { OnboardingRoleSelect } from './pages/OnboardingRoleSelect';
import { BuyerPortal, type BuyerSection } from './pages/BuyerPortal';
import { SellerPortal } from './pages/SellerPortal';
import { VolunteerPortal } from './pages/VolunteerPortal';
import { AdminPortal, type AdminTab } from './pages/AdminPortal';
import { DesktopSidebar, type NavItem, type PortalView } from './layouts/DesktopSidebar';
import { UtilityHeader } from './layouts/UtilityHeader';
import { MobileFloatingNav } from './layouts/MobileFloatingNav';
import { Button, SurfaceCard } from './components/ui/Primitives';
import { useWorkspaceScroll } from './hooks/useWorkspaceScroll';
import {
  getSavedOnboardingIntent,
  hasCompletedOnboarding,
  markOnboardingCompleted,
  type OnboardingIntent,
} from './services/onboarding';
import type { UserRole } from '../../shared/types/database';

function getDefaultPortalForRole(role?: UserRole | null): PortalView {
  if (role === 'admin' || role === 'super_admin') return 'admin';
  if (role === 'volunteer') return 'volunteer';
  if (role === 'seller') return 'seller';
  return 'buyer';
}

function getAllowedPortalsForRole(role?: UserRole | null): PortalView[] {
  if (role === 'admin' || role === 'super_admin') {
    return ['admin', 'buyer', 'seller', 'volunteer'];
  }
  if (role === 'volunteer') {
    return ['volunteer', 'buyer'];
  }
  if (role === 'seller') {
    return ['seller'];
  }
  return ['buyer', 'volunteer'];
}

function isAdminPathOrHash(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  return path === '/admin' || path.startsWith('/admin/') || hash === '#admin';
}

function clearAdminPathOrHash() {
  if (typeof window === 'undefined') return;
  if (isAdminPathOrHash()) {
    try {
      window.history.replaceState(null, '', '/');
    } catch {
      // Ignore history errors in restricted environments
    }
  }
}

const WORKSPACE_HEADERS: Record<PortalView, { title: string; subtitle: string }> = {
  buyer: {
    title: 'Campus Equipment, Stationery & Printing',
    subtitle: 'MSAJCE Storefront · Free ₹0 Classroom Delivery · Real-Time Firestore Stock',
  },
  seller: {
    title: 'Seller Intake Counter',
    subtitle: 'List verified college hardware & textbooks for direct RentMyCampus purchase',
  },
  volunteer: {
    title: 'Volunteer Classroom Dispatch',
    subtitle: 'Campus delivery assignments, order tracking & student handovers',
  },
  admin: {
    title: 'Operations Control Centre',
    subtitle: 'Catalogue management, stock audit, approvals, printing & financial ledgers',
  },
};

function RentMyCampusShell() {
  const {
    user,
    profile,
    profileChecked,
    registrationInProgress,
    loading,
    health,
    healthLoading,
    refreshHealth,
    signOut,
    unreadCount,
  } = useAuth();

  const [splashDone, setSplashDone] = useState(false);
  const [onboardingDone, setOnboardingDone] = useState(() => hasCompletedOnboarding());
  const [authPrompt, setAuthPrompt] = useState<'none' | 'auth'>(() =>
    isAdminPathOrHash() ? 'auth' : 'none'
  );
  const [authIntent, setAuthIntent] = useState<OnboardingIntent>(() =>
    isAdminPathOrHash() ? 'admin' : getSavedOnboardingIntent()
  );

  const [portal, setPortal] = useState<PortalView>('buyer');
  const [buyerSection, setBuyerSection] = useState<BuyerSection>('catalogue');
  const [sellerView, setSellerView] = useState<'submit' | 'history'>('submit');
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [buyerCartCount, setBuyerCartCount] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const { scrollWorkspaceToTop } = useWorkspaceScroll();

  const dbReady = Boolean(health?.configured && health?.dbConnected);
  const allowedPortals = useMemo<PortalView[]>(
    () => (user && profile ? getAllowedPortalsForRole(profile.role) : ['buyer']),
    [user, profile]
  );
  const defaultPortal = useMemo(() => getDefaultPortalForRole(profile?.role), [profile?.role]);

  const handleSplashComplete = useCallback(() => {
    setSplashDone(true);
  }, []);

  // Ensure authenticated users always count as onboarded and redirect cleanly to their authorized portal
  useEffect(() => {
    if (user && !onboardingDone) {
      const roleIntent: OnboardingIntent =
        profile?.role === 'admin' || profile?.role === 'super_admin'
          ? 'admin'
          : profile?.role === 'seller'
            ? 'seller'
            : 'buyer';
      markOnboardingCompleted(roleIntent);
      setOnboardingDone(true);
    }
  }, [user, profile?.role, onboardingDone]);

  useEffect(() => {
    if (profile?.role) {
      const nextDefault = getDefaultPortalForRole(profile.role);
      setPortal(nextDefault);
      setAuthPrompt('none');
      if (profile.role !== 'admin' && profile.role !== 'super_admin') {
        clearAdminPathOrHash();
      }
    } else if (!user) {
      setPortal('buyer');
      setBuyerSection('catalogue');
      setSellerView('submit');
      setAdminTab('overview');
      setCartOpen(false);
      setMobileMenuOpen(false);
    }
  }, [user, profile?.uid, profile?.role]);

  // Route & URL guard enforcement for /admin or #admin
  useEffect(() => {
    const syncRouteGuard = () => {
      if (isAdminPathOrHash()) {
        if (user && profile) {
          const isAdmin =
            (profile.role === 'admin' || profile.role === 'super_admin') && profile.status === 'active';
          if (isAdmin) {
            setPortal('admin');
          } else {
            clearAdminPathOrHash();
            setPortal(defaultPortal);
          }
        } else if (!user) {
          setAuthIntent('admin');
          setAuthPrompt('auth');
        }
      }
    };

    syncRouteGuard();
    window.addEventListener('popstate', syncRouteGuard);
    window.addEventListener('hashchange', syncRouteGuard);
    return () => {
      window.removeEventListener('popstate', syncRouteGuard);
      window.removeEventListener('hashchange', syncRouteGuard);
    };
  }, [user, profile, defaultPortal]);

  // Hard portal permission guard
  useEffect(() => {
    if (!user && portal !== 'buyer') {
      setPortal('buyer');
    } else if (profile?.role && !allowedPortals.includes(portal)) {
      setPortal(defaultPortal);
    }
  }, [user, portal, allowedPortals, defaultPortal, profile?.role]);

  // 1. Mobile App Opening Splash Experience (~1.55s)
  if (!splashDone) {
    return <SplashScreen onComplete={handleSplashComplete} />;
  }

  // 2. Loading skeleton while resolving Firebase connection & auth state after splash
  if (loading || healthLoading) {
    return (
      <div className="min-h-screen bg-[#F7F5EC] text-[#293129] flex items-center justify-center p-6">
        <SurfaceCard padding="lg" className="w-full max-w-md space-y-4">
          <div className="flex items-center gap-3">
            <BrandLogo className="w-9 h-9" />
            <div>
              <p className="font-heading text-base font-bold text-[#536B57]">RentMyCampus</p>
              <p className="text-xs text-[#737B70]">Verifying secure campus session...</p>
            </div>
          </div>
          <div className="h-2 bg-[#E3E3D9] rounded-full overflow-hidden">
            <div className="h-full w-1/2 bg-[#536B57] animate-pulse rounded-full" />
          </div>
        </SurfaceCard>
      </div>
    );
  }

  // 3. Database connectivity guard
  if (!dbReady) {
    return (
      <div className="min-h-screen bg-[#F7F5EC] text-[#293129] p-4 sm:p-6">
        <DatabaseSetupNotice health={health} onRetry={refreshHealth} loading={healthLoading} />
      </div>
    );
  }

  // 4. Signed-in authentication & verification lifecycle gates
  if (registrationInProgress) {
    return <AuthLandingPage initialIntent={authIntent} initialMode="register" />;
  }

  if (user && !user.emailVerified) {
    return <AuthLandingPage verificationPendingUser={user} initialIntent={authIntent} />;
  }

  if (user && profileChecked && !profile) {
    return <AuthLandingPage googleOnboardingUser={user} initialIntent={authIntent} />;
  }

  if (user && (!profile || profile.uid !== user.uid)) {
    return (
      <div className="min-h-screen bg-[#F7F5EC] text-[#293129] flex items-center justify-center p-6">
        <SurfaceCard padding="lg" className="w-full max-w-md text-center space-y-3">
          <BrandLogo className="w-10 h-10 mx-auto" />
          <p className="text-sm font-semibold text-[#536B57]">Loading your verified MSAJCE profile...</p>
        </SurfaceCard>
      </div>
    );
  }

  // 5. Logged-out Visitor Routing (First-Time Onboarding vs Returning Catalogue vs Auth)
  if (!user) {
    if (authPrompt === 'auth') {
      return (
        <AuthLandingPage
          initialIntent={authIntent}
          initialMode="login"
          onBack={() => {
            clearAdminPathOrHash();
            setAuthPrompt('none');
          }}
          backLabel={onboardingDone ? 'Back to Catalogue' : 'Back to Role Selection'}
          onBrowseGuest={() => {
            clearAdminPathOrHash();
            markOnboardingCompleted(authIntent === 'seller' ? 'seller' : 'buyer');
            setOnboardingDone(true);
            setAuthPrompt('none');
            setPortal('buyer');
            setBuyerSection('catalogue');
          }}
          onSwitchIntent={(nextIntent) => {
            setAuthIntent(nextIntent);
          }}
        />
      );
    }

    if (!onboardingDone) {
      return (
        <OnboardingRoleSelect
          onSelectBuyer={() => {
            markOnboardingCompleted('buyer');
            setOnboardingDone(true);
            setAuthIntent('buyer');
            setAuthPrompt('auth');
          }}
          onSelectSeller={() => {
            markOnboardingCompleted('seller');
            setOnboardingDone(true);
            setAuthIntent('seller');
            setAuthPrompt('auth');
          }}
          onSelectAdmin={() => {
            setAuthIntent('admin');
            setAuthPrompt('auth');
          }}
          onBrowseGuest={() => {
            markOnboardingCompleted('buyer');
            setOnboardingDone(true);
            setAuthPrompt('none');
            setPortal('buyer');
            setBuyerSection('catalogue');
          }}
        />
      );
    }
  }

  const isSuspended = profile?.status === 'suspended';
  const isAuthorisedAdmin = Boolean(
    profile &&
      (profile.role === 'admin' || profile.role === 'super_admin') &&
      profile.status === 'active'
  );

  const openGuestAuth = (intent: OnboardingIntent = 'buyer') => {
    setAuthIntent(intent);
    setAuthPrompt('auth');
    setCartOpen(false);
    setMobileMenuOpen(false);
  };

  const handleSelectPortal = (next: PortalView) => {
    if (!allowedPortals.includes(next)) return;
    setPortal(next);
    setMobileMenuOpen(false);
  };

  // Compute Workspace Navigation Items for DesktopSidebar & MobileFloatingNav
  const navItems: NavItem[] = (() => {
    if (portal === 'buyer') {
      return [
        { id: 'catalogue', label: 'Catalogue', icon: Layers },
        { id: 'stationery', label: 'Stationery', icon: PenTool },
        { id: 'printing', label: 'Print', icon: Printer },
        { id: 'orders', label: 'Orders', icon: Package },
        {
          id: 'account',
          label: user ? 'Account' : 'Sign In',
          icon: User,
          badge: user && unreadCount > 0 ? unreadCount : undefined,
        },
      ];
    }
    if (portal === 'seller') {
      return [
        { id: 'submit', label: 'Submit Gear', icon: PackagePlus },
        { id: 'history', label: 'Submissions', icon: ClipboardList },
      ];
    }
    if (portal === 'volunteer') {
      return [{ id: 'queue', label: 'Deliveries', icon: Truck }];
    }
    return [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'users', label: 'Approvals', icon: Users },
      { id: 'catalogue', label: 'Catalogue', icon: Layers },
      { id: 'inventory', label: 'Stock', icon: Boxes },
      { id: 'orders_rentals', label: 'Orders', icon: ShieldCheck },
    ];
  })();

  const activeSection =
    portal === 'buyer'
      ? buyerSection === 'order_confirmation'
        ? 'orders'
        : buyerSection
      : portal === 'seller'
        ? sellerView
        : portal === 'admin'
          ? adminTab
          : 'queue';

  const handleSelectSection = (id: string) => {
    if (portal === 'buyer') {
      if (!user && id === 'account') {
        openGuestAuth('buyer');
        return;
      }
      setBuyerSection(id as BuyerSection);
    } else if (portal === 'seller') {
      setSellerView(id as 'submit' | 'history');
    } else if (portal === 'admin') {
      setAdminTab(id as AdminTab);
    }
    scrollWorkspaceToTop();
  };

  const headerMeta = WORKSPACE_HEADERS[portal];

  return (
    <div className="min-h-screen md:h-screen flex bg-[#F7F5EC] text-[#293129] overflow-x-clip md:overflow-hidden">
      {/* Left Collapsible Navigation Rail (Desktop & Tablet — stays static while content scrolls) */}
      <DesktopSidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        portal={portal}
        allowedPortals={allowedPortals}
        onSelectPortal={(next) => {
          handleSelectPortal(next);
          scrollWorkspaceToTop();
        }}
        navItems={navItems}
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        profile={profile}
        userEmail={user?.email}
        onSignOut={signOut}
        onRequireAuth={() => openGuestAuth('buyer')}
      />

      {/* Right Workspace Column (scrolls independently on desktop) */}
      <div
        id="workspace-scroll-container"
        className="flex-1 min-w-0 flex flex-col md:h-screen md:overflow-y-auto overflow-x-clip"
      >
        <UtilityHeader
          title={headerMeta.title}
          subtitle={headerMeta.subtitle}
          profile={profile}
          portal={portal}
          allowedPortals={allowedPortals}
          onSelectPortal={(next) => {
            handleSelectPortal(next);
            scrollWorkspaceToTop();
          }}
          unreadCount={unreadCount}
          onOpenNotifications={
            user && allowedPortals.includes('buyer')
              ? () => {
                  setPortal('buyer');
                  setBuyerSection('account');
                  setMobileMenuOpen(false);
                  scrollWorkspaceToTop();
                }
              : undefined
          }
          cartCount={portal === 'buyer' ? buyerCartCount : undefined}
          onOpenCart={portal === 'buyer' ? () => setCartOpen(true) : undefined}
          mobileDrawerOpen={mobileMenuOpen}
          onToggleMobileDrawer={() => setMobileMenuOpen((v) => !v)}
          onSignOut={signOut}
          onRequireAuth={() => openGuestAuth('buyer')}
        />

        {/* Workspace Main Content */}
        <main className="flex-1 shrink-0 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 md:py-7 pb-24 md:pb-8">
          {isSuspended ? (
            <SurfaceCard padding="lg" className="max-w-lg mx-auto text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-red-50 border border-red-200 text-red-700 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h2 className="font-heading text-lg font-semibold text-[#293129]">Account Suspended</h2>
              <p className="text-xs sm:text-sm text-[#737B70]">
                Your RentMyCampus account is currently suspended. Contact an MSAJCE campus administrator for
                reactivation.
              </p>
              <Button type="button" onClick={signOut}>
                Sign Out
              </Button>
            </SurfaceCard>
          ) : (
            <>
              {portal === 'buyer' && allowedPortals.includes('buyer') && (
                <BuyerPortal
                  onRequireAuth={() => openGuestAuth('buyer')}
                  cartOpen={cartOpen}
                  setCartOpen={setCartOpen}
                  section={buyerSection}
                  onSectionChange={(next) => {
                    setBuyerSection(next);
                    scrollWorkspaceToTop();
                  }}
                  onCartCountChange={setBuyerCartCount}
                />
              )}
              {user && portal === 'seller' && allowedPortals.includes('seller') && (
                <SellerPortal onRequireAuth={() => openGuestAuth('seller')} activeView={sellerView} />
              )}
              {user && portal === 'volunteer' && allowedPortals.includes('volunteer') && (
                <VolunteerPortal onRequireAuth={() => openGuestAuth('buyer')} />
              )}
              {user && portal === 'admin' && isAuthorisedAdmin && (
                <AdminPortal
                  onRequireAuth={() => openGuestAuth('admin')}
                  tab={adminTab}
                  onTabChange={setAdminTab}
                />
              )}
            </>
          )}
        </main>

        {/* Clean Warm Footer */}
        <footer className="bg-[#FFFEFA] border-t border-[#E3E3D9] pb-20 md:pb-0">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#737B70]">
            <div className="text-center sm:text-left">
              <span className="font-heading font-semibold text-[#536B57]">RentMyCampus</span>
              <span className="mx-2">·</span>
              <span>Your Campus. One Platform.</span>
              <span className="mx-2 hidden sm:inline">·</span>
              <span className="block sm:inline">Mohamed Sathak A.J. College of Engineering (MSAJCE), Chennai</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span>Free Campus Delivery (₹0)</span>
              {user && unreadCount > 0 && allowedPortals.includes('buyer') && (
                <button
                  type="button"
                  onClick={() => {
                    setPortal('buyer');
                    setBuyerSection('account');
                  }}
                  className="inline-flex items-center gap-1 text-[#536B57] font-medium hover:underline cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {unreadCount} unread
                </button>
              )}
              {!user && (
                <button
                  type="button"
                  onClick={() => openGuestAuth('admin')}
                  className="text-[11px] text-[#96998E] hover:text-[#536B57] transition-colors cursor-pointer"
                >
                  Administrative Access
                </button>
              )}
            </div>
          </div>
        </footer>
      </div>

      {/* Floating Bottom Navigation Dock (Mobile Only) */}
      <MobileFloatingNav
        items={navItems}
        activeId={activeSection}
        onSelect={handleSelectSection}
        ariaLabel={`${portal} mobile navigation`}
      />
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <AuthProvider>
          <RentMyCampusShell />
        </AuthProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
