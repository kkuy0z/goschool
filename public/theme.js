/* ============================================================
   GoSchool — Mecanismo de Tema
   Suporta: 'claro' | 'escuro' | 'sistema'
   Persistido em localStorage (chave: gs_theme)
   Aplicado antes do DOM para evitar FOUC
   ============================================================ */

(function () {
  var THEME_KEY = 'gs_theme';
  var THEMES = ['claro', 'escuro', 'sistema'];
  var DEFAULT_THEME = 'claro';
  var html = document.documentElement;
  var path = window.location.pathname.toLowerCase();

  // Páginas institucionais públicas permanecem sempre em tema claro.
  var FORCE_LIGHT = path === '/' ||
    path === '/index.html' ||
    path === '/inicio' ||
    path === '/inicio.html' ||
    path === '/login' ||
    path === '/login.html';

  var storedTheme = null;

  try {
    storedTheme = localStorage.getItem(THEME_KEY);
  } catch (e) {
    storedTheme = null;
  }

  function resolveTheme(userTheme) {
    if (FORCE_LIGHT) return 'claro';

    if (userTheme === 'sistema' || !userTheme) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'escuro'
        : 'claro';
    }
    return userTheme;
  }

  function applyTheme(theme) {
    // A proteção é aplicada antes de qualquer preferência salva.
    if (FORCE_LIGHT) theme = 'claro';

    if (theme === 'escuro') {
      html.setAttribute('data-theme', 'escuro');
      html.classList.remove('light-theme');
      html.classList.add('dark-theme');
      html.style.colorScheme = 'dark';
    } else {
      html.setAttribute('data-theme', 'claro');
      html.classList.remove('dark-theme');
      html.classList.add('light-theme');
      html.style.colorScheme = 'light';
    }
  }

  var resolved = resolveTheme(storedTheme);
  if (THEMES.indexOf(storedTheme) === -1) {
    resolved = resolveTheme(DEFAULT_THEME);
    if (!FORCE_LIGHT) {
      try {
        localStorage.setItem(THEME_KEY, DEFAULT_THEME);
      } catch (e) {}
    }
  }
  applyTheme(resolved);

  window.GoSchoolTheme = {
    get: function () {
      if (FORCE_LIGHT) return 'claro';
      try {
        return localStorage.getItem(THEME_KEY) || DEFAULT_THEME;
      } catch (e) {
        return DEFAULT_THEME;
      }
    },
    set: function (value) {
      if (THEMES.indexOf(value) === -1) return;
      if (FORCE_LIGHT) {
        applyTheme('claro');
        return;
      }
      try {
        localStorage.setItem(THEME_KEY, value);
      } catch (e) {}
      applyTheme(resolveTheme(value));
    },
    toggle: function () {
      var current = this.get();
      var next = current === 'claro' ? 'escuro' : 'claro';
      this.set(next);
    },
    isDark: function () {
      return html.getAttribute('data-theme') === 'escuro';
    },
  };

  if (window.matchMedia) {
    var mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    var handler = function (e) {
      if (!FORCE_LIGHT && window.GoSchoolTheme.get() === 'sistema') {
        applyTheme(e.matches ? 'escuro' : 'claro');
      }
    };
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handler);
    } else if (mediaQuery.addListener) {
      mediaQuery.addListener(handler);
    }
  }
})();
