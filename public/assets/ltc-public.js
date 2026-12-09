/* Live data from the LTC Partner Portal (public, read-only):
   - Dealer pins on the "Where We Ship" map and the Find A Dealer list (stores partners enter in the portal)
   - Verse of the day and book of the week (managed in the LTC Admin under Daily Verse)
   Fills any element with data-ltc-verse or data-ltc-dealers, and re-fills it if the page re-renders. */
(function () {
  // The release build pre-renders pages in headless Chrome; live data is filled in by visitors' browsers only.
  if (navigator.webdriver) return;
  var h = location.hostname;
  var API = window.LTC_PORTAL_API || (/(^|\.)libertytoolcompany\.com$/.test(h) ? 'https://partner.libertytoolcompany.com' : 'https://ltc-portal-test.onrender.com');
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var get = function (path) { return fetch(API + path, { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };

  // us-atlas "states-albers-10m" projection (d3.geoAlbersUsa, scale 1300, translate 487.5,305), lower 48 + inset AK/HI skipped.
  var R = Math.PI / 180, Y0 = 29.5 * R, Y1 = 45.5 * R, SY0 = Math.sin(Y0), N = (SY0 + Math.sin(Y1)) / 2, CC = 1 + SY0 * (2 * N - SY0), R0 = Math.sqrt(CC) / N;
  var raw = function (l, p) { var rr = Math.sqrt(CC - 2 * N * Math.sin(p)) / N; return [rr * Math.sin(l * N), R0 - rr * Math.cos(l * N)]; };
  var CEN = raw(-0.6 * R, 38.7 * R);
  var proj = function (lat, lng) {
    if (lat < 24 || lat > 50 || lng < -125 || lng > -66) return null;
    var a = raw((lng + 96) * R, lat * R);
    return [487.5 + 1300 * (a[0] - CEN[0]), 305 - 1300 * (a[1] - CEN[1])];
  };

  var dealers = null, today = null;
  var STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
  var pickState = '';

  function pins() {
    if (!dealers || !dealers.length) return;
    var svg = document.querySelector('.ltc-usmap svg');
    if (!svg || svg.querySelector('#ltc-dealer-pins')) return;
    var NS = 'http://www.w3.org/2000/svg', g = document.createElementNS(NS, 'g');
    g.setAttribute('id', 'ltc-dealer-pins');
    dealers.forEach(function (d) {
      var p = proj(d.lat, d.lng);
      if (!p) return;
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', p[0].toFixed(1)); c.setAttribute('cy', p[1].toFixed(1)); c.setAttribute('r', '6');
      c.setAttribute('fill', '#F2C94C'); c.setAttribute('stroke', '#071A52'); c.setAttribute('stroke-width', '2');
      c.style.cursor = 'pointer';
      var t = document.createElementNS(NS, 'title'); t.textContent = d.name + ' · ' + d.city + ', ' + d.state; c.appendChild(t);
      c.addEventListener('click', function () { pickState = d.state; list(); var el = document.querySelector('[data-ltc-dealers]'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      g.appendChild(c);
    });
    svg.appendChild(g);
  }

  function list() {
    var el = document.querySelector('[data-ltc-dealers]');
    if (!el || dealers === null) return;
    var states = {};
    dealers.forEach(function (d) { if (d.state) states[d.state] = (states[d.state] || 0) + 1; });
    var keys = Object.keys(states).sort(function (a, b) { return (STATES[a] || a) < (STATES[b] || b) ? -1 : 1; });
    var shown = dealers.filter(function (d) { return !pickState || d.state === pickState; });
    el.setAttribute('data-filled', '1');
    el.innerHTML = '<div class="ltcd-head"><div><div class="ltcd-eb">Find A Dealer</div><h3>' + (dealers.length ? 'Buy It Local.' : 'Dealers Coming Soon.') + '</h3>' +
      '<p>' + (dealers.length ? dealers.length + (dealers.length === 1 ? ' store carries' : ' stores carry') + ' LTC tools. Yellow pins on the map are dealers.' : 'Our first dealers are being added now. Want to carry LTC tools? Book a call on the dealer page.') + '</p></div>' +
      (keys.length ? '<label class="ltcd-sel"><span>State</span><select><option value="">All states</option>' + keys.map(function (k) { return '<option value="' + k + '"' + (k === pickState ? ' selected' : '') + '>' + esc(STATES[k] || k) + ' (' + states[k] + ')</option>'; }).join('') + '</select></label>' : '') + '</div>' +
      (shown.length ? '<ul class="ltcd-list">' + shown.map(function (d) {
        var maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([d.name, d.address, d.city, d.state, d.zip].filter(Boolean).join(', '));
        return '<li><b>' + esc(d.name) + '</b><span>' + esc([d.address, [d.city, d.state].filter(Boolean).join(', ') + ' ' + (d.zip || '')].filter(Boolean).join(' · ')) + '</span>' +
          '<span class="ltcd-act"><a href="' + maps + '" target="_blank" rel="noopener">Directions</a>' + (d.phone ? '<a href="tel:' + esc(d.phone.replace(/[^\d+]/g, '')) + '">' + esc(d.phone) + '</a>' : '') + (d.website ? '<a href="' + esc(d.website) + '" target="_blank" rel="noopener">Website</a>' : '') + '</span></li>';
      }).join('') + '</ul>' : '') +
      '<p class="ltcd-cta"><a href="/dealers/">Carry LTC tools in your store →</a></p>';
    var sel = el.querySelector('select');
    if (sel) sel.addEventListener('change', function () { pickState = sel.value; list(); });
  }

  function verse() {
    if (!today || !today.verse) return;
    Array.prototype.forEach.call(document.querySelectorAll('[data-ltc-verse]'), function (el) {
      if (el.getAttribute('data-filled')) return;
      el.setAttribute('data-filled', '1');
      el.hidden = false;
      el.innerHTML = '<div class="ltcv-in"><div class="ltcv-eb">Verse Of The Day</div><blockquote>' + esc(today.verse.text) + '</blockquote><p class="ltcv-ref">' + esc(today.verse.reference) + ' (' + esc(today.verse.translation) + ')</p>' +
        (today.book ? '<p class="ltcv-book">Book of the week: <b>' + esc(today.book.title) + '</b>' + (today.book.author ? ' by ' + esc(today.book.author) : '') + '</p>' : '') + '</div>';
    });
  }

  function paint() {
    pins();
    var el = document.querySelector('[data-ltc-dealers]');
    if (el && !el.getAttribute('data-filled')) list();
    verse();
  }

  get('/api/public/dealers').then(function (r) { dealers = r && r.dealers ? r.dealers : []; paint(); });
  get('/api/public/today').then(function (r) { today = r; paint(); });
  // Pages built by the site runtime can re-render; put the pins and lists back if that happens.
  var t = null;
  new MutationObserver(function () { clearTimeout(t); t = setTimeout(paint, 120); }).observe(document.documentElement, { childList: true, subtree: true });
})();
