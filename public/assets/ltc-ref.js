/* Affiliate links. Remembers which affiliate sent this visitor and puts their code on the Shopify order.
   Someone arrives with ?ref=<code> (added by the affiliate's link, affiliate.libertytoolcompany.com/r/<code>, or typed by hand).
   The code is kept for the credit window and added to every link and checkout that goes to Shopify:
     cart links   -> attributes[ltc_ref], attributes[ltc_click] (they arrive on the order) and ref
     store pages  -> ref (Shopify keeps it with the visit)
   The newest affiliate link wins. The portal decides who gets credit; this only carries the code.
   Also works on another site, like thetapecaddy.com: <script src="https://libertytoolcompany.com/assets/ltc-ref.js" defer></script>
   Pages that send people to Shopify from code must pass the address through ltcRef.url(). */
(function () {
  if (window.ltcRef) return;
  var KEY = 'ltc_ref', DAY = 864e5, h = location.hostname, own = /(^|\.)libertytoolcompany\.com$/.test(h);
  var API = window.LTC_PORTAL_API || (/\.onrender\.com$|^localhost$|^127\.0\.0\.1$/.test(h) ? 'https://ltc-portal-test.onrender.com' : 'https://partner.libertytoolcompany.com');
  var OK = /^[a-z0-9][a-z0-9_-]{1,39}$/i, TOKEN = /^[\w-]{8,40}$/;
  var SHOP = /(^|\.)myshopify\.com$/i;
  function cookie() { var m = document.cookie.match(/(?:^|; )ltc_ref=([^;]+)/), p = m ? decodeURIComponent(m[1]).split('.') : []; return OK.test(p[0] || '') ? { c: p[0], k: TOKEN.test(p[1] || '') ? p[1] : '' } : null; }
  function get() {
    var r = null;
    try { r = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (r && (!OK.test(r.c || '') || !(r.until > Date.now()))) { try { localStorage.removeItem(KEY); } catch (e) {} r = null; }
    return r || cookie();
  }
  function keep(code, token, days) {
    var ms = (days || 30) * DAY, sent = cookie();
    try { localStorage.setItem(KEY, JSON.stringify({ c: code, k: token || '', at: Date.now(), until: Date.now() + ms })); } catch (e) {}
    if (sent && token && sent.k === token) return; // the link already set it, for LTC's own number of days
    try { document.cookie = 'ltc_ref=' + encodeURIComponent(code + '.' + (token || '')) + '; path=/; max-age=' + Math.round(ms / 1000) + '; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '') + (own ? '; domain=.libertytoolcompany.com' : ''); } catch (e) {}
  }
  function url(u) {
    var r = get(), x;
    if (!r) return u;
    try { x = new URL(u, location.href); } catch (e) { return u; }
    if (!SHOP.test(x.hostname)) return u;
    if (/^\/cart\/\d/.test(x.pathname)) { x.searchParams.set('attributes[ltc_ref]', r.c); if (r.k) x.searchParams.set('attributes[ltc_click]', r.k); }
    x.searchParams.set('ref', r.c);
    return x.href;
  }
  // For carts built through Shopify's Storefront API.
  function attributes() { var r = get(); return r ? [{ key: 'ltc_ref', value: r.c }].concat(r.k ? [{ key: 'ltc_click', value: r.k }] : []) : []; }
  window.ltcRef = { get: get, url: url, attributes: attributes };

  // Plain links to the store, whenever they're clicked or opened in a new tab.
  ['click', 'auxclick', 'contextmenu'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { var a = e.target && e.target.closest && e.target.closest('a[href]'); if (a && SHOP.test(a.hostname)) a.href = url(a.href); }, true);
  });

  var q = new URLSearchParams(location.search), code = q.get('ref') || '', token = q.get('rc') || '';
  if (!OK.test(code)) return;
  if (TOKEN.test(token)) {
    keep(code, token);
    // Take the one-time token out of the address, so a copied link counts as a new visit.
    try { q.delete('rc'); history.replaceState(history.state, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash); } catch (e) {}
    return;
  }
  var was = get();
  if (was && was.k && was.c.toLowerCase() === code.toLowerCase() && was.at > Date.now() - 18e5) return; // a reload, not a new visit
  if (!window.fetch) return;
  fetch(API + '/api/public/ref?' + new URLSearchParams({ c: code, p: location.pathname, r: document.referrer || '', s: q.get('s') || '' }), { credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.ok) keep(j.code, j.token, j.days); }).catch(function () {});
})();
