import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';

export function SurfaceCard({
  children,
  className = '',
  padding = 'md',
}: {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}) {
  const padClass =
    padding === 'none'
      ? ''
      : padding === 'sm'
        ? 'p-3.5 sm:p-4'
        : padding === 'lg'
          ? 'p-6 sm:p-8'
          : 'p-4 sm:p-6';

  return (
    <div
      className={`bg-[#FFFEFA] border border-[#E3E3D9] rounded-2xl rmc-shadow-sm ${padClass} ${className}`}
    >
      {children}
    </div>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className = '',
  children,
  ...props
}: ButtonProps) {
  const variantClasses: Record<ButtonVariant, string> = {
    primary: 'bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] border border-transparent',
    secondary: 'bg-[#E5EBE0] hover:bg-[#A7B9A2]/45 text-[#536B57] border border-[#A7B9A2]/60',
    outline: 'bg-[#FFFEFA] hover:bg-[#F0EFE6] text-[#293129] border border-[#E3E3D9]',
    ghost: 'bg-transparent hover:bg-[#E5EBE0]/70 text-[#737B70] hover:text-[#536B57] border border-transparent',
    danger: 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200',
  };

  const sizeClasses: Record<ButtonSize, string> = {
    sm: 'min-h-[38px] px-3 py-1.5 text-xs rounded-xl',
    md: 'min-h-[44px] px-4 py-2 text-xs sm:text-sm rounded-xl',
    lg: 'min-h-[48px] px-5 py-2.5 text-sm rounded-xl',
  };

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 font-medium transition-colors disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer ${variantClasses[variant]} ${sizeClasses[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
    >
      {children}
    </button>
  );
}

export function Input({
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] placeholder:text-[#96998E] focus:outline-none focus:border-[#536B57] transition-colors ${className}`}
    />
  );
}

export function Select({
  className = '',
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] focus:outline-none focus:border-[#536B57] transition-colors ${className}`}
    >
      {children}
    </select>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 text-[#737B70] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-h-[44px] pl-10 pr-9 py-2 text-sm bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] placeholder:text-[#96998E] focus:outline-none focus:border-[#536B57] transition-colors"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-[#737B70] hover:bg-[#F0EFE6] hover:text-[#293129]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'forest';

export function StatusBadge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  tone?: StatusTone;
  className?: string;
}) {
  const tones: Record<StatusTone, string> = {
    neutral: 'bg-[#F0EFE6] text-[#737B70] border-[#E3E3D9]',
    forest: 'bg-[#E5EBE0] text-[#536B57] border-[#A7B9A2]/70',
    success: 'bg-[#E5EBE0] text-[#435947] border-[#A7B9A2]',
    warning: 'bg-amber-50 text-amber-800 border-amber-200',
    danger: 'bg-red-50 text-red-700 border-red-200',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className = 'h-6 w-full' }: { className?: string }) {
  return <div className={`bg-[#E3E3D9]/70 rounded-xl animate-pulse ${className}`} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <SurfaceCard padding="lg" className="text-center">
      <div className="w-12 h-12 rounded-2xl bg-[#E5EBE0] border border-[#A7B9A2]/60 text-[#536B57] flex items-center justify-center mx-auto mb-3.5">
        {icon}
      </div>
      <h3 className="font-heading text-base font-semibold text-[#293129]">{title}</h3>
      <p className="text-xs sm:text-sm text-[#737B70] mt-1.5 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </SurfaceCard>
  );
}

export function ProductImage({
  src,
  alt,
  className = '',
  aspect = '4/3',
}: {
  src: string;
  alt: string;
  className?: string;
  aspect?: '4/3' | 'square' | 'wide';
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [src]);

  const ratioClass =
    aspect === 'square'
      ? 'aspect-square'
      : aspect === 'wide'
        ? 'aspect-[16/9]'
        : 'aspect-[4/3]';

  return (
    <div className={`${ratioClass} bg-[#F0EFE6] relative overflow-hidden ${className}`}>
      {!loaded && !failed && (
        <div className="absolute inset-0 bg-[#E3E3D9]/60 animate-pulse" />
      )}
      {failed ? (
        <div className="w-full h-full flex flex-col items-center justify-center text-xs text-[#737B70] p-4 text-center bg-[#F0EFE6]">
          <span className="font-heading font-semibold text-[#536B57]">RentMyCampus</span>
          <span className="text-[11px] mt-0.5 line-clamp-2">{alt}</span>
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`w-full h-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  );
}

export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#293129]/50 backdrop-blur-[2px] p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className={`w-full ${maxWidth} bg-[#FFFEFA] border border-[#E3E3D9] rounded-2xl rmc-shadow-md overflow-hidden my-auto`}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#E3E3D9] bg-[#F0EFE6]/60">
          <div className="min-w-0">
            {subtitle && (
              <p className="text-[11px] font-mono text-[#737B70] uppercase tracking-wider truncate">
                {subtitle}
              </p>
            )}
            <h3 className="font-heading text-base sm:text-lg font-semibold text-[#536B57] leading-snug">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#737B70] hover:bg-[#FFFEFA] hover:text-[#293129] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 sm:p-6">{children}</div>
      </div>
    </div>
  );
}

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
  className?: string;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  pageSize = 25,
  emptyText = 'No records found.',
  mobileRender,
}: {
  rows: T[];
  columns: DataTableColumn<T>[];
  rowKey: (row: T) => string;
  pageSize?: number;
  emptyText?: string;
  mobileRender?: (row: T) => React.ReactNode;
}) {
  const [page, setPage] = useState(0);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));

  useEffect(() => {
    setPage((p) => (p >= totalPages ? 0 : p));
  }, [rows.length, totalPages]);

  const pageRows = useMemo(
    () => rows.slice(page * pageSize, (page + 1) * pageSize),
    [rows, page, pageSize]
  );

  if (rows.length === 0) {
    return (
      <div className="py-8 text-center text-xs sm:text-sm text-[#737B70] border border-dashed border-[#E3E3D9] rounded-xl">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {mobileRender && (
        <div className="md:hidden space-y-2.5">
          {pageRows.map((row) => (
            <React.Fragment key={rowKey(row)}>{mobileRender(row)}</React.Fragment>
          ))}
        </div>
      )}

      <div className={`${mobileRender ? 'hidden md:block' : ''} overflow-x-auto border border-[#E3E3D9] rounded-xl bg-[#FFFEFA]`}>
        <table className="w-full text-left text-xs border-collapse tabular-nums">
          <thead>
            <tr className="border-b border-[#E3E3D9] bg-[#F0EFE6]/70 text-[#737B70]">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`py-3 px-3.5 font-medium whitespace-nowrap ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  } ${col.className || ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E3E3D9]">
            {pageRows.map((row) => (
              <tr key={rowKey(row)} className="hover:bg-[#F7F5EC]/70 transition-colors">
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`py-3 px-3.5 ${col.align === 'right' ? 'text-right' : 'text-left'} ${col.className || ''}`}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs text-[#737B70] pt-1">
          <span className="font-mono tabular-nums">
            Showing {page * pageSize + 1}–{Math.min((page + 1) * pageSize, rows.length)} of {rows.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              aria-label="Previous page"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-[#E3E3D9] bg-[#FFFEFA] hover:bg-[#F0EFE6] disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono px-2 tabular-nums">
              {page + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              aria-label="Next page"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-[#E3E3D9] bg-[#FFFEFA] hover:bg-[#F0EFE6] disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
