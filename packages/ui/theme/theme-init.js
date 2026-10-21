/* First-paint theme and language. Same-origin classic script, first in <head>; CSP allows no inline script. */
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
  var storedLanguage = '';
  try { storedLanguage = window.localStorage.getItem('i18nextLng') || ''; } catch (e) {}
  var deviceLanguage = '';
  try { deviceLanguage = window.navigator.language || ''; } catch (e) {}
  var language = /^ar(?:-|$)/i.test(storedLanguage) ? 'ar'
    : /^en(?:-|$)/i.test(storedLanguage) ? 'en'
    : /^ar(?:-|$)/i.test(deviceLanguage) ? 'ar' : 'en';
  root.lang = language;
  root.dir = language === 'ar' ? 'rtl' : 'ltr';
})();
