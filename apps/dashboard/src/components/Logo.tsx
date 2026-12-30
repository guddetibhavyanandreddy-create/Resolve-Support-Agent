export function Logo({ variant = "sidebar" }: { variant?: "sidebar" | "login" }) {
  return (
    <div className={`brand brand-${variant}`}>
      <span className="brand-mark">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path d="M26.40 11.42 A11 11 0 0 1 11.88 25.20 L5.4 27.6 L5.80 19.12 A11 11 0 0 1 19.58 4.60" fill="none" stroke="#5FD3A4" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="11.2" y="11.5" width="3" height="7" rx="1.5" fill="#FFFFFF" />
          <rect x="17.8" y="11.5" width="3" height="7" rx="1.5" fill="#FFFFFF" />
          <circle cx="23.78" cy="7.22" r="3" fill="#FFC46B" />
        </svg>
      </span>
      <span className="brand-name">ResolveAI</span>
    </div>
  );
}
