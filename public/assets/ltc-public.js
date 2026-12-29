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

  // The search box stays put; only the stores under it change when a state is picked.
  function results(el) {
    var shown = dealers.filter(function (d) { return !pickState || d.state === pickState; });
    el.querySelector('.ltcd-res').innerHTML = shown.length ? '<ul class="ltcd-list">' + shown.map(function (d) {
      var maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([d.name, d.address, d.city, d.state, d.zip].filter(Boolean).join(', '));
      return '<li><b>' + esc(d.name) + '</b><span>' + esc([d.address, [d.city, d.state].filter(Boolean).join(', ') + ' ' + (d.zip || '')].filter(Boolean).join(' · ')) + '</span>' +
        '<span class="ltcd-act"><a href="' + maps + '" target="_blank" rel="noopener">Directions</a>' + (d.phone ? '<a href="tel:' + esc(d.phone.replace(/[^\d+]/g, '')) + '">' + esc(d.phone) + '</a>' : '') + (d.website ? '<a href="' + esc(d.website) + '" target="_blank" rel="noopener">Website</a>' : '') + '</span></li>';
    }).join('') + '</ul>' : '';
    var sel = el.querySelector('select');
    if (sel && sel.value !== pickState) sel.value = pickState;
  }

  function list() {
    var el = document.querySelector('[data-ltc-dealers]');
    if (!el || dealers === null) return;
    if (el.getAttribute('data-filled') && el.querySelector('.ltcd-res')) { results(el); return; }
    var states = {};
    dealers.forEach(function (d) { if (d.state) states[d.state] = (states[d.state] || 0) + 1; });
    var keys = Object.keys(states).sort(function (a, b) { return (STATES[a] || a) < (STATES[b] || b) ? -1 : 1; });
    el.setAttribute('data-filled', '1');
    el.innerHTML = '<div class="ltcd-head"><div><div class="ltcd-eb">Find A Dealer</div><h3>' + (dealers.length ? 'Buy It Local.' : 'Dealers Coming Soon.') + '</h3>' +
      '<p>' + (dealers.length ? dealers.length + (dealers.length === 1 ? ' store carries' : ' stores carry') + ' LTC tools. Yellow pins on the map are dealers.' : 'Our first dealers are being added now. Want to carry LTC tools? Book a call on the dealer page.') + '</p></div></div>' +
      (keys.length ? '<label class="ltcd-sel"><span>State</span><select data-ltc-menu><option value="">All states</option>' + keys.map(function (k) { return '<option value="' + k + '">' + esc(STATES[k] || k) + ' (' + states[k] + ')</option>'; }).join('') + '</select></label>' : '') +
      '<div class="ltcd-res" aria-live="polite"></div>' +
      '<p class="ltcd-cta"><a href="/dealers/">Carry LTC tools in your store →</a></p>';
    results(el);
    var sel = el.querySelector('select');
    if (sel) sel.addEventListener('change', function () { pickState = sel.value; results(el); });
  }

  /* State menus. A browser draws its own <select> menu over or above the box when the screen is short,
     so on computers any <select data-ltc-menu> gets a menu that always opens under the box and fits the
     room below it. Phones and tablets keep their built-in picker. The <select> still holds the value. */
  var menu = null;
  var MENU_MAX = 340, MENU_MIN = 220, HEADER = 96;
  var fine = function () { return window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches; };
  function closeMenu(refocus) {
    if (!menu) return;
    var m = menu; menu = null;
    m.box.remove();
    m.sel.removeAttribute('aria-expanded');
    if (refocus && m.sel.isConnected) m.sel.focus({ preventScroll: true });
  }
  function placeMenu(scroll) {
    var r = menu.sel.getBoundingClientRect(), room = window.innerHeight - r.bottom - 16;
    var want = Math.min(MENU_MAX, menu.full), need = 0;
    if (scroll && room < Math.min(want, MENU_MIN)) need = Math.max(0, Math.min(Math.min(want, MENU_MIN) - room, r.top - HEADER));
    menu.box.style.left = (r.left + window.scrollX) + 'px';
    menu.box.style.top = (r.bottom + window.scrollY + 4) + 'px';
    menu.box.style.width = r.width + 'px';
    menu.box.style.maxHeight = Math.max(96, Math.min(want, room + need)) + 'px';
    if (need) window.scrollBy({ top: need });
  }
  function markOption(i) {
    var kids = menu.box.children;
    if (kids[menu.on]) kids[menu.on].classList.remove('on');
    menu.on = Math.max(0, Math.min(kids.length - 1, i));
    var o = kids[menu.on];
    o.classList.add('on');
    menu.box.setAttribute('aria-activedescendant', o.id);
    if (o.offsetTop < menu.box.scrollTop) menu.box.scrollTop = o.offsetTop - 6;
    else if (o.offsetTop + o.offsetHeight > menu.box.scrollTop + menu.box.clientHeight) menu.box.scrollTop = o.offsetTop + o.offsetHeight - menu.box.clientHeight + 6;
  }
  function pickOption() {
    var sel = menu.sel, v = sel.options[menu.on].value, changed = v !== sel.value;
    closeMenu(true);
    if (!changed || !sel.isConnected) return;
    sel.value = v;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function openMenu(sel) {
    closeMenu();
    var box = document.createElement('div'), lab = sel.closest('label');
    box.className = 'ltc-menu'; box.tabIndex = -1;
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', sel.getAttribute('aria-label') || (lab && lab.firstChild ? lab.firstChild.textContent.trim() : 'State'));
    Array.prototype.forEach.call(sel.options, function (o, i) {
      var d = document.createElement('div');
      d.id = 'ltc-menu-' + i; d.textContent = o.textContent;
      d.setAttribute('role', 'option'); d.setAttribute('aria-selected', i === sel.selectedIndex ? 'true' : 'false');
      box.appendChild(d);
    });
    document.body.appendChild(box);
    menu = { sel: sel, box: box, on: -1, full: box.scrollHeight + 2, typed: '', at: 0 };
    sel.setAttribute('aria-expanded', 'true');
    placeMenu(true);
    markOption(sel.selectedIndex);
    box.focus({ preventScroll: true });
    var row = function (e) { return Array.prototype.indexOf.call(box.children, e.target.closest('[role="option"]')); };
    box.addEventListener('mousemove', function (e) { var i = row(e); if (menu && i >= 0 && i !== menu.on) markOption(i); });
    box.addEventListener('mousedown', function (e) { if (row(e) >= 0) e.preventDefault(); });
    box.addEventListener('click', function (e) { var i = row(e); if (menu && i >= 0) { markOption(i); pickOption(); } });
    box.addEventListener('blur', function () { if (menu && menu.box === box) closeMenu(); });
    box.addEventListener('keydown', function (e) {
      if (!menu || e.ctrlKey || e.metaKey || e.altKey) return;
      var k = e.key, last = box.children.length - 1;
      if (Date.now() - menu.at > 900) menu.typed = '';
      if (k === 'Tab') { closeMenu(true); return; }
      if (k === 'Escape') closeMenu(true);
      else if (k === 'Enter' || (k === ' ' && !menu.typed)) pickOption();
      else if (k === 'ArrowDown') markOption(menu.on + 1);
      else if (k === 'ArrowUp') markOption(menu.on - 1);
      else if (k === 'PageDown') markOption(menu.on + 8);
      else if (k === 'PageUp') markOption(menu.on - 8);
      else if (k === 'Home') markOption(0);
      else if (k === 'End') markOption(last);
      else if (k.length === 1) {
        menu.typed += k.toLowerCase(); menu.at = Date.now();
        for (var i = 0; i <= last; i++) if (box.children[i].textContent.toLowerCase().indexOf(menu.typed) === 0) { markOption(i); break; }
      } else return;
      e.preventDefault(); e.stopPropagation();
    });
  }
  var menuSelect = function (e) { return e.target && e.target.closest && e.target.closest('select[data-ltc-menu]'); };
  document.addEventListener('mousedown', function (e) {
    var sel = menuSelect(e);
    if (menu && !menu.box.contains(e.target) && sel !== menu.sel) closeMenu();
    if (!sel || e.button || !fine()) return;
    e.preventDefault();
    if (menu) closeMenu(true); else openMenu(sel);
  });
  document.addEventListener('keydown', function (e) {
    var sel = menuSelect(e);
    if (!sel || menu || !fine() || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu(sel); }
  });
  window.addEventListener('resize', function () { if (menu) placeMenu(false); });
  window.addEventListener('scroll', function () { if (menu && menu.sel.getBoundingClientRect().bottom < HEADER) closeMenu(); }, { passive: true });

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
    if (menu && !menu.sel.isConnected) closeMenu();
    pins();
    var el = document.querySelector('[data-ltc-dealers]');
    if (el && !el.getAttribute('data-filled')) list();
    verse();
  }

  get('/api/public/dealers').then(function (r) { dealers = r && r.dealers ? r.dealers : []; paint(); });
  get('/api/public/today').then(function (r) { today = r; paint(); });
  // Pages built by the site runtime can re-render, which empties the pins and lists. Put them back before
  // the screen is drawn: the store list sits mid-page, so a gap would make everything under it jump.
  new MutationObserver(paint).observe(document.documentElement, { childList: true, subtree: true });
})();
