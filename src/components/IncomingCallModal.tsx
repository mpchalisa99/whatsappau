import React from 'react';

interface IncomingCallModalProps {
  callerNrp: string;
  callerName: string;
  callerRank?: string;
  callerAvatar?: string;
  isVideo: boolean;
  onAccept: () => void;
  onReject?: () => void;
}

/**
 * Tactical Gold Lightning "OPEN" emblem button matching the WhatsappAU lockscreen layout:
 * outer gold ring, inner omega/horseshoe ring, central double-zigzag gold lightning bolt,
 * and curved gold "OPEN" lettering underneath.
 */
const OpenLightningIcon: React.FC = () => (
  <svg
    viewBox="0 0 160 176"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="w-28 h-32 sm:w-32 sm:h-36 overflow-visible"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="wauGoldBolt" x1="25" y1="12" x2="135" y2="145" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFE14D" />
        <stop offset="50%" stopColor="#FACC15" />
        <stop offset="100%" stopColor="#D99B00" />
      </linearGradient>
      <linearGradient id="wauGoldText" x1="36" y1="138" x2="124" y2="168" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FDE047" />
        <stop offset="50%" stopColor="#EAB308" />
        <stop offset="100%" stopColor="#CA8A04" />
      </linearGradient>
      {/* Gentle downward arc hugging the bottom rim of the outer gold circle */}
      <path id="wauOpenTextArc" d="M 18 122 A 68 68 0 0 0 142 122" />
    </defs>

    {/* Subtle inner dark fill behind the gold badge */}
    <circle cx="80" cy="74" r="56" fill="#000000" />

    {/* Outer crisp gold circle */}
    <circle
      cx="80"
      cy="74"
      r="56"
      stroke="url(#wauGoldBolt)"
      strokeWidth="6.5"
    />

    {/* Inner thick gold omega / horseshoe arc */}
    <path
      d="M 48 106 A 42 42 0 1 1 112 106"
      stroke="url(#wauGoldBolt)"
      strokeWidth="8"
      strokeLinecap="butt"
      fill="none"
    />
    {/* Lower omega feet extending cleanly inward toward the lightning base */}
    <path
      d="M 35 103 L 61 103 L 58 112 L 38 112 Z"
      fill="url(#wauGoldBolt)"
    />
    <path
      d="M 125 103 L 99 103 L 102 112 L 122 112 Z"
      fill="url(#wauGoldBolt)"
    />

    {/* Bold vertical double-zigzag gold lightning bolt */}
    <path
      d="M 80 22 L 95 72 L 83 69 L 97 104 L 84 99 L 80 128 L 65 76 L 77 79 L 65 48 L 76 51 Z"
      fill="url(#wauGoldBolt)"
      stroke="#000000"
      strokeWidth="2.4"
      strokeLinejoin="miter"
    />

    {/* Curved gold OPEN label underneath */}
    <text
      fill="url(#wauGoldText)"
      fontSize="29"
      fontWeight="900"
      letterSpacing="4"
      fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    >
      <textPath
        href="#wauOpenTextArc"
        startOffset="50%"
        textAnchor="middle"
      >
        OPEN
      </textPath>
    </text>
  </svg>
);

export const IncomingCallModal: React.FC<IncomingCallModalProps> = ({
  callerNrp,
  callerName,
  isVideo,
  onAccept,
}) => {
  return (
    <div
      data-waau-incoming-call="true"
      className="fixed inset-0 z-[100] bg-black flex flex-col items-center justify-between text-white px-5 pt-[max(env(safe-area-inset-top),28px)] pb-[max(env(safe-area-inset-bottom),28px)] select-none animate-fadeIn overflow-hidden"
    >
      {/* Top tactical header & caller identity */}
      <div className="flex flex-col items-center text-center pt-3 w-full max-w-md z-10">
        <p className="text-[13px] sm:text-sm font-bold tracking-[0.06em] uppercase text-[#5EEAD4]">
          WHATSAPPAU TACTICAL ENCRYPTED CALL
        </p>

        <p className="text-lg sm:text-xl font-normal text-[#94A3B8] mt-5">
          {isVideo ? 'Panggilan Video Masuk...' : 'Panggilan Suara Masuk...'}
        </p>

        <h2 className="text-[34px] sm:text-4xl font-semibold text-white tracking-tight leading-tight mt-2.5 px-2 break-words max-w-full">
          {callerName}
        </h2>

        {callerNrp && (
          <p className="text-base sm:text-lg font-normal text-[#CBD5E1] tracking-wide mt-2">
            NRP: {callerNrp}
          </p>
        )}
      </div>

      {/* Center gold Swa Bhuwana Paksa circular emblem */}
      <div className="flex-1 w-full flex items-center justify-center relative my-3 z-10">
        <div className="relative flex items-center justify-center w-[min(86vw,340px)] max-h-[45dvh] aspect-square">
          <div className="absolute inset-4 rounded-full bg-amber-400/10 blur-2xl animate-pulse pointer-events-none" />
          <img
            src="/logo-tniau.png"
            alt="Lambang Swa Bhuwana Paksa TNI AU"
            draggable={false}
            className="w-full h-full object-contain rounded-full mix-blend-lighten relative z-10 animate-wau-emblem"
          />
        </div>
      </div>

      {/* Bottom single OPEN button (gold lightning icon) — Tolak & Terima removed */}
      <div className="flex flex-col items-center justify-center pb-5 sm:pb-8 z-10">
        <button
          type="button"
          data-waau-open-call-btn="true"
          onClick={onAccept}
          aria-label="OPEN"
          title="OPEN"
          className="group relative flex items-center justify-center bg-transparent border-0 p-2 rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80 transition-transform duration-150 active:scale-90 animate-wau-open"
        >
          <OpenLightningIcon />
        </button>
      </div>
    </div>
  );
};
