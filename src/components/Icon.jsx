/* One stroke icon set (24px grid) so every glyph shares weight and caps. */
const PATHS = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7.5" height="9" rx="2.2" />
      <rect x="13.5" y="3" width="7.5" height="5.5" rx="2.2" />
      <rect x="13.5" y="11.5" width="7.5" height="9.5" rx="2.2" />
      <rect x="3" y="15" width="7.5" height="6" rx="2.2" />
    </>
  ),
  userPlus: (
    <>
      <path d="M15 20v-1.5a4 4 0 0 0-4-4H6.5a4 4 0 0 0-4 4V20" />
      <circle cx="8.75" cy="7.5" r="3.75" />
      <path d="M19 8v6M22 11h-6" />
    </>
  ),
  briefcase: (
    <>
      <rect x="2.5" y="7" width="19" height="13.5" rx="2.5" />
      <path d="M8.5 7V5.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2V7M2.5 12.5h19M10.5 12.5v1.5h3v-1.5" />
    </>
  ),
  cart: (
    <>
      <path d="M2.5 4h2.25l2.2 10.1a2 2 0 0 0 1.95 1.58h8.7a2 2 0 0 0 1.95-1.54L21 8H5.65" />
      <circle cx="9.25" cy="19.75" r="1.25" /><circle cx="17.75" cy="19.75" r="1.25" />
    </>
  ),
  users: (
    <>
      <path d="M15.5 20v-1.5a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4V20" />
      <circle cx="8.75" cy="7.5" r="3.75" />
      <path d="M22 20v-1.5a4 4 0 0 0-3-3.85M15.5 3.85a3.9 3.9 0 0 1 0 7.3" />
    </>
  ),
  chart: (
    <>
      <path d="M3.5 3.5v15a2 2 0 0 0 2 2h15" />
      <path d="m7.5 14.5 3.5-4 3 2.5 5.5-6.5" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8.5a6 6 0 1 1 12 0c0 6.5 2.5 8.5 2.5 8.5h-17S6 15 6 8.5" />
      <path d="M10.3 20.5a1.95 1.95 0 0 0 3.4 0" />
    </>
  ),
  headset: <><path d="M4 13v-2a8 8 0 0 1 16 0v5a4 4 0 0 1-4 4h-3" /><rect x="3" y="11" width="4" height="6" rx="1.5" /><rect x="17" y="11" width="4" height="6" rx="1.5" /></>,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  trophy: (
    <>
      <path d="M7.5 4h9v5.5a4.5 4.5 0 0 1-9 0V4Z" />
      <path d="M16.5 5.5h3V7a3 3 0 0 1-3 3M7.5 5.5h-3V7a3 3 0 0 0 3 3M12 14v3.5M8.5 20.5h7l-.8-3h-5.4l-.8 3Z" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5.25" />
      <circle cx="12" cy="12" r="1.5" />
    </>
  ),
  dollar: <path d="M12 2.5v19M16.5 6.5H10a3 3 0 0 0 0 6h4a3 3 0 0 1 0 6H7" />,
  chevDown: <path d="m6 9 6 6 6-6" />,
  chevLeft: <path d="m15 6-6 6 6 6" />,
  chevRight: <path d="m9 6 6 6-6 6" />,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  share: (
    <>
      <path d="M12 14.5V3.5M8 7.5l4-4 4 4" />
      <path d="M5 12.5v5.5a2.5 2.5 0 0 0 2.5 2.5h9a2.5 2.5 0 0 0 2.5-2.5v-5.5" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11M8 10.5l4 4 4-4" />
      <path d="M4.5 16v2a2.5 2.5 0 0 0 2.5 2.5h10a2.5 2.5 0 0 0 2.5-2.5v-2" />
    </>
  ),
  arrowUpRight: <path d="M7 17 17 7M8.5 7H17v8.5" />,
  arrowDownRight: <path d="M7 7l10 10M17 8.5V17H8.5" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  refresh: <path d="M20 5v5h-5M4 19v-5h5M4.6 9a8 8 0 0 1 13.1-3.1L20 10M4 14l2.3 4.1A8 8 0 0 0 19.4 15" />,
  check: <path d="M20 6.5 9.5 17 4 11.5" />,
  checkDouble: <path d="m2 12 4 4 9-9m-4 9 2 2L22 9" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16.4h.01" /></>,
  warning: <><path d="M10.4 4.9 3.1 17.6A1.6 1.6 0 0 0 4.5 20h15a1.6 1.6 0 0 0 1.4-2.4L13.6 4.9a1.85 1.85 0 0 0-3.2 0Z" /><path d="M12 9v4m0 3.5h.01" /></>,
  pencil: <path d="m15 5 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10.5v6m4-6v6" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  logout: <><path d="M10 20H5V4h5M9 12h12m-4-4 4 4-4 4" /></>,
  user: <><circle cx="12" cy="7.5" r="3.5" /><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2" /></>,
  close: <path d="M18 6 6 18M6 6l12 12" />,
  phone: (
    <path d="M8.6 3.5H6a2.5 2.5 0 0 0-2.5 2.7A17.5 17.5 0 0 0 17.8 20.5a2.5 2.5 0 0 0 2.7-2.5v-2.4a1.5 1.5 0 0 0-1.1-1.45l-3-.85a1.5 1.5 0 0 0-1.5.4l-1.1 1.1a12 12 0 0 1-5.4-5.4l1.1-1.1a1.5 1.5 0 0 0 .4-1.5l-.85-3A1.5 1.5 0 0 0 8.6 3.5Z" />
  ),
  mail: (
    <>
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
      <path d="M16 2.5v4M8 2.5v4M3 10h18" />
    </>
  ),
  video: (
    <>
      <rect x="2.5" y="6" width="13.5" height="12" rx="2.5" />
      <path d="m16 10.5 5.5-3.5v10L16 13.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <circle cx="19" cy="12" r="1.2" fill="currentColor" />
    </>
  ),
  file: <path d="M6 3.5h8l4 4v13H6zM14 3.5v4h4M9 12h6m-6 4h6" />,
  paperclip: <path d="m9 13.5 6.3-6.3a2.3 2.3 0 0 1 3.3 3.3l-8 8a4 4 0 0 1-5.7-5.7l8.3-8.3a5.3 5.3 0 0 1 7.5 7.5l-8 8" />,
  print: <path d="M7 8V3.5h10V8M7 17H3.5V8.5h17V17H17m-10-3h10v6.5H7zM7 11.25h.01" />,
  folder: <path d="M3 6h7l2 2h9v11H3z" />,
  sort: <path d="m7 15 5 5 5-5M7 9l5-5 5 5" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6" />
      <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" />
    </>
  ),
  megaphone: (
    <>
      <path d="M3.5 10v4a1.5 1.5 0 0 0 1.5 1.5h2L17 20V4L7 8.5H5A1.5 1.5 0 0 0 3.5 10Z" />
      <path d="M7.5 15.5 9 20.5M20.5 10v4" />
    </>
  ),
  flame: (
    <path d="M12 21.5c-4 0-7-2.8-7-6.6 0-3.5 2.6-5.6 3.8-8.4.3 2 1.4 3.3 2.6 3.8C11.6 7 12.6 4.5 15 2.5c0 3.7 4 6 4 11 0 4.4-3 8-7 8Z" />
  ),
  sparkle: <path d="M12 3.5 13.9 9l5.6 2-5.6 2L12 18.5 10.1 13l-5.6-2 5.6-2L12 3.5Z" />,
  grip: (
    <>
      <circle cx="9" cy="6" r="1.1" fill="currentColor" />
      <circle cx="15" cy="6" r="1.1" fill="currentColor" />
      <circle cx="9" cy="12" r="1.1" fill="currentColor" />
      <circle cx="15" cy="12" r="1.1" fill="currentColor" />
      <circle cx="9" cy="18" r="1.1" fill="currentColor" />
      <circle cx="15" cy="18" r="1.1" fill="currentColor" />
    </>
  ),
  trend: <path d="m3 17 6.5-6.5 4 4L21 7M15 7h6v6" />,
  filter: <path d="M3.5 5h17l-6.5 7.5v5.5l-4 2v-7.5L3.5 5Z" />,
  layers: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 13 9 5 9-5" />
    </>
  ),
  serviceBay: <path d="M3 21V8.5L12 3l9 5.5V21H3Zm4 0v-9h10v9M7 16h10" />,
  warehouse: <path d="m12 3 9 4.5v9L12 21l-9-4.5v-9L12 3ZM3 7.5l9 4.5 9-4.5M12 12v9" />,
  plug: <path d="M9 3v5m6-5v5M6 8h12m-1 0v3a5 5 0 0 1-10 0V8m5 8v5" />,
  building: (
    <>
      <rect x="4.5" y="2.5" width="15" height="19" rx="2" />
      <path d="M9.5 21.5v-4h5v4M8.5 7h.01M12 7h.01M15.5 7h.01M8.5 11h.01M12 11h.01M15.5 11h.01M8.5 14.5h.01M15.5 14.5h.01" />
    </>
  ),
}

export default function Icon({ name, size = 20, stroke = 1.8, className, style }) {
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}
