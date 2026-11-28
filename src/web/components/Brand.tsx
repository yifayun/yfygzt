export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="yfy-tile" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1B212A" />
          <stop offset="1" stopColor="#0C1014" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#yfy-tile)" stroke="#2F3945" />
      <rect x="7.5" y="9" width="13" height="3.2" rx="1.6" fill="#34D3B4" />
      <rect x="7.5" y="14.4" width="17" height="3.2" rx="1.6" fill="#34D3B4" opacity="0.62" />
      <rect x="7.5" y="19.8" width="9.5" height="3.2" rx="1.6" fill="#34D3B4" opacity="0.32" />
      <circle cx="24" cy="9.1" r="2" fill="#F5A524" />
    </svg>
  );
}
