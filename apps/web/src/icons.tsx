import type { SVGProps } from 'react';

// Small hand-drawn icon set: 20px box, 1.75 stroke, round caps. Decorative, so hidden from screen readers.
const base = (props: SVGProps<SVGSVGElement>) => ({
  width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, focusable: false, ...props,
});

export const LogoMark = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base({ width: 24, height: 24, viewBox: '0 0 24 24', ...p })} strokeWidth={0}>
    <rect x="2" y="5" width="12" height="14" rx="2.5" fill="var(--accent)" />
    <rect x="10" y="5" width="12" height="14" rx="2.5" fill="var(--note-yellow)" opacity="0.95" />
    <path d="M10 7.5h1.5a2.5 2.5 0 0 1 2.5 2.5v6.5" stroke="var(--accent-ink)" strokeWidth="1.5" fill="none" />
  </svg>
);

export const BoardIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" />
    <rect x="5.5" y="6.5" width="4" height="4" rx="0.75" />
    <path d="M12 7h2.75M12 10h2.75M5.5 13.25h9.25" />
  </svg>
);

export const ShareIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M8.5 11.5 11.5 8.5" />
    <path d="M9.75 5.25 11 4a3.18 3.18 0 0 1 4.5 4.5l-1.25 1.25" />
    <path d="M10.25 14.75 9 16a3.18 3.18 0 0 1-4.5-4.5l1.25-1.25" />
  </svg>
);

export const PlusIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M10 4.5v11M4.5 10h11" />
  </svg>
);

export const CopyIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <rect x="7" y="7" width="9.5" height="9.5" rx="1.75" />
    <path d="M13 7V5.25A1.75 1.75 0 0 0 11.25 3.5h-6A1.75 1.75 0 0 0 3.5 5.25v6A1.75 1.75 0 0 0 5.25 13H7" />
  </svg>
);

export const CheckIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="m4.5 10.5 3.5 3.5 7.5-8" />
  </svg>
);

export const LogOutIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M8 16.25H5.25a1.5 1.5 0 0 1-1.5-1.5v-9.5a1.5 1.5 0 0 1 1.5-1.5H8" />
    <path d="M12.5 13.5 16 10l-3.5-3.5M16 10H8" />
  </svg>
);

export const FolderIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M3 6.25A1.75 1.75 0 0 1 4.75 4.5h3l1.75 2h5.75A1.75 1.75 0 0 1 17 8.25v6A1.75 1.75 0 0 1 15.25 16H4.75A1.75 1.75 0 0 1 3 14.25Z" />
  </svg>
);

export const CursorIcon = ({ color, ...p }: SVGProps<SVGSVGElement> & { color: string }) => (
  <svg {...base({ width: 18, height: 18, ...p })} fill={color} stroke="#fff" strokeWidth={1.25}>
    <path d="M4 2.5 15.5 9.25l-5.25 1.25-2.5 5Z" />
  </svg>
);

export const CommentIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M4.75 3.75h10.5a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9.5L6 16.75v-3H4.75a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5Z" />
  </svg>
);

export const BellIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M5.5 8.25a4.5 4.5 0 0 1 9 0c0 3.75 1.75 5 1.75 5H3.75s1.75-1.25 1.75-5Z" />
    <path d="M8.5 15.75a1.6 1.6 0 0 0 3 0" />
  </svg>
);

export const CloseIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
  </svg>
);

export const AiIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M8.5 3.75 10 8l4.25 1.5L10 11l-1.5 4.25L7 11 2.75 9.5 7 8Z" />
    <path d="M15.25 3.25v3M13.75 4.75h3M15.25 13.75v2.5M14 15h2.5" />
  </svg>
);

export const HistoryIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}>
    <path d="M3.75 10a6.25 6.25 0 1 0 1.9-4.5L3.75 7.25" />
    <path d="M3.75 3.75v3.5h3.5M10 6.75V10l2.25 1.5" />
  </svg>
);
