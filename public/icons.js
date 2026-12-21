const strokes = {
  grip: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" stroke-width="3"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  edit: '<path d="m14 6 4 4M4 20l4-.8L20 7l-4-4L4 15z"/>',
  sidebarRight: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16M16.5 8h2M16.5 12h2"/>',
  alignleft: '<path d="M4 3v18M8 7h12M8 12h8M8 17h12"/>',
  aligncenter: '<path d="M12 3v18M4 7h16M7 12h10M4 17h16"/>',
  alignright: '<path d="M20 3v18M4 7h12M8 12h8M4 17h12"/>',
  aligntop: '<path d="M3 4h18M7 8v12M12 8v8M17 8v12"/>',
  alignmiddle: '<path d="M3 12h18M7 4v16M12 7v10M17 4v16"/>',
  alignbottom: '<path d="M3 20h18M7 4v12M12 8v8M17 4v12"/>',
  chevronLeft: '<path d="m14 6-6 6 6 6"/>',
  chevronRight: '<path d="m10 6 6 6-6 6"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="m3 3 18 18M9 5a12 12 0 0 1 13 7 15 15 0 0 1-4 5M6 6a15 15 0 0 0-4 6s3 7 10 7a12 12 0 0 0 5-1"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-3m-3 11v2"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  down: '<path d="m6 9 6 6 6-6"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  undo: '<path d="M9 14 4 9l5-5M4 9h10a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 14 5-5-5-5m5 5H10a5 5 0 0 0 0 10h3"/>',
  export: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m4 17 5-4 3 2 4-5 5 6"/>',
  bubble: '<path d="M20 11.5c0 4-3.6 7-8 7a10 10 0 0 1-3-.5L5 20l.8-4A6.4 6.4 0 0 1 4 11.5c0-4 3.6-7 8-7s8 3 8 7Z"/><path d="M8.5 11.5h7"/>',
  layouts: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 10h18m-9 0v11"/>',
  pages: '<rect x="7" y="6" width="13" height="15" rx="2"/><path d="M4 17V5a2 2 0 0 1 2-2h10"/>',
  panel: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8v8H8z"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  cursor: '<path d="m5 3 14 10-7 1-3 7z"/>',
  hand: '<path d="M8 13V7a1.5 1.5 0 0 1 3 0v4-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v5-2a1.5 1.5 0 0 1 3 0v4a7 7 0 0 1-13 4l-3-4a1.6 1.6 0 0 1 2.4-2z"/>',
  minus: '<path d="M5 12h14"/>', fit: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  sliders: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="white"/><circle cx="15" cy="17" r="2" fill="white"/>',
  trash: '<path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h1m3 0h1m3 0h2M8 14h8"/>',
  type: '<path d="M4 7V4h16v3m-8-3v16m-4 0h8"/>',
  rotate: '<path d="M5 10a7 7 0 1 1 2 7m-2-7V5m0 5h5"/>',
  flip: '<path d="M12 4v16M4 17V7l5 10zm16 0V7l-5 10z"/>',
  flipVertical: '<path d="M4 12h16M7 4h10L7 9zm0 16h10L7 15z"/>'
};

export function icon(name, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${strokes[name] || ''}</svg>`;
}

const usStars = Array.from({ length: 9 }, (_, row) => {
  const stagger = row % 2;
  const y = 1 + 1.2 * row;
  return Array.from({ length: 6 - stagger }, (_, column) => {
    const x = 1.2 + 1.15 * stagger + 2.3 * column;
    return `<circle cx="${x}" cy="${y}" r=".34"/>`;
  }).join('');
}).join('');

export function languageFlag(language) {
  if (language === 'vi') {
    return '<svg class="language-flag" viewBox="0 0 30 20" aria-hidden="true"><path fill="#da251d" d="M0 0h30v20H0z"/><path fill="#ff0" d="m15 4 1.41 4.15h4.3l-3.48 2.57 1.3 4.18L15 12.36l-3.53 2.54 1.3-4.18L9.3 8.15h4.29z"/></svg>';
  }
  return `<svg class="language-flag" viewBox="0 0 38 26" preserveAspectRatio="none" aria-hidden="true"><path fill="#fff" d="M0 0h38v26H0z"/><path stroke="#b31942" stroke-width="2" d="M0 1h38M0 5h38M0 9h38M0 13h38M0 17h38M0 21h38M0 25h38"/><path fill="#0a3161" d="M0 0h14.8v14H0z"/><g fill="#fff" transform="translate(0 .7)">${usStars}</g></svg>`;
}
