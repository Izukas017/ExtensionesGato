// Se ejecuta en el mundo MAIN de la página (plan B para obtener el token).
// Captura el header Authorization de las peticiones de la propia web a /v1
// y se lo pasa al content script con postMessage.
(function () {
  'use strict';
  if (window.__modioExtHook) return;
  window.__modioExtHook = true;
  let last = null;

  function isApi(url) {
    try {
      const u = new URL(String(url), location.href);
      return /(^|\.)mod\.io$/.test(u.hostname) && u.pathname.indexOf('/v1') === 0;
    } catch (e) { return false; }
  }
  function report(auth) {
    if (!auth) return;
    const token = String(auth).replace(/^Bearer\s+/i, '').trim();
    if (!token || token === last) return;
    last = token;
    window.postMessage({ source: 'modio-ext', token: token }, location.origin);
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      try {
        const url = input && input.url ? input.url : input;
        if (isApi(url)) {
          let h = (init && init.headers) || (input && input.headers);
          if (h) {
            if (typeof h.get === 'function') report(h.get('Authorization'));
            else if (Array.isArray(h)) {
              h.forEach(function (p) { if (String(p[0]).toLowerCase() === 'authorization') report(p[1]); });
            } else {
              Object.keys(h).forEach(function (k) { if (k.toLowerCase() === 'authorization') report(h[k]); });
            }
          }
        }
      } catch (e) { /* nunca romper la página */ }
      return origFetch.apply(this, arguments);
    };
  }

  const X = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (X) {
    const origOpen = X.open;
    const origSet = X.setRequestHeader;
    X.open = function (method, url) {
      try { this.__modioUrl = url; } catch (e) { /* nada */ }
      return origOpen.apply(this, arguments);
    };
    X.setRequestHeader = function (name, value) {
      try {
        if (String(name).toLowerCase() === 'authorization' && isApi(this.__modioUrl)) report(value);
      } catch (e) { /* nada */ }
      return origSet.apply(this, arguments);
    };
  }
})();
