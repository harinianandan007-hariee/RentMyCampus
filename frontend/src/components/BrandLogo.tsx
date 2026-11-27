import React from 'react';

export function BrandLogo({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="10" fill="#174D3A" />
      <path
        d="M20 8L11 30H15.2L20 17.5L24.8 30H29L20 8Z"
        fill="#F8F8F3"
      />
      <circle cx="20" cy="12" r="2.2" fill="#B8DCC8" />
      <path
        d="M12.5 23.5C15.8 25.5 24.2 25.5 27.5 23.5"
        stroke="#B8DCC8"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
