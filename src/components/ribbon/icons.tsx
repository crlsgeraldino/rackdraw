'use client';

import { Children, cloneElement, Fragment, isValidElement, type ReactElement, type ReactNode, type SVGProps } from 'react';

/**
 * Ribbon icons: small line drawings on a 20×20 grid (stroke = currentColor), drawn here so the app needs no icon
 * library. Coloured accents use fixed colours like Office icons do.
 */
const P: Record<string, ReactNode> = {
  new: <><path d="M5 2h7l4 4v12H5z" /><path d="M12 2v4h4" /><path d="M10 9v6M7 12h6" /></>,
  open: <><path d="M2 5h6l2 2h8v9H2z" /><path d="M2 9h16" /></>,
  save: <><path d="M3 3h11l3 3v11H3z" /><path d="M6 3v5h7V3" /><rect x="6" y="11" width="8" height="6" /></>,
  undo: <><path d="M7 5L3 9l4 4" /><path d="M3 9h9a5 5 0 0 1 0 10H9" /></>,
  redo: <><path d="M13 5l4 4-4 4" /><path d="M17 9H8a5 5 0 0 0 0 10h3" /></>,
  print: <><path d="M5 8V2h10v6" /><rect x="2" y="8" width="16" height="7" rx="1" /><path d="M5 13h10v5H5z" /></>,
  pdf: <><path d="M5 2h7l4 4v12H5z" /><path d="M12 2v4h4" /><path d="M7 13h6M7 10h6" stroke="#dc2626" /></>,
  image: <><rect x="2" y="3" width="16" height="14" rx="1" /><circle cx="7" cy="8" r="1.5" /><path d="M2 15l5-5 4 4 2-2 5 5" /></>,
  csv: <><rect x="2" y="3" width="16" height="14" rx="1" /><path d="M2 8h16M2 12.5h16M8 3v14M13 3v14" stroke="#16a34a" /></>,
  paste: <><path d="M7 3H4v15h12V3h-3" /><rect x="7" y="1.5" width="6" height="3" rx="1" /><path d="M8 9h7v8H8z" fill="#fff" /></>,
  cut: <><circle cx="5" cy="15" r="2.5" /><circle cx="15" cy="15" r="2.5" /><path d="M6.5 13L14 3M13.5 13L6 3" /></>,
  copy: <><rect x="6" y="6" width="11" height="12" rx="1" /><path d="M4 14H3V2h11v2" /></>,
  painter: <><rect x="3" y="2" width="12" height="5" rx="1" /><path d="M15 4.5h2v5H9.5v3" /><rect x="8" y="12.5" width="3" height="6" rx="1" /></>,
  duplicate: <><rect x="2" y="2" width="10" height="10" rx="1" /><rect x="8" y="8" width="10" height="10" rx="1" /><path d="M13 11v4M11 13h4" /></>,
  group: <><path d="M2 2h3M15 2h3v3M18 15v3h-3M5 18H2v-3M2 5V2" /><rect x="5" y="5" width="5" height="5" /><circle cx="13" cy="13" r="3" /></>,
  ungroup: <><rect x="2" y="2" width="6" height="6" /><circle cx="14" cy="14" r="4" /></>,
  front: <><rect x="2" y="2" width="9" height="9" fill="#e5e7eb" /><rect x="8" y="8" width="10" height="10" fill="#93c5fd" /></>,
  back: <><rect x="8" y="8" width="10" height="10" fill="#e5e7eb" /><rect x="2" y="2" width="9" height="9" fill="#93c5fd" /></>,
  lock: <><rect x="4" y="9" width="12" height="9" rx="1" /><path d="M7 9V6a3 3 0 0 1 6 0v3" /></>,
  unlock: <><rect x="4" y="9" width="12" height="9" rx="1" /><path d="M7 9V6a3 3 0 0 1 6-.5" /></>,
  arrange: <><rect x="7.5" y="1.5" width="5" height="4" /><rect x="1.5" y="14" width="5" height="4" /><rect x="13.5" y="14" width="5" height="4" /><path d="M10 5.5V10M4 14v-4h12v4" /></>,
  find: <><circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l5 5" /></>,
  logical: <><path d="M10 1.5v3M10 8v2.5M5 10.5h10M5 10.5V12M15 10.5V12" /><rect x="7" y="4.5" width="6" height="3.5" rx=".6" fill="#dc2626" stroke="#7f1d1d" /><rect x="1.5" y="12" width="7" height="6" rx="1" fill="#dbeafe" stroke="#2563eb" /><rect x="11.5" y="12" width="7" height="6" rx="1" fill="#dcfce7" stroke="#16a34a" /></>,
  scenario: <><rect x="1.5" y="4" width="7" height="12" rx="1" /><rect x="11.5" y="4" width="7" height="12" rx="1" fill="#dcfce7" stroke="#16a34a" /><path d="M8.5 10h3M10 8.5l1.5 1.5-1.5 1.5" /><path d="M3.5 7h3M3.5 10h3M13.5 7h3M13.5 10h3M13.5 13h3" /></>,
  compliance: <><path d="M10 1.8l6.5 2.4v5.3c0 4.1-2.8 7.2-6.5 8.7-3.7-1.5-6.5-4.6-6.5-8.7V4.2z" fill="#fee2e2" stroke="#dc2626" /><path d="M7 10l2.2 2.2L13.5 8" stroke="#dc2626" /></>,
  tidy: <><rect x="2" y="12.5" width="16" height="6" rx="1.5" strokeDasharray="2 1.5" /><rect x="8" y="2" width="4" height="3" /><rect x="4" y="14.5" width="4" height="2" /><rect x="12" y="14.5" width="4" height="2" /><path d="M10 5v4M6 14.5V9h8v5.5" /><path d="M15.5 1.5l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5z" fill="#f59e0b" stroke="#f59e0b" strokeWidth=".6" /></>,
  look: <><rect x="1.5" y="3" width="9" height="4" rx=".8" /><path d="M3.5 5h1M6 5h1M8.5 5h.5" /><rect x="10" y="12" width="8.5" height="5" rx="1" fill="#2563eb" stroke="#1e3a8a" /><path d="M6 7.5v3.5h4" /><path d="M8.5 9.5l1.5 1.5-1.5 1.5" /></>,
  replace: <><path d="M3 6h10l-3-3M17 14H7l3 3" /></>,
  selectAll: <><rect x="2" y="2" width="16" height="16" strokeDasharray="2 2" /><path d="M6 10l3 3 5-6" /></>,
  page: <><path d="M5 2h7l4 4v12H5z" /><path d="M12 2v4h4" /></>,
  backgrounds: <><rect x="2" y="3" width="16" height="14" rx="1" /><path d="M2 12.5c3-2 5 0 8-1.5s5-1.5 8 0V17H2z" fill="#bfdbfe" stroke="#2563eb" /><path d="M2 7h16" strokeDasharray="1.5 1.5" /></>,
  floorplan: <><path d="M2 2h16v16H2z" /><path d="M2 10h7v8M9 2v4M13 10h5" /></>,
  picture: <><rect x="2" y="3" width="16" height="14" rx="1" /><path d="M2 15l5-5 4 4 2-2 5 5" /><circle cx="14" cy="7" r="1.5" /></>,
  device: <><rect x="1.5" y="6" width="17" height="8" rx="1" /><path d="M4.5 9h2v2h-2zM8 9h2v2H8zM11.5 9h2v2h-2z" /><circle cx="16" cy="10" r=".5" /></>,
  visio: <><rect x="2" y="2" width="16" height="16" rx="2" fill="#3955a3" stroke="#3955a3" /><path d="M6 6l4 9 4-9" stroke="#fff" strokeWidth="2" /></>,
  library: <><path d="M3 3h4v14H3zM8 3h4v14H8z" /><path d="M13 4l3.5-1 2.5 13.5-3.5 1z" /></>,
  text: <><path d="M4 4h12M10 4v13M7 17h6" /></>,
  shapes: <><rect x="2" y="2" width="8" height="8" /><circle cx="14" cy="14" r="4" /></>,
  zone: <><rect x="2" y="3" width="16" height="14" rx="2" strokeDasharray="3 2" stroke="#2563eb" /></>,
  note: <><path d="M3 3h14v10l-4 4H3z" fill="#fef9c3" /><path d="M13 17v-4h4" /></>,
  rotateRight: <><path d="M15 4v4h-4" /><path d="M15 8a6.5 6.5 0 1 0 1.5 5" /><rect x="7" y="9" width="5" height="5" fill="#93c5fd" /></>,
  rotateLeft: <><path d="M5 4v4h4" /><path d="M5 8a6.5 6.5 0 1 1-1.5 5" /><rect x="8" y="9" width="5" height="5" fill="#93c5fd" /></>,
  weight: <><path d="M3 5h14" strokeWidth="1" /><path d="M3 10h14" strokeWidth="2.2" /><path d="M3 15.5h14" strokeWidth="3.5" /></>,
  shadow: <><rect x="6" y="6" width="11" height="11" rx="1" fill="#9ca3af" stroke="none" /><rect x="3" y="3" width="11" height="11" rx="1" fill="#fff" /></>,
  connector: <><rect x="2" y="2" width="5" height="5" /><rect x="13" y="13" width="5" height="5" /><path d="M7 4.5h4.5v11H13" /></>,
  fullscreen: <><path d="M2 7V2h5M13 2h5v5M18 13v5h-5M7 18H2v-5" /><rect x="6" y="6" width="8" height="8" fill="#93c5fd" /></>,
  defineData: <><rect x="2" y="3" width="16" height="14" rx="1" /><path d="M2 7.5h16M7 3v14" /><path d="M10 11h5M10 14h3" stroke="#2563eb" /></>,
  flipH: <><path d="M10 2v16" strokeDasharray="2 2" /><path d="M8 5L3 15h5z" fill="#bfdbfe" /><path d="M12 5l5 10h-5z" /></>,
  sameSize: <><rect x="2" y="4" width="7" height="12" /><rect x="11" y="4" width="7" height="12" fill="#bfdbfe" /><path d="M2 2h16" /></>,
  offpage: <><path d="M2 5h11l5 5-5 5H2z" fill="#dbeafe" /><path d="M5 10h6M9 8l2 2-2 2" /></>,
  center: <><rect x="2" y="2" width="16" height="16" rx="1" /><rect x="6.5" y="7" width="7" height="6" fill="#bfdbfe" /><path d="M10 2v3M10 15v3M2 10h3M15 10h3" /></>,
  symbol: <><path d="M5 16h3.5v-1.6A5.5 5.5 0 1 1 11.5 14.4V16H15" /></>,
  crop: <><path d="M5 1v14h14" /><path d="M1 5h14v14" /></>,
  lasso: <><path d="M10 3c4.5 0 7.5 2 7.5 4.5S14.5 12 10 12 2.5 10 2.5 7.5 5.5 3 10 3z" strokeDasharray="2.5 2" /><path d="M5 11c-1 2 0 3.5 1.5 3.5S8 16 7 18" /></>,
  table: <><rect x="2" y="3" width="16" height="14" rx="1" /><path d="M2 3h16v4H2z" fill="#bfdbfe" /><path d="M2 7h16M2 12h16M7.5 3v14M12.5 3v14" /></>,
  numbering: <><path d="M3 4h2v5M3 9h4" /><path d="M3 12.5c0-1 1-1.5 2-1.5s2 .5 2 1.5c0 1.5-4 2.5-4 4.5h4" /><path d="M10 5h8M10 10h8M10 15h8" /></>,
  screenTip: <><path d="M3 3h14v9H9l-4 4v-4H3z" fill="#fef3c7" /><path d="M6 6.5h8M6 9h5" /></>,
  dataGraphics: <><rect x="3" y="8" width="14" height="9" rx="1" /><rect x="3" y="3" width="6" height="3.5" rx="1" fill="#bbf7d0" /><rect x="10" y="3" width="7" height="3.5" rx="1" fill="#bfdbfe" /></>,
  rectTool: <><rect x="3" y="5" width="14" height="10" rx="1" /></>,
  ellipseTool: <><ellipse cx="10" cy="10" rx="7.5" ry="5.5" /></>,
  keyboard: <><rect x="2" y="5" width="16" height="10" rx="1.5" /><path d="M5 8h1M8 8h1M11 8h1M14 8h1M5 11h1M14 11h1M8 11h4" /></>,
  changeShape: <><rect x="2" y="3" width="7" height="7" rx="1" /><circle cx="14.5" cy="13.5" r="3.5" fill="#93c5fd" /><path d="M11 5h4l-1.5-1.5M15 5l-1.5 1.5M9 15H5l1.5 1.5M5 15l1.5-1.5" /></>,
  pointer: <><path d="M5 2l10 9-4.5.8L13 17l-2 1-2.6-5.2L5 15z" /></>,
  lineTool: <><path d="M3 17L17 3" /><circle cx="3" cy="17" r="1.5" /><circle cx="17" cy="3" r="1.5" /></>,
  pencil: <><path d="M3 17l1-4L14 3l3 3L7 16z" /><path d="M12 5l3 3" /><path d="M3 17l4-1" stroke="#2563eb" /></>,
  dimension: <><path d="M2 6v8M18 6v8M3 10h14M3 10l3-2M3 10l3 2M17 10l-3-2M17 10l-3 2" /></>,
  titleBlock: <><rect x="2" y="2" width="16" height="16" /><path d="M2 13h16M8 13v5M13 13v5" /></>,
  jumps: <><path d="M2 10h6a2 2 0 0 1 4 0h6" /><path d="M10 2v16" /></>,
  colors: <><circle cx="7" cy="7" r="4" fill="#93c5fd" /><circle cx="13" cy="7" r="4" fill="#fca5a5" /><circle cx="10" cy="12.5" r="4" fill="#86efac" /></>,
  legend: <><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M6 7h2M6 10h2M6 13h2" stroke="#2563eb" /><path d="M10 7h4M10 10h4M10 13h4" /></>,
  check: <><path d="M10 2l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V5z" /><path d="M7 10l2 2 4-4" stroke="#16a34a" /></>,
  layers: <><path d="M10 2l8 4-8 4-8-4z" /><path d="M2 10l8 4 8-4M2 14l8 4 8-4" /></>,
  excel: <><rect x="2" y="2" width="16" height="16" rx="2" fill="#16a34a" stroke="#16a34a" /><path d="M6 6l8 8M14 6l-8 8" stroke="#fff" strokeWidth="2" /></>,
  zoomIn: <><circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l5 5M6 8.5h5M8.5 6v5" /></>,
  zoomOut: <><circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l5 5M6 8.5h5" /></>,
  fit: <><path d="M2 7V2h5M13 2h5v5M18 13v5h-5M7 18H2v-5" /><rect x="6" y="6" width="8" height="8" /></>,
  hundred: <><path d="M3 6l2-1v10M8 5h3v10H8zM14 5h3v10h-3z" /></>,
  racks: <><rect x="4" y="1.5" width="12" height="17" rx="1" /><path d="M6 5h8M6 8h8M6 11h8M6 14h8" /></>,
  diagram: <><rect x="2" y="2" width="6" height="5" /><rect x="12" y="13" width="6" height="5" /><path d="M5 7v3.5h10V13" /></>,
  info: <><circle cx="10" cy="10" r="8" /><path d="M10 9v5M10 6v.5" /></>,
  minimap: <><rect x="2" y="2" width="16" height="16" rx="1" /><rect x="9" y="9" width="7" height="7" fill="#bfdbfe" /></>,
  panes: <><rect x="2" y="3" width="16" height="14" rx="1" /><path d="M7 3v14M13 3v14" /></>,
  fill: <><path d="M4 10l6-6 6 6-6 6z" /><path d="M17 13c1 1.5 1.5 2.5 0 3.5-1.5-1-1-2 0-3.5z" fill="currentColor" /></>,
  line: <><path d="M3 17L17 3" /><path d="M2 19h16" strokeWidth="2.5" /></>,
  edit: <><path d="M12 3l5 5-9 9H3v-5z" /><path d="M10 5l5 5" /></>,
  delete: <><path d="M3 5h14M8 5V3h4v2M5 5l1 13h8l1-13" /></>,
  scale: <><path d="M2 14L14 2l4 4L6 18z" /><path d="M5 11l2 2M8 8l2 2M11 5l2 2" /></>,
  exportFile: <><path d="M5 2h7l4 4v12H5z" /><path d="M12 2v4h4M10 9v7M7 13l3 3 3-3" /></>,
  close: <><path d="M4 4l12 12M16 4L4 16" /></>,
  goBack: <><circle cx="10" cy="10" r="8" /><path d="M11 6l-4 4 4 4" /></>,
  chevronUp: <path d="M5 12l5-5 5 5" />,
  chevronDown: <path d="M5 8l5 5 5-5" />,
  label: <><path d="M2.5 6.5L8 2h9.5v8L12 15.5z" transform="rotate(0)" /><path d="M2.5 6.5V17.5h9.5" /><circle cx="13.5" cy="6" r="1.4" /></>,
  contacts: <><circle cx="8" cy="7" r="3" /><path d="M2.5 17c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" /><path d="M14 5.5h4M14 8.5h4M15 11.5h3" /></>,
  lifecycle: <><rect x="2.5" y="4" width="15" height="13.5" rx="1.5" /><path d="M2.5 8h15M6.5 2.5v3M13.5 2.5v3" /><path d="M7 12.5l2 2 4-4" stroke="#16a34a" /></>,
  ipPlan: <><rect x="7" y="2" width="6" height="4.5" rx="1" /><rect x="2" y="13.5" width="6" height="4.5" rx="1" /><rect x="12" y="13.5" width="6" height="4.5" rx="1" /><path d="M10 6.5V10M5 13.5V10h10v3.5" /></>,
  ruler: <><rect x="1.5" y="6" width="17" height="8" /><path d="M4 6v3M7 6v2M10 6v3M13 6v2M16 6v3" /></>,
  grid: <><rect x="2" y="2" width="16" height="16" /><path d="M2 7.3h16M2 12.6h16M7.3 2v16M12.6 2v16" /></>,
  terminal: <><rect x="2" y="3.5" width="16" height="13" rx="1.5" /><path d="M5.5 8l2.5 2-2.5 2M9.5 12.5h4" /></>,
  wifi: <><path d="M2 7.5a11.3 11.3 0 0 1 16 0" /><path d="M4.8 10.6a7.3 7.3 0 0 1 10.4 0" /><path d="M7.6 13.6a3.4 3.4 0 0 1 4.8 0" /><circle cx="10" cy="16.3" r="1.1" /></>,
  building: <><path d="M3 18V4.5L10 2v16M10 7.5l7 2.2V18M1.5 18h17" /><path d="M5.5 6.5h2M5.5 10h2M5.5 13.5h2M12.5 11.5h2M12.5 14.5h2" /></>,
  scan: <><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="4" /><path d="M10 10l5.3-5.3" /><circle cx="13.2" cy="12.8" r="1" /><circle cx="6.5" cy="7.5" r="1" /></>,
  changeLog: <><path d="M3.5 10a6.5 6.5 0 1 0 2-4.7" /><path d="M3 2.8v3.4h3.4" /><path d="M10 6.2V10l2.6 1.8" /></>,
  impact: <><circle cx="10" cy="4" r="2.2" /><circle cx="4" cy="15.5" r="2.2" /><circle cx="16" cy="15.5" r="2.2" /><path d="M8.8 5.9L5.2 13.6M11.2 5.9l3.6 7.7" /><path d="M8 9.5l4 3M12 9.5l-4 3" stroke="#dc2626" strokeWidth="1.8" /></>,
  cutover: <><rect x="3" y="2.5" width="14" height="15.5" rx="1.5" /><path d="M7 2.5V1.5h6v1" /><path d="M6 7.5l1.2 1.2L9.5 6.4M6 12l1.2 1.2 2.3-2.3" stroke="#16a34a" /><path d="M11 7.5h3.5M11 12h3.5M6 16h8.5" /></>,
  switchOut: <><rect x="1.5" y="11" width="17" height="6" rx="1" /><rect x="3.5" y="13" width="2.2" height="2" /><rect x="7" y="13" width="2.2" height="2" /><rect x="10.5" y="13" width="2.2" height="2" /><path d="M3 2.5h14v6H3z" /><path d="M5 4.5l1.5 1.2L5 7M8 7h3" /></>,
  share: <><path d="M10 2v10M6 6l4-4 4 4" /><path d="M4 10v7.5h12V10" /></>,
  portMap: <><rect x="1.5" y="5" width="17" height="10" rx="1.2" /><rect x="3.5" y="7" width="2.6" height="2.4" /><rect x="7.2" y="7" width="2.6" height="2.4" /><rect x="10.9" y="7" width="2.6" height="2.4" /><rect x="3.5" y="10.6" width="2.6" height="2.4" /><rect x="7.2" y="10.6" width="2.6" height="2.4" /><path d="M14.6 8.2h2M14.6 11.8h2" /></>,
};

