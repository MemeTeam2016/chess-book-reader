// Thin line icons (24×24, stroke = currentColor). Any element with
// data-icon="name" gets the icon painted into it by paintIcons().
const P = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  contrast: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none"/>',
  width: '<path d="M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3"/><path d="M4 5v0M20 5v0"/>',
  board: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/><path d="M4 4h8v8H4zM12 12h8v8h-8z" fill="currentColor" fill-opacity=".35" stroke="none"/>',
  edit: '<path d="M14.5 5.5l4 4L9 19H5v-4z"/><path d="M12.5 7.5l4 4"/>',
  flip: '<path d="M8 4v16M8 4L5 7M8 4l3 3M16 20V4M16 20l-3-3M16 20l3-3"/>',
  external: '<path d="M14 5h5v5M19 5l-8 8"/><path d="M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4"/>',
  first: '<path d="M7 6v12M17 6l-7 6 7 6"/>',
  prev: '<path d="M15 6l-6 6 6 6"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  last: '<path d="M17 6v12M7 6l7 6-7 6"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  save: '<path d="M12 4v11M8 11l4 4 4-4M5 19h14"/>',
  restore: '<path d="M12 15V4M8 8l4-4 4 4M5 19h14"/>',
  swap: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>',
};

export function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

export function paintIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    const label = el.dataset.iconLabel ? `<span>${el.dataset.iconLabel}</span>` : '';
    el.innerHTML = icon(el.dataset.icon) + label;
  }
}
