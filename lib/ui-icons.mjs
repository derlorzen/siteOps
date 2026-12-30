const paths = {
  shield: 'M12 2 3 6v5c0 5 4 9 9 11 5-2 9-6 9-11V6Z M8 12l3 3 5-6',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9L7.5 14 3 9.6l6.2-.9Z',
  alert: 'M12 3 2 20h20ZM12 9v4m0 3v.2',
  arrow: 'm9 6 6 6-6 6',
  check: 'm4 12 5 5L20 6',
  down: 'm6 9 6 6 6-6',
  person: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',
  pulse: 'M2 12h5l3-9 4 18 3-9h5',
  jobs: 'M4 5h16v14H4zM8 9h8M8 13h5',
  refresh: 'M20 5v6h-6M4 19v-6h6M5 8a8 8 0 0 1 15 3M4 13a8 8 0 0 0 15 3',
  logout: 'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
  moon: 'M21 13A9 9 0 1 1 11 3a7.5 7.5 0 0 0 10 10Z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  jarvis: 'M12 2v4m0 12v4M2 12h4m12 0h4M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c4 5 4 13 0 18-4-5-4-13 0-18Z',
  project: 'M4 5h6l2 2h8v13H4zM8 12h8M8 16h5',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2',
  receipt: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
  database: 'M4 5a8 3 0 1 0 16 0 8 3 0 1 0-16 0v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0',
  cms: 'M12 2 22 12 12 22 2 12ZM8 12l4 4 4-4-4-4Z',
  video: 'M4 5h16v14H4zM10 9l5 3-5 3z',
  connection: 'M3 7h16l-4-4M21 17H5l4 4',
  tools: 'M8 3v18M16 3v18M3 8h18M3 16h18'
};
export const icon = name =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.project}"/></svg>`;