export type IconName = keyof typeof P;

/*
 * Two-tone look (like current Office / Fluent icons): the outline in the text colour, and the icon's closed shapes
 * filled with a soft tint of a colour that says what kind of command it is.
 */
const TONES = {
  blue: '#2563eb', green: '#16a34a', orange: '#ea580c', purple: '#7c3aed', amber: '#d97706', red: '#dc2626', teal: '#0891b2',
} as const;
const TONE_OF: Record<string, keyof typeof TONES> = {
  // Files, pages and arranging
  new: 'blue', open: 'amber', save: 'blue', page: 'blue', backgrounds: 'blue', print: 'teal', exportFile: 'blue', copy: 'blue', paste: 'amber', duplicate: 'blue',
  group: 'blue', ungroup: 'blue', arrange: 'blue', selectAll: 'blue', center: 'blue', sameSize: 'blue', flipH: 'blue', offpage: 'blue',
  rotateRight: 'blue', rotateLeft: 'blue', changeShape: 'blue', fullscreen: 'blue', fit: 'blue', minimap: 'blue', panes: 'blue', diagram: 'blue',
  titleBlock: 'blue', connector: 'blue', table: 'blue', defineData: 'blue', zoomIn: 'blue', zoomOut: 'blue', find: 'blue', goBack: 'blue',
  // Data and checks
  csv: 'green', excel: 'green', check: 'green', dataGraphics: 'green', legend: 'green', layers: 'green',
  // Pictures and plans
  pdf: 'red', image: 'orange', picture: 'orange', floorplan: 'orange', crop: 'orange',
  // Drawing tools
  shapes: 'purple', rectTool: 'purple', ellipseTool: 'purple', lasso: 'purple', pencil: 'purple', lineTool: 'purple', symbol: 'purple',
  text: 'purple', zone: 'purple', scale: 'purple', dimension: 'purple', ruler: 'purple', jumps: 'purple', weight: 'purple', line: 'purple',
  // Notes, styles, protection
  note: 'amber', screenTip: 'amber', painter: 'amber', lock: 'amber', unlock: 'amber', fill: 'amber', colors: 'amber', shadow: 'amber', info: 'blue',
  // Equipment
  impact: 'red', cutover: 'green', switchOut: 'teal', share: 'blue', device: 'teal', terminal: 'teal', wifi: 'blue', building: 'teal', scan: 'green', portMap: 'teal', changeLog: 'blue', ipPlan: 'teal', lifecycle: 'amber', contacts: 'teal', label: 'purple', racks: 'teal', library: 'teal', keyboard: 'teal', hundred: 'teal', numbering: 'teal', grid: 'teal', edit: 'teal', replace: 'teal',
  // Destructive
  delete: 'red', cut: 'red', close: 'red',
};

const CLOSED = new Set(['rect', 'circle', 'ellipse', 'polygon']);
const cache = new Map<string, ReactNode>();

/** Gives closed shapes without a fill of their own a soft tint of `color`. */
function tint(node: ReactNode, color: string): ReactNode {
  return Children.map(node, (el) => {
    if (!isValidElement(el)) return el;
    const props = el.props as { fill?: string; d?: string; children?: ReactNode };
    if (el.type === Fragment) return cloneElement(el, {}, tint(props.children, color));
    const closed = CLOSED.has(el.type as string) || (el.type === 'path' && /[zZ]\s*$/.test(props.d ?? ''));
    return closed && props.fill === undefined ? cloneElement(el as ReactElement<SVGProps<SVGElement>>, { fill: color, fillOpacity: 0.2 }) : el;
  });
}

function art(name: string) {
  let a = cache.get(name);
  if (a === undefined) {
    const base = P[name] ?? <circle cx="10" cy="10" r="6" />;
    const tone = TONE_OF[name];
    a = tone ? tint(base, TONES[tone]) : base;
    cache.set(name, a);
  }
  return a;
}

export function Icon({ name, size = 20, className = '' }: { name: string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {art(name)}
    </svg>
  );
}
