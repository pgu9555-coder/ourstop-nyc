/* Registers sw.js (offline app shell) and offers a reload when a new version
 * takes over. Only on https or localhost: service workers need a secure context. */
(function () {
  if (!('serviceWorker' in navigator)) return;
  var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (location.protocol !== 'https:' && !local) return;

  function showUpdate() {
    if (document.getElementById('sw-update')) return;
    // Own element: #toast is pointer-events:none and auto-hides, so it can't hold a button.
    var bar = document.createElement('div');
    bar.id = 'sw-update';
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;left:50%;bottom:calc(80px + env(safe-area-inset-bottom));transform:translateX(-50%);' +
      'display:flex;gap:12px;align-items:center;background:var(--ink,#1a1a1a);color:var(--card,#fff);padding:8px 8px 8px 16px;' +
      'border-radius:999px;font-weight:600;font-size:14px;z-index:1001;max-width:calc(100% - 32px)';
    var msg = document.createElement('span');
    msg.textContent = 'Update available';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reload';
    btn.style.cssText = 'font:inherit;border:0;border-radius:999px;padding:6px 14px;background:var(--card,#fff);color:var(--ink,#1a1a1a);cursor:pointer';
    btn.addEventListener('click', function () { location.reload(); });
    bar.appendChild(msg); bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  navigator.serviceWorker.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'pintu-sw-updated') showUpdate();
  });
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('Service worker not registered', e); });
  });
})();
