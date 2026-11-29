import React from 'react';

interface TniAuLogoProps {
  className?: string;
  size?: number;
}

/**
 * Authentic Vector SVG of Swa Bhuwana Paksa (TNI Angkatan Udara)
 * Golden Eagle Garuda, Laurel/Rice Wreath, Shield and Circle
 */
export const TniAuLogo: React.FC<TniAuLogoProps> = ({ className = 'w-7 h-7', size = 28 }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`inline-block flex-shrink-0 drop-shadow-xs ${className}`}
      aria-label="Lambang Swa Bhuwana Paksa TNI AU"
    >
      <defs>
        <radialGradient id="tniGoldBg" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#0B131B" />
        </radialGradient>
        <linearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="50%" stopColor="#EAB308" />
          <stop offset="100%" stopColor="#CA8A04" />
        </linearGradient>
        <linearGradient id="goldRing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="50%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>
      </defs>

      {/* Outer circular background */}
      <circle cx="50" cy="50" r="48" fill="url(#tniGoldBg)" stroke="url(#goldRing)" strokeWidth="3" />
      <circle cx="50" cy="50" r="44" stroke="url(#goldGrad)" strokeWidth="1" strokeDasharray="2 1.5" opacity="0.6" />

      {/* Garuda Left Wing */}
      <path
        d="M50 48 C42 42 32 30 20 18 C23 26 26 36 29 44 C24 38 20 45 22 51 C27 49 32 50 36 54 C31 52 26 57 28 62 C33 59 38 61 42 66 C40 68 44 70 48 70 Z"
        fill="url(#goldGrad)"
      />

      {/* Garuda Right Wing */}
      <path
        d="M50 48 C58 42 68 30 80 18 C77 26 74 36 71 44 C76 38 80 45 78 51 C73 49 68 50 64 54 C69 52 74 57 72 62 C67 59 62 61 58 66 C60 68 56 70 52 70 Z"
        fill="url(#goldGrad)"
      />

      {/* Garuda Body & Head */}
      <path
        d="M50 34 C47 34 45 37 47 40 C44 41 45 44 48 45 C47 49 48 53 49 57 C48 57 52 57 51 57 C52 53 53 49 52 45 C55 44 56 41 53 40 C55 37 53 34 50 34 Z"
        fill="url(#goldGrad)"
      />
      {/* Crown / Head Feathers */}
      <path d="M49 33 L50 28 L51 33 Z" fill="url(#goldGrad)" />
      {/* Beak pointing right */}
      <path d="M52 38 L57 40 L52 41 Z" fill="#FDE047" />

      {/* Wreath / Laurel Leaves Left */}
      <path
        d="M24 72 C22 64 25 54 30 46 C28 52 28 60 31 66 C28 69 26 73 24 78 C29 74 34 71 39 70 C35 74 33 79 32 84 C38 80 43 78 47 77 C43 81 41 85 41 88 C46 84 50 82 50 82"
        stroke="url(#goldGrad)"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />

      {/* Wreath / Laurel Leaves Right */}
      <path
        d="M76 72 C78 64 75 54 70 46 C72 52 72 60 69 66 C72 69 74 73 76 78 C71 74 66 71 61 70 C65 74 67 79 68 84 C62 80 57 78 53 77 C57 81 59 85 59 88 C54 84 50 82 50 82"
        stroke="url(#goldGrad)"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />

      {/* Shield (Perisai) */}
      <path
        d="M45 61 L55 61 L55 68 C55 72 50 76 50 76 C50 76 45 72 45 68 Z"
        fill="url(#goldGrad)"
        stroke="#78350F"
        strokeWidth="0.8"
      />

      {/* Banner Swa Bhuwana Paksa */}
      <path
        d="M34 60 Q50 63 66 60 L65 57 Q50 60 35 57 Z"
        fill="#FDE68A"
        stroke="#B45309"
        strokeWidth="0.5"
      />

      {/* Stars / Bottom Knot */}
      <circle cx="50" cy="84" r="2.5" fill="url(#goldGrad)" />
      <circle cx="43" cy="85" r="1.5" fill="url(#goldGrad)" />
      <circle cx="57" cy="85" r="1.5" fill="url(#goldGrad)" />
    </svg>
  );
};
