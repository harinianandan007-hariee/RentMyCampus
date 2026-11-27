import React from 'react';
import { motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  LogIn,
  LogOut,
  PackagePlus,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import type { UserProfile, UserRole } from '../../../shared/types/database';

export type PortalView = 'buyer' | 'seller' | 'volunteer' | 'admin';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

const PORTAL_META: Record<
  PortalView,
  { label: string; short: string; icon: React.ComponentType<{ className?: string }> }
> = {
  buyer: { label: 'Buyer Storefront', short: 'Buyer', icon: ShoppingBag },
  seller: { label: 'Seller Intake', short: 'Seller', icon: PackagePlus },
  volunteer: { label: 'Volunteer Delivery', short: 'Volunteer', icon: Truck },
  admin: { label: 'Admin Operations', short: 'Admin', icon: ShieldCheck },
};

export function DesktopSidebar({
  collapsed,
  onToggleCollapse,
  portal,
  allowedPortals,
  onSelectPortal,
  navItems,
  activeSection,
  onSelectSection,
  profile,
  userEmail,
  onSignOut,
  onRequireAuth,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  portal: PortalView;
  allowedPortals: PortalView[];
  onSelectPortal: (p: PortalView) => void;
  navItems: NavItem[];
  activeSection: string;
  onSelectSection: (id: string) => void;
  profile: UserProfile | null;
  userEmail?: string | null;
  onSignOut: () => void;
  onRequireAuth?: () => void;
}) {
  const initials = profile
    ? (profile.fullName || userEmail || 'RM')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((s) => s[0]?.toUpperCase() || '')
        .join('')
    : 'RM';

  return (
    <aside
      aria-label="Primary sidebar navigation"
      className={`hidden md:flex flex-col shrink-0 bg-[#F0EFE6] border-r border-[#E3E3D9] sticky top-0 h-screen md:h-full transition-[width] duration-200 select-none z-30 ${
        collapsed ? 'w-[76px]' : 'w-64'
      }`}
    >
      {/* Top Brand + Collapse Control */}
      <div
        className={`h-16 px-3.5 flex items-center border-b border-[#E3E3D9] ${
          collapsed ? 'justify-center' : 'justify-between gap-2'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectPortal(allowedPortals[0] || 'buyer')}
          title="RentMyCampus Home"
          className="flex items-center gap-2.5 min-w-0 text-left"
        >
          <BrandLogo className="w-9 h-9 shrink-0" />
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-heading text-sm font-bold tracking-tight text-[#536B57] truncate">
                RentMyCampus
              </p>
              <p className="text-[11px] text-[#737B70] truncate">MSAJCE Campus</p>
            </div>
          )}
        </button>

        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="w-8 h-8 rounded-lg border border-[#E3E3D9] bg-[#FFFEFA] text-[#737B70] hover:text-[#536B57] flex items-center justify-center shrink-0 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="px-3 pt-3 flex justify-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="w-10 h-9 rounded-lg border border-[#E3E3D9] bg-[#FFFEFA] text-[#737B70] hover:text-[#536B57] flex items-center justify-center transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Scrollable Nav Stack */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {/* Portal Switcher if user has access to > 1 portal */}
        {profile && allowedPortals.length > 1 && (
          <div className="space-y-1.5">
            {!collapsed && (
              <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-[#96998E]">
                Campus Portals
              </p>
            )}
            <div className="space-y-1">
              {allowedPortals.map((pid) => {
                const meta = PORTAL_META[pid];
                const PIcon = meta.icon;
                const active = portal === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onSelectPortal(pid)}
                    title={collapsed ? meta.label : undefined}
                    className={`w-full min-h-[40px] px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      collapsed ? 'justify-center' : ''
                    } ${
                      active
                        ? 'bg-[#FFFEFA] text-[#536B57] border border-[#A7B9A2] font-semibold rmc-shadow-sm'
                        : 'text-[#737B70] hover:text-[#536B57] hover:bg-[#FFFEFA]/70 border border-transparent'
                    }`}
                  >
                    <PIcon className={`w-4 h-4 shrink-0 ${active ? 'text-[#536B57]' : 'text-[#737B70]'}`} />
                    {!collapsed && <span className="truncate">{meta.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Active Portal Section Navigation */}
        {navItems.length > 0 && (
          <div className="space-y-1.5">
            {!collapsed && (
              <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-[#96998E]">
                {PORTAL_META[portal].short} Workspace
              </p>
            )}
            <nav className="space-y-1" aria-label={`${PORTAL_META[portal].short} sections`}>
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectSection(item.id)}
                    title={collapsed ? item.label : undefined}
                    className={`relative w-full min-h-[42px] px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-xs font-medium transition-colors ${
                      collapsed ? 'justify-center' : 'justify-between'
                    } ${
                      active
                        ? 'text-[#FFFEFA]'
                        : 'text-[#293129]/80 hover:text-[#536B57] hover:bg-[#FFFEFA]/75'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="desktop-nav-active"
                        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                        className="absolute inset-0 bg-[#536B57] rounded-xl"
                      />
                    )}
                    <span className={`relative z-10 flex items-center gap-2.5 min-w-0 ${collapsed ? '' : 'flex-1'}`}>
                      <Icon className="w-4 h-4 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!collapsed && item.badge != null && item.badge > 0 && (
                      <span
                        className={`relative z-10 px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                          active
                            ? 'bg-[#FFFEFA]/20 text-[#FFFEFA]'
                            : 'bg-[#E5EBE0] text-[#536B57] border border-[#A7B9A2]/60'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        )}
      </div>

      {/* Bottom User Card & Sign Out / Guest Sign In */}
      <div className="p-3 border-t border-[#E3E3D9] space-y-2 bg-[#F0EFE6]">
        {profile ? (
          <>
            <div
              className={`flex items-center gap-2.5 p-2 rounded-xl bg-[#FFFEFA] border border-[#E3E3D9] ${
                collapsed ? 'justify-center' : ''
              }`}
              title={collapsed ? `${profile.fullName} (${profile.registerNumber || profile.role})` : undefined}
            >
              <div className="w-8 h-8 rounded-lg bg-[#536B57] text-[#FFFEFA] text-xs font-semibold flex items-center justify-center shrink-0">
                {initials}
              </div>
              {!collapsed && (
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#293129] truncate">{profile.fullName}</p>
                  <p className="text-[11px] font-mono text-[#737B70] truncate">
                    {profile.registerNumber || (profile.role as UserRole).replace('_', ' ')}
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onSignOut}
              title={collapsed ? 'Sign Out' : undefined}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] hover:bg-[#E5EBE0] text-xs font-medium text-[#293129] hover:text-[#536B57] flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 text-[#536B57] shrink-0" />
              {!collapsed && <span>Sign Out</span>}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onRequireAuth}
            title={collapsed ? 'Sign In / Register' : undefined}
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#536B57] hover:bg-[#435947] text-xs font-medium text-[#FFFEFA] flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            {!collapsed && <span>Sign In / Register</span>}
          </button>
        )}
      </div>
    </aside>
  );
}
