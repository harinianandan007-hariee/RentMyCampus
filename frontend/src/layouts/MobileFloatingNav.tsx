import React from 'react';
import { motion } from 'motion/react';
import type { NavItem } from './DesktopSidebar';

export function MobileFloatingNav({
  items,
  activeId,
  onSelect,
  ariaLabel = 'Mobile navigation',
}: {
  items: NavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  ariaLabel?: string;
}) {
  if (items.length === 0) return null;

  return (
    <div className="md:hidden fixed bottom-3 left-3 right-3 z-40 pointer-events-none pb-safe">
      <nav
        aria-label={ariaLabel}
        className="pointer-events-auto mx-auto max-w-md h-16 px-1.5 bg-[#FFFEFA]/95 backdrop-blur-md border border-[#E3E3D9] rounded-2xl rmc-shadow-md flex items-center justify-around gap-1"
      >
        {items.slice(0, 5).map((item) => {
          const Icon = item.icon;
          const active = activeId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex-1 min-h-[48px] px-1 py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                active ? 'text-[#536B57] font-semibold' : 'text-[#737B70] hover:text-[#293129]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="mobile-nav-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2]/70"
                />
              )}
              <span className="relative z-10 flex flex-col items-center gap-0.5">
                <span className="relative">
                  <Icon className={`w-[18px] h-[18px] transition-transform duration-200 ${active ? 'scale-105' : ''}`} />
                  {item.badge != null && item.badge > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#536B57] text-[#FFFEFA] text-[9px] font-mono leading-[14px] text-center">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-[60px] leading-tight">{item.label}</span>
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
