// Inline stroke icons. aria-hidden on each: the buttons around them carry the label.

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
} as const;

export const CloseIcon = ({ size = 16 }: { size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...stroke}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const TargetIcon = () => (
  <svg aria-hidden="true" width={14} height={14} viewBox="0 0 24 24" {...stroke}>
    <circle cx="12" cy="12" r="7" />
    <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
  </svg>
);

export const PinnedIcon = () => (
  <svg aria-hidden="true" width={14} height={14} viewBox="0 0 24 24" {...stroke}>
    <circle cx="12" cy="12" r="7" />
    <circle cx="12" cy="12" r="2" />
  </svg>
);

export const AlertIcon = () => (
  <svg
    aria-hidden="true"
    width={16}
    height={16}
    viewBox="0 0 24 24"
    {...stroke}
    style={{ marginTop: 2 }}
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v6M12 16.5v.5" />
  </svg>
);

/** The "otto" wordmark. Same drawing as MARK_PATH in core/launcher.ts. */
export const Mark = ({ width = 38 }: { width?: number }) => (
  <svg
    width={width}
    height={Math.round((width * 18) / 42)}
    viewBox="0 0 42 18"
    fill="none"
    stroke="currentColor"
    stroke-width={2.4}
    stroke-linecap="round"
    role="img"
    aria-label="Otto"
  >
    <circle cx="7" cy="10" r="5.2" />
    <path d="M16.5 3v9.5a2.5 2.5 0 0 0 2.5 2.5M13.5 7h6" />
    <path d="M25.5 3v9.5a2.5 2.5 0 0 1-2.5 2.5M28.5 7h-6" />
    <circle cx="35" cy="10" r="5.2" />
  </svg>
);
