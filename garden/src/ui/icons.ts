// 手绘风工具图标（原创 SVG，viewBox 0 0 40 40）。
const S = (body: string) =>
  `<svg viewBox="0 0 40 40" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  grass: S(`<path d="M10 31c1-6 0-10-2-14M15 31c0-7 1-12 4-17M20 31c0-6-1-9-3-12M25 31c1-7 3-11 7-14M29 31c0-4-1-7-3-9" stroke="#e9f7c2" stroke-width="2.4"/><path d="M8 31h25" stroke="#bfe28a" stroke-width="2"/>`),
  flower: S(`<g fill="#fffdf4">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<ellipse cx="20" cy="12.5" rx="3" ry="6" transform="rotate(${i * 45} 20 19)"/>`).join('')}</g><circle cx="20" cy="19" r="4" fill="#f4c936"/><path d="M20 26v8" stroke="#bfe28a" stroke-width="2"/>`),
  bush: S(`<path d="M9 28c-3-1-3-7 1-8 0-5 6-7 9-4 2-4 9-3 9 2 5 0 6 7 2 9z" fill="#9fd36d" stroke="#e7f6c7" stroke-width="1.8"/><circle cx="15" cy="23" r="1.4" fill="#e66c8c"/><circle cx="24" cy="20" r="1.4" fill="#e66c8c"/>`),
  tree: S(`<path d="M20 6l-8 10h4l-6 8h5l-5 6h20l-5-6h5l-6-8h4z" fill="#3f8b4b" stroke="#e9f7c2" stroke-width="1.8"/><path d="M20 30v5" stroke="#d29a6c" stroke-width="3"/>`),
  stone: S(`<path d="M8 28l3-8 7-4 8 1 6 6 1 6z" fill="#d9d1f0" stroke="#fff" stroke-width="1.6"/><path d="M15 20l3 4 7-2" stroke="#a594cf" stroke-width="1.4"/>`),
  path: S(`<path d="M13 35c2-6 10-6 8-13s-8-7-5-15" stroke="#f1c08e" stroke-width="5"/><path d="M13 35c2-6 10-6 8-13s-8-7-5-15" stroke="#9d6236" stroke-width="1.5" stroke-dasharray="2 4"/>`),
  water: S(`<path d="M20 6c5 8 9 12 9 17a9 9 0 0 1-18 0c0-5 4-9 9-17z" fill="#7fd6f0" stroke="#eafaff" stroke-width="1.8"/><path d="M16 24c0 2 2 4 4 4" stroke="#fff" stroke-width="1.8"/>`),
  eraser: S(`<path d="M10 25l11-13 9 7-11 13h-6z" fill="#ffb3c7" stroke="#fff" stroke-width="1.8"/><path d="M15 19l9 7M12 32h18" stroke="#fff" stroke-width="1.6"/>`),
  undo: S(`<path d="M14 15h11a7 7 0 0 1 0 14h-9" stroke="#fff3df" stroke-width="2.6"/><path d="M18 10l-5 5 5 5" stroke="#fff3df" stroke-width="2.6"/>`),
  light: S(`<path d="M15 12h10l2 4v12l-2 4H15l-2-4V16z" fill="#ffd56b" stroke="#fff6d6" stroke-width="1.8"/><path d="M17 8h6M20 8v4" stroke="#fff6d6" stroke-width="1.8"/><circle cx="20" cy="22" r="3" fill="#fff9c9"/>`),
  wind: S(`<path d="M7 16h17a4 4 0 1 0-4-4M7 22h23a4 4 0 1 1-4 4M9 28h10" stroke="#e6fbff" stroke-width="2.4"/>`),
  moon: S(`<path d="M25 8a12 12 0 1 0 8 18A10 10 0 0 1 25 8z" fill="#fff0b8" stroke="#fff" stroke-width="1.4"/><circle cx="12" cy="11" r="1" fill="#fff"/><circle cx="31" cy="12" r="0.8" fill="#fff"/>`),
  sun: S(`<circle cx="20" cy="20" r="7" fill="#ffd45a" stroke="#fff4c8" stroke-width="1.6"/>${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<path d="M20 6v4" stroke="#fff4c8" stroke-width="2" transform="rotate(${i * 45} 20 20)"/>`).join('')}`),
  menu: S(`<path d="M12 14h16M12 20h16M12 26h16" stroke="#fff" stroke-width="2.4"/>`),
  reset: S(`<path d="M27 15a9 9 0 1 0 1 8" stroke="#fff" stroke-width="2.6"/><path d="M28 9v6h-6" stroke="#fff" stroke-width="2.6"/>`),
};
