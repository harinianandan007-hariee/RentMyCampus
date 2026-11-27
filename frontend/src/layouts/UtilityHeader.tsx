import React from 'react';
import { Bell, LogIn, LogOut, Menu, ShoppingBag, X } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import type { UserProfile } from '../../../shared/types/database';
import type { PortalView } from './DesktopSidebar';

export function UtilityHeader({
  title,
  subtitle,
  profile,
  portal,
  allowedPortals,
  onSelectPortal,
  unreadCount,
  onOpenNotifications,
  cartCount,
  onOpenCart,
  mobileDrawerOpen,
  onToggleMobileDrawer,
  onSignOut,
  onRequireAuth,
}: {
  title: string;
  subtitle: string;
  profile: UserProfile | null;
  portal: PortalView;
  allowedPortals: PortalView[];
  onSelectPortal: (p: PortalView) => void;
  unreadCount: number;
  onOpenNotifications?: () => void;
  cartCount?: number;
  onOpenCart?: () => void;
  mobileDrawerOpen: boolean;
  onToggleMobileDrawer: () => void;
  onSignOut: () => void;
  onRequireAuth?: () => void;
}) {
  return (
    <header className="sticky top-0 z-30 bg-[#FFFEFA]/92 backdrop-blur-md border-b border-[#E3E3D9]">
      <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
        {/* Left: Mobile Logo + Title / Desktop Workspace Heading */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="md:hidden shrink-0">
            <BrandLogo className="w-8 h-8" />
          </div>
          <div className="min-w-0">
            <h1 className="font-heading text-sm sm:text-base font-semibold text-[#293129] truncate">{title}</h1>
            <p className="text-[11px] text-[#737B70] truncate hidden sm:block">{subtitle}</p>
          </div>
        </div>

        {/* Right Utility Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {profile && onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label="Open notifications"
              className="relative min-w-[40px] min-h-[40px] px-2.5 rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] hover:bg-[#F0EFE6] text-[#293129] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4 text-[#536B57]" />
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#536B57] text-[#FFFEFA] text-[10px] font-mono tabular-nums leading-none">
                  {unreadCount}
                </span>
              )}
            </button>
          )}

          {portal === 'buyer' && onOpenCart && (
            <button
              type="button"
              onClick={profile ? onOpenCart : onRequireAuth}
              className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Cart</span>
              <span className="px-1.5 py-0.5 rounded-md bg-[#FFFEFA]/20 font-mono text-[11px] tabular-nums leading-none">
                {cartCount ?? 0}
              </span>
            </button>
          )}

          {!profile && onRequireAuth && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] hover:bg-[#E5EBE0] text-[#536B57] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMobileDrawer}
            aria-label="Toggle campus menu"
            className="md:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] text-[#536B57] hover:bg-[#F0EFE6]"
          >
            {mobileDrawerOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Compact Slide Drawer for Portal Switching & Account Info */}
      {mobileDrawerOpen && (
        <div className="md:hidden border-t border-[#E3E3D9] bg-[#FFFEFA] px-4 py-3.5 space-y-3">
          {profile ? (
            <>
              <div className="p-3 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] text-xs space-y-0.5">
                <p className="font-semibold text-[#293129] truncate">{profile.fullName}</p>
                <p className="text-[#737B70] truncate">
                  {profile.registerNumber || profile.email} · <span className="font-mono uppercase">{profile.role}</span>
                </p>
              </div>
              {allowedPortals.length > 1 && (
                <div className="grid grid-cols-2 gap-1.5">
                  {allowedPortals.map((pid) => (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => onSelectPortal(pid)}
                      className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-medium capitalize border transition-colors ${
                        portal === pid
                          ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                          : 'bg-[#FFFEFA] border-[#E3E3D9] text-[#737B70]'
                      }`}
                    >
                      {pid} Portal
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={onSignOut}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] hover:bg-[#F0EFE6] text-xs font-medium text-[#293129] flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4 text-[#536B57]" />
                Sign Out
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onRequireAuth}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#536B57] hover:bg-[#435947] text-xs font-medium text-[#FFFEFA] flex items-center justify-center gap-2"
            >
              <LogIn className="w-4 h-4" />
              Sign In / Register
            </button>
          )}
        </div>
      )}
    </header>
  );
}
