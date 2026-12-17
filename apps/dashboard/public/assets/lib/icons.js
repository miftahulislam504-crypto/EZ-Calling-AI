import { svg } from './h.js';

const P = (d) => ['path', { d }];
const C = (cx, cy, r) => ['circle', { cx, cy, r }];
const R = (x, y, width, height, rx = 0) => ['rect', { x, y, width, height, rx }];

const SHAPES = {
  bell: [P('M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9'), P('M13.7 21a2 2 0 0 1-3.4 0')],
  play: [['polygon', { points: '7 4 20 12 7 20 7 4' }]],
  undo: [P('M9 14 4 9l5-5'), P('M4 9h10a6 6 0 0 1 0 12h-3')],
  redo: [P('m15 14 5-5-5-5'), P('M20 9H10a6 6 0 0 0 0 12h3')],
  save: [P('M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z'), P('M17 21v-8H7v8'), P('M7 3v5h8')],
  branch: [C(6, 5, 2.2), C(6, 19, 2.2), C(18, 12, 2.2), P('M6 7.2v9.6'), P('M8.2 12H15.8')],
  tidy: [P('M3 6h18'), P('M7 12h10'), P('M10 18h4')],
  grid: [R(3, 3, 7.5, 7.5, 2), R(13.5, 3, 7.5, 7.5, 2), R(3, 13.5, 7.5, 7.5, 2), R(13.5, 13.5, 7.5, 7.5, 2)],
  pulse: [['polyline', { points: '3 12 7 12 10 5 14 19 17 12 21 12' }]],
  phone: [P('M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z')],
  inbox: [P('M22 12h-6l-2 3h-4l-2-3H2'), P('M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z')],
  flow: [C(6, 6, 2.5), C(18, 6, 2.5), C(12, 18, 2.5), P('M8.5 6h7'), P('M7.2 8.3 10.8 15.7'), P('M16.8 8.3 13.2 15.7')],
  layers: [P('m12 3 9 5-9 5-9-5 9-5z'), P('m3 13 9 5 9-5')],
  mic: [R(9, 3, 6, 11, 3), P('M5 11a7 7 0 0 0 14 0'), P('M12 18v3')],
  headset: [P('M4 14v-2a8 8 0 0 1 16 0v2'), R(3, 14, 4, 6, 1.5), R(17, 14, 4, 6, 1.5)],
  plug: [P('M9 3v5'), P('M15 3v5'), R(6, 8, 12, 5, 2), P('M12 13v8')],
  contacts: [R(5, 3, 14, 18, 2.5), C(12, 10, 2.5), P('M8 17c.5-2 2-3 4-3s3.5 1 4 3')],
  chart: [P('M5 20V11'), P('M12 20V4'), P('M19 20v-6'), P('M3 20h18')],
  card: [R(2.5, 5, 19, 14, 2.5), P('M2.5 10h19'), P('M6 15h4')],
  users: [C(9, 8, 3.5), P('M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6'), P('M16 4.6a3.5 3.5 0 0 1 0 6.8'), P('M18 14.3c2.2.6 3.5 2.5 3.5 5.7')],
  sliders: [P('M4 7h9'), P('M19 7h1'), C(16, 7, 2.5), P('M4 17h1'), P('M11 17h9'), C(8, 17, 2.5)],
  shield: [P('M12 3 20 6v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z'), P('m8.5 12 2.5 2.5 4.5-5')],
  key: [C(8, 15, 4), P('m11 12 9-9'), P('m16 7 3 3')],
  check: [P('m5 12.5 4.5 4.5L19 7.5')],
  x: [P('M6 6l12 12'), P('M18 6 6 18')],
  plus: [P('M12 5v14'), P('M5 12h14')],
  search: [C(11, 11, 6.5), P('m16 16 4.5 4.5')],
  chevron: [P('m6 9 6 6 6-6')],
  menu: [P('M4 7h16'), P('M4 12h16'), P('M4 17h16')],
  sun: [C(12, 12, 4), P('M12 2v2'), P('M12 20v2'), P('M2 12h2'), P('M20 12h2'), P('m4.9 4.9 1.4 1.4'), P('m17.7 17.7 1.4 1.4'), P('m4.9 19.1 1.4-1.4'), P('m17.7 6.3 1.4-1.4')],
  moon: [P('M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z')],
  logout: [P('M9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4'), P('m16 8 4 4-4 4'), P('M20 12H9')],
  copy: [R(9, 9, 11, 11, 2), P('M5 15V6a2 2 0 0 1 2-2h9')],
  download: [P('M12 4v11'), P('m7 11 5 5 5-5'), P('M5 20h14')],
  alert: [P('M12 4 21 20H3L12 4z'), P('M12 10v4'), P('M12 17h.01')],
  info: [C(12, 12, 9), P('M12 11v5'), P('M12 8h.01')],
  lock: [R(5, 10, 14, 10, 2), P('M8 10V7a4 4 0 0 1 8 0v3')],
  laptop: [R(4, 5, 16, 11, 2), P('M2 20h20')],
  clock: [C(12, 12, 9), P('M12 7v5l3 2')],
  building: [R(5, 3, 14, 18, 1.5), P('M9 8h2'), P('M13 8h2'), P('M9 12h2'), P('M13 12h2'), P('M10 21v-4h4v4')],
  arrow: [P('M5 12h14'), P('m13 6 6 6-6 6')],
  trash: [P('M4 7h16'), P('M9 7V4h6v3'), P('m6 7 1 13h10l1-13')],
  globe: [C(12, 12, 9), P('M3 12h18'), P('M12 3c3 3 3 15 0 18'), P('M12 3c-3 3-3 15 0 18')],
};

/** @param {keyof typeof SHAPES} name */
export function icon(name, { size = 20, cls = '' } = {}) {
  const shapes = SHAPES[name] ?? SHAPES.info;
  return svg('svg', { class: `icon ${cls}`.trim(), width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' },
    ...shapes.map(([tag, attrs]) => svg(tag, attrs)));
}

/** Brand mark: five voice-wave bars. */
export function logoMark(size = 22) {
  return svg('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false' },
    svg('path', { d: 'M4 10v4' }), svg('path', { d: 'M8 6.5v11' }), svg('path', { d: 'M12 3.5v17' }), svg('path', { d: 'M16 7.5v9' }), svg('path', { d: 'M20 10.5v3' }));
}
