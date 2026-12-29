// The theme of the panel's own pages: the one chosen on the site (the "theme"
// key, see src/app/theme.ts) or the system's. It runs in the <head>, so the
// page never shows in the other theme first.
(() => {
  const system = matchMedia('(prefers-color-scheme: light)');
  const apply = () => {
    let theme;
    try {
      theme = localStorage.getItem('theme');
    } catch {}
    if (theme !== 'light' && theme !== 'dark') {
      theme = system.matches ? 'light' : 'dark';
    }
    document.documentElement.className = theme;
  };
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', apply);
})();
