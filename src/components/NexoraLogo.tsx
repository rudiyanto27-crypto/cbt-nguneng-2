import React from 'react';

interface NexoraLogoProps {
  className?: string;
}

/**
 * Lightweight inline academic SVG emblem for NEXORA CBT (navy blue & white).
 */
export const NexoraLogo: React.FC<NexoraLogoProps> = ({ className = 'h-8 w-8' }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="10" fill="#0F2A56" />
      <rect
        x="2.5"
        y="2.5"
        width="35"
        height="35"
        rx="8"
        stroke="#93C5FD"
        strokeOpacity="0.3"
        strokeWidth="1"
      />
      {/* Academic Cap */}
      <path
        d="M20 9L8 14.5L20 20L32 14.5L20 9Z"
        fill="#FFFFFF"
      />
      {/* Open Digital Book / Exam Sheet */}
      <path
        d="M11.5 18.5V24.5C11.5 26.2 15.2 28.5 20 28.5C24.8 28.5 28.5 26.2 28.5 24.5V18.5L20 22.4L11.5 18.5Z"
        fill="#DBEAFE"
      />
      {/* Graduation Tassel */}
      <path
        d="M30 15.6V23"
        stroke="#93C5FD"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="30" cy="24" r="1.4" fill="#93C5FD" />
      {/* Precision Check Accent */}
      <circle cx="29" cy="29" r="6" fill="#1D4ED8" stroke="#FFFFFF" strokeWidth="1.5" />
      <path
        d="M26.5 29L28.2 30.7L31.6 27.3"
        stroke="#FFFFFF"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
