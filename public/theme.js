'use strict';
// Follows the device setting until the person picks a theme.
(() => {
  let saved = null;
  try { saved = localStorage.getItem('atf-theme'); } catch (error) { /* storage blocked */ }
  const root = document.documentElement;
  root.dataset.theme = saved || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'theme-toggle'; toggle.textContent = 'Dark mode';
    const show = () => toggle.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
    toggle.addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('atf-theme', root.dataset.theme); } catch (error) { /* storage blocked */ }
      show();
    });
    show();
    document.body.append(toggle);
  });
})();
