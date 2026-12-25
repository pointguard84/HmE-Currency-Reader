import { useEffect, useState } from 'react';
import type { ItemIconKind } from '../types/poe2';

interface PoeItemIconProps {
  name: string;
  iconKind: ItemIconKind;
  accentColor: string;
  iconUrl?: string;
  size?: number;
  className?: string;
}

export function PoeItemIcon({
  name,
  iconKind,
  accentColor,
  iconUrl,
  size = 38,
  className = '',
}: PoeItemIconProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [iconUrl]);

  if (iconUrl && !imgFailed) {
    return (
      <img
        src={iconUrl}
        alt={name}
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`object-contain select-none pointer-events-none shrink-0 ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`select-none pointer-events-none shrink-0 ${className}`}
    >
      <defs>
        <radialGradient id={`g-${iconKind}-${accentColor.replace('#', '')}`} cx="38%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#FFF7E6" stopOpacity="0.92" />
          <stop offset="45%" stopColor={accentColor} stopOpacity="0.95" />
          <stop offset="100%" stopColor="#1B1917" stopOpacity="0.98" />
        </radialGradient>
      </defs>

      {iconKind === 'orb-divine' && (
        <g>
          <circle cx="24" cy="24" r="16" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke="#F5DFA8" strokeWidth="1.5" />
          <path d="M16 20c2.5-4.5 13.5-4.5 16 0" stroke="#2D2212" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="19" cy="22" r="1.6" fill="#2D2212" />
          <circle cx="29" cy="22" r="1.6" fill="#2D2212" />
          <path d="M19 29c2.5 2.5 7.5 2.5 10 0" stroke="#2D2212" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M24 8v4M24 36v4M8 24h4M36 24h4" stroke="#E5C07B" strokeWidth="1.4" strokeLinecap="round" />
        </g>
      )}

      {iconKind === 'orb-chaos' && (
        <g>
          <circle cx="24" cy="24" r="15.5" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke="#C89B3C" strokeWidth="1.5" />
          <path d="M17 18l4 4-4 4M31 18l-4 4 4 4" stroke="#1E1710" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="24" cy="17" r="2" fill="#1E1710" />
          <path d="M19 30h10" stroke="#1E1710" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}

      {iconKind === 'orb-mirror' && (
        <g>
          <ellipse cx="24" cy="24" rx="13" ry="17" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke="#F7E9C4" strokeWidth="1.8" />
          <ellipse cx="24" cy="24" rx="8" ry="12" fill="#161C24" stroke="#E8D29B" strokeWidth="1.2" />
          <path d="M20 17l8 14M22 15l5 9" stroke="#F5E8C7" strokeWidth="1.2" strokeOpacity="0.7" />
        </g>
      )}

      {(iconKind === 'orb-gold' || iconKind === 'orb-crimson' || iconKind === 'orb-azure' || iconKind === 'orb-silver') && (
        <g>
          <circle cx="24" cy="24" r="15" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke={accentColor} strokeWidth="1.5" />
          <circle cx="24" cy="24" r="9" fill="none" stroke="#191614" strokeWidth="1.4" strokeOpacity="0.6" />
          <path d="M24 14l3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7z" fill="#1D1A17" fillOpacity="0.48" />
        </g>
      )}

      {iconKind === 'abyss-bone' && (
        <g>
          <path d="M14 14c-3-2-6 1-4 4 1 1.5 2.5 2 3.5 2.5l14 14c.5 1 1 2.5 2.5 3.5 3 2 6-1 4-4-1-1.5-2.5-2-3.5-2.5l-14-14c-.5-1-1-2.5-2.5-3.5z" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke="#6FE3A3" strokeWidth="1.4" />
          <circle cx="24" cy="24" r="4.5" fill="#10291D" stroke="#57C98A" strokeWidth="1.4" />
        </g>
      )}

      {iconKind === 'abyss-eye' && (
        <g>
          <path d="M8 24c4-9 11-13 16-13s12 4 16 13c-4 9-11 13-16 13S12 33 8 24z" fill="#122B1E" stroke="#57C98A" strokeWidth="1.6" />
          <circle cx="24" cy="24" r="7" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} />
          <ellipse cx="24" cy="24" rx="2.2" ry="5.5" fill="#0B1610" />
        </g>
      )}

      {(iconKind === 'jewel-sapphire' || iconKind === 'jewel-ruby' || iconKind === 'jewel-emerald' || iconKind === 'jewel-diamond') && (
        <g>
          <polygon points="24,7 39,24 24,41 9,24" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke={accentColor} strokeWidth="1.6" />
          <polygon points="24,13 33,24 24,35 15,24" fill="none" stroke="#FFF8EB" strokeOpacity="0.55" strokeWidth="1.2" />
          <path d="M24 7v34M9 24h30" stroke="#FFF8EB" strokeOpacity="0.25" strokeWidth="1" />
        </g>
      )}

      {iconKind === 'soulcore' && (
        <g>
          <polygon points="24,8 37,16 37,32 24,40 11,32 11,16" fill="#1C1A16" stroke={accentColor} strokeWidth="1.8" />
          <circle cx="24" cy="24" r="7.5" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} />
          <circle cx="24" cy="24" r="3" fill="#181512" />
        </g>
      )}

      {iconKind === 'rune' && (
        <g>
          <rect x="12" y="8" width="24" height="32" rx="4" fill="#1B2028" stroke={accentColor} strokeWidth="1.6" />
          <path d="M24 13v22M18 19l6-6 6 6M19 29l5-5 5 5" stroke={accentColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}

      {iconKind === 'delirium-vial' && (
        <g>
          <rect x="20" y="8" width="8" height="5" rx="1.5" fill="#706A62" />
          <path d="M21 13h6l6 12c2.5 5-.5 13-9 13s-11.5-8-9-13l6-12z" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke={accentColor} strokeWidth="1.5" />
          <path d="M16 28c4-2 12 2 16 0" stroke="#FFF5E0" strokeOpacity="0.55" strokeWidth="1.3" />
        </g>
      )}

      {iconKind === 'essence-crystal' && (
        <g>
          <polygon points="24,6 34,18 31,38 17,38 14,18" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke={accentColor} strokeWidth="1.5" />
          <path d="M24 6v32M14 18l10 5 10-5" stroke="#FFFFFF" strokeOpacity="0.4" strokeWidth="1.1" />
        </g>
      )}

      {iconKind === 'breach-stone' && (
        <g>
          <circle cx="24" cy="24" r="15" fill="#211428" stroke={accentColor} strokeWidth="1.6" />
          <path d="M18 33c0-8 2-15 2-15M24 34c0-10 0-19 0-19M30 33c0-8-2-15-2-15M15 27c5 2 13 2 18 0" stroke={accentColor} strokeWidth="2" strokeLinecap="round" />
        </g>
      )}

      {iconKind === 'fragment-crest' && (
        <g>
          <polygon points="24,7 40,17 34,39 14,39 8,17" fill="#1B1916" stroke={accentColor} strokeWidth="1.6" />
          <polygon points="24,13 33,20 29,33 19,33 15,20" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} />
        </g>
      )}

      {iconKind === 'omen-scroll' && (
        <g>
          <rect x="11" y="10" width="26" height="28" rx="3" fill="#1E1A15" stroke={accentColor} strokeWidth="1.6" />
          <path d="M16 17h16M16 23h16M16 29h10" stroke={accentColor} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="31" cy="30" r="3.5" fill="#B53838" />
        </g>
      )}

      {(iconKind === 'gem-skill' || iconKind === 'gem-support') && (
        <g>
          <polygon points="24,7 37,15 37,33 24,41 11,33 11,15" fill={`url(#g-${iconKind}-${accentColor.replace('#', '')})`} stroke={accentColor} strokeWidth="1.6" />
          <polygon points="24,14 31,19 31,29 24,34 17,29 17,19" fill="none" stroke="#FFF9EE" strokeOpacity="0.6" strokeWidth="1.3" />
        </g>
      )}

      {iconKind === 'jeweller-orb' && (
        <g>
          <circle cx="24" cy="24" r="15" fill="#191B20" stroke={accentColor} strokeWidth="1.8" />
          <circle cx="18" cy="19" r="3.2" fill={accentColor} />
          <circle cx="30" cy="19" r="3.2" fill={accentColor} />
          <circle cx="18" cy="29" r="3.2" fill={accentColor} />
          <circle cx="30" cy="29" r="3.2" fill={accentColor} />
          <path d="M21 19h6M21 29h6M18 22v4M30 22v4" stroke="#E5D5B0" strokeWidth="1.4" />
        </g>
      )}
    </svg>
  );
}
