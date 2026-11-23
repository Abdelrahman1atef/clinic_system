/* First-paint theme for the public site. Same-origin classic script, first in <head>; the CSP allows no inline script.
   Same rule as packages/ui/theme/theme-init.js but it never touches lang or dir — each page fixes those at build time. */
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
