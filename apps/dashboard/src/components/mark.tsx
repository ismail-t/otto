/** The "otto" wordmark. Same drawing as the widget's (apps/widget/src/ui/icons.tsx). */
export function Mark({ width = 38, className }: { width?: number; className?: string }) {
  return (
    <svg
      width={width}
      height={Math.round((width * 18) / 42)}
      viewBox="0 0 42 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      role="img"
      aria-label="Otto"
      className={className}
    >
      <circle cx="7" cy="10" r="5.2" />
      <path d="M16.5 3v9.5a2.5 2.5 0 0 0 2.5 2.5M13.5 7h6" />
      <path d="M25.5 3v9.5a2.5 2.5 0 0 1-2.5 2.5M28.5 7h-6" />
      <circle cx="35" cy="10" r="5.2" />
    </svg>
  );
}
