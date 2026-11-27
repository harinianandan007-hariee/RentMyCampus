import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, ShoppingBag, Store } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';

export function OnboardingRoleSelect({
  onSelectBuyer,
  onSelectSeller,
  onSelectAdmin,
  onBrowseGuest,
}: {
  onSelectBuyer: () => void;
  onSelectSeller: () => void;
  onSelectAdmin: () => void;
  onBrowseGuest?: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div className="min-h-screen bg-[#F7F5EC] text-[#293129] flex flex-col justify-between px-4 sm:px-6 py-8 sm:py-12">
      <div className="flex-1 flex flex-col items-center justify-center max-w-2xl w-full mx-auto">
        <motion.div
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.15 : 0.38, ease: [0.22, 1, 0.36, 1] }}
          className="w-full space-y-8"
        >
          {/* Minimal Editorial Header */}
          <div className="text-center space-y-3">
            <div className="inline-flex items-center justify-center">
              <BrandLogo className="w-12 h-12" />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium tracking-wide text-[#536B57]">
                MSAJCE Campus Platform
              </p>
              <h1 className="font-heading text-2xl sm:text-3xl font-bold tracking-tight text-[#293129]">
                Welcome to RentMyCampus
              </h1>
              <p className="text-sm sm:text-base text-[#737B70]">
                How would you like to continue?
              </p>
            </div>
          </div>

          {/* Primary Role Cards (Buyer & Seller) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
            <button
              type="button"
              onClick={onSelectBuyer}
              className="group text-left bg-[#FFFEFA] border border-[#E3E3D9] hover:border-[#A7B9A2] rounded-2xl p-6 sm:p-7 rmc-shadow-sm hover:rmc-shadow-md transition-all flex flex-col justify-between gap-5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#536B57]"
            >
              <div className="space-y-4">
                <div className="w-11 h-11 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2]/50 text-[#536B57] flex items-center justify-center">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-heading text-lg font-semibold text-[#293129] group-hover:text-[#536B57] transition-colors">
                    I&apos;m a Buyer
                  </h2>
                  <p className="text-xs sm:text-sm text-[#737B70] leading-relaxed">
                    Explore campus essentials, stationery, printing services and rental products.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#536B57]">
                <span>Continue as Buyer</span>
                <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>

            <button
              type="button"
              onClick={onSelectSeller}
              className="group text-left bg-[#FFFEFA] border border-[#E3E3D9] hover:border-[#A7B9A2] rounded-2xl p-6 sm:p-7 rmc-shadow-sm hover:rmc-shadow-md transition-all flex flex-col justify-between gap-5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#536B57]"
            >
              <div className="space-y-4">
                <div className="w-11 h-11 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2]/50 text-[#536B57] flex items-center justify-center">
                  <Store className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-heading text-lg font-semibold text-[#293129] group-hover:text-[#536B57] transition-colors">
                    I&apos;m a Seller
                  </h2>
                  <p className="text-xs sm:text-sm text-[#737B70] leading-relaxed">
                    Submit products or equipment for RentMyCampus to review and potentially purchase through its supplier process.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#536B57]">
                <span>Continue as Seller</span>
                <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>
          </div>

          {onBrowseGuest && (
            <div className="text-center">
              <button
                type="button"
                onClick={onBrowseGuest}
                className="text-xs font-medium text-[#737B70] hover:text-[#536B57] transition-colors py-1.5 px-3 rounded-lg"
              >
                Explore catalogue first without signing in
              </button>
            </div>
          )}
        </motion.div>
      </div>

      {/* Discreet Administrative Access at Bottom */}
      <footer className="pt-10 text-center">
        <button
          type="button"
          onClick={onSelectAdmin}
          className="text-[11px] font-medium text-[#96998E] hover:text-[#536B57] transition-colors py-2 px-3 rounded-lg cursor-pointer"
        >
          Administrative Access
        </button>
      </footer>
    </div>
  );
}
