/* 030 (MVP v1.25 §3 T6): paints the first frame in the remembered theme. A same-origin classic script, first in <head>
   (the CSP allows no inline script). Same rule as resolveTheme in src/theme.ts — keep them identical (tested). */
(function () {
  var choice = 'system';
  try {
    var stored = window.localStorage.getItem('clinic-ui.theme');
    if (stored === 'light' || stored === 'dark' || stored === 'system') choice = stored;
  } catch (e) {
    choice = 'system';
  }
  var theme = choice;
  if (choice === 'system') {
    theme = 'light';
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) theme = 'dark';
    } catch (e) {
      theme = 'light';
    }
  }
  var root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
})();
