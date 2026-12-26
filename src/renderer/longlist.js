// Long lists that open whole, with a real scroll bar. Only the rows near the view exist in the page, the rest is empty space
// of the right height, so a list of 60,000 rows opens as fast as one of 60. The same file is in CM Database Tool, CM Start Year
// and CM Patch Manager: change it in all of them.
//
//   longList(body, { total, row: (i) => element, scroller, key, sig, current })
//     body      where the rows go (tbody, ul, div); the rows are its only children
//     scroller  the element that scrolls (default: the nearest parent that can scroll)
//     key, sig  with a key the place of the scroll bar is remembered when the list is drawn again; another sig starts from the top
//     current   index of a row to show in the middle at the start, when no place is remembered
//   -> { show(i), refresh() }
//   longListReset(key)   forget the place of a list
//   longListDraw()       draw the new lists of the page now (otherwise they draw by themselves before the next picture)
(function (root) {
  'use strict';
  const CHUNK = 40, places = new Map(), fresh = new Set();
  function longList(body, o) {
    const total = o.total, chunks = Math.ceil(total / CHUNK), table = body.tagName === 'TBODY';
    const mounted = new Map(), old = o.key ? places.get(o.key) : null, place = old && old.sig === String(o.sig ?? '') && old.total === total ? old : null;
    const heights = place ? place.heights : new Array(chunks).fill(0);
    let known = 0, sum = 0, scroller = o.scroller || null, started = false, busy = false, fit = null;
    const rowsOf = (c) => Math.min(total, (c + 1) * CHUNK) - c * CHUNK;
    const gap = () => {
      if (!table) { const d = document.createElement(body.tagName === 'UL' ? 'li' : 'div'); d.style.cssText = 'display:block;margin:0;padding:0;border:0;height:0'; d.setAttribute('aria-hidden', 'true'); return d; }
      const tr = document.createElement('tr'), td = document.createElement('td');
      td.colSpan = 99; td.style.cssText = 'padding:0;border:0;height:0'; tr.setAttribute('aria-hidden', 'true'); tr.append(td); return tr;
    };
    heights.forEach((h, c) => { if (h) { known += rowsOf(c); sum += h; } });
    const top = gap(), bottom = gap(), size = (g, px) => { const e = table ? g.firstChild : g; e.style.height = px + 'px'; g.style.display = px > 0 ? '' : 'none'; };
    body.replaceChildren(top, bottom);
    const heightOf = (c) => heights[c] || rowsOf(c) * (known ? sum / known : 24);
    const between = (a, b) => { let h = 0; for (let c = a; c < b; c++) h += heightOf(c); return h; };
    const findScroller = () => { for (let e = body.parentElement; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e; return document.scrollingElement; };
    // where the list starts, in pixels under the upper edge of the view (negative when scrolled past it)
    const start = () => { size(top, Math.max(1, topPx)); const y = top.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop; size(top, topPx); return y; };
    let topPx = 0, first = 0, last = 0;   // chunks first..last-1 are in the page

    function mount(a, b) {
      const made = [];
      for (const [c, els] of mounted) if (c < a || c >= b) { for (const e of els) e.remove(); mounted.delete(c); }
      for (let c = b - 1, before = bottom; c >= a; c--) {
        let els = mounted.get(c);
        if (!els) {
          els = []; for (let i = c * CHUNK, n = i + rowsOf(c); i < n; i++) els.push(o.row(i));
          for (const e of els) body.insertBefore(e, before);
          mounted.set(c, els); made.push(c);
        }
        before = els[0];
      }
      first = a; last = b;
      topPx = between(0, a); size(top, topPx); size(bottom, between(b, chunks));
      for (const c of made) {
        const els = mounted.get(c), end = c + 1 < b ? mounted.get(c + 1)[0].getBoundingClientRect().top : els[els.length - 1].getBoundingClientRect().bottom;
        const h = end - els[0].getBoundingClientRect().top;
        if (h > 0) { if (heights[c]) { sum -= heights[c]; known -= rowsOf(c); } heights[c] = h; sum += h; known += rowsOf(c); }
      }
      topPx = between(0, a); size(top, topPx); size(bottom, between(b, chunks));
      if (o.onMount) o.onMount();
    }
    function draw() {
      if (busy || !total || !body.isConnected) return;
      if (!scroller) { scroller = findScroller(); }
      const view = scroller.clientHeight; if (!view || !body.getClientRects().length) return;
      busy = true;
      try {
        if (!started) begin();
        // dragged to the very end: it stays the end, also when the rows there are higher than expected
        const end = scroller.scrollTop > 0 && scroller.scrollTop + view >= scroller.scrollHeight - 2;
        for (let turn = 0; turn < 6; turn++) {
          const y = -start(), from = y - view, to = y + 2 * view;
          let a = 0, h = 0; while (a < chunks - 1 && h + heightOf(a) < from) h += heightOf(a++);
          let b = a; while (b < chunks && (b === a || h < to)) h += heightOf(b++);
          if (a === first && b === last) break;
          // the first row on the screen that stays in the page keeps its place when the heights above it turn out different
          const edge = scroller.getBoundingClientRect().top; let keep = null;
          for (const [c, els] of [...mounted].sort((p, q) => p[0] - q[0])) if (c >= a && c < b) { keep = els.find(e => e.getBoundingClientRect().bottom > edge); if (keep) break; }
          const was = keep ? keep.getBoundingClientRect().top : 0;
          mount(a, b);
          if (end) scroller.scrollTop = scroller.scrollHeight;
          else if (keep) { const d = keep.getBoundingClientRect().top - was; if (Math.abs(d) >= 1) scroller.scrollTop += d; }
        }
      } finally { busy = false; }
    }
    function begin() {
      started = true; fresh.delete(draw);
      if (table && total > CHUNK) columns();
      scroller.style.overflowAnchor = 'none';
      scroller.addEventListener('scroll', onScroll, { passive: true });
      if (place) jump(place.i, place.y);
      else if (o.current > 0) jump(o.current, null);
    }
    // the widths of the columns come from rows of the whole list and then stay, so the columns do not move while scrolling
    function columns() {
      const t = body.parentElement, heads = [...t.querySelectorAll('thead th')]; if (!heads.length) return;
      const step = Math.max(1, Math.floor(total / 150)), rows = []; for (let i = 0; i < total; i += step) rows.push(o.row(i));
      if (total > 1) rows.push(o.row(total - 1));
      body.append(...rows);
      const w = heads.map(x => x.getBoundingClientRect().width);
      for (const r of rows) r.remove();
      if (!w.some(x => x)) return;
      t.style.tableLayout = 'fixed';
      let seen = 0;
      // numbers and other narrow columns keep their width, the wide ones share what is left
      fit = () => {
        // a list that scrolls with the page is only as wide as the frame around it, not as the page
        const box = t.parentElement, s = getComputedStyle(box), frame = box.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
        const room = Math.floor(Math.min(scroller.clientWidth, frame > 0 ? frame : Infinity)); if (!room || room === seen) return; seen = room;
        const wide = w.map(x => x > 90), a = w.reduce((n, x, k) => n + (wide[k] ? 0 : x), 0), b = w.reduce((n, x, k) => n + (wide[k] ? x : 0), 0);
        const share = b ? Math.max(0, room - a) / b : 0;
        heads.forEach((x, k) => { x.style.boxSizing = 'border-box'; x.style.width = (wide[k] ? Math.max(Math.min(w[k], 80), Math.floor(w[k] * share)) : Math.ceil(w[k])) + 'px'; });
      };
      fit();
    }
    // puts row i at y pixels from the upper edge (null = in the middle)
    function jump(i, y) {
      i = Math.max(0, Math.min(total - 1, i));
      const c = Math.floor(i / CHUNK);
      if (!mounted.has(c)) mount(c, c + 1);
      const e = mounted.get(c)[i % CHUNK], r = e.getBoundingClientRect(), s = scroller.getBoundingClientRect();
      scroller.scrollTop += r.top - s.top - scroller.clientTop - (y === null ? (scroller.clientHeight - r.height) / 2 : y);
    }
    function remember() {
      if (!o.key || !body.isConnected || !scroller.clientHeight) return;
      const edge = scroller.getBoundingClientRect().top + scroller.clientTop;
      for (const c of [...mounted.keys()].sort((p, q) => p - q)) {
        const els = mounted.get(c), k = els.findIndex(e => e.getBoundingClientRect().bottom > edge);
        if (k >= 0) { places.set(o.key, { sig: String(o.sig ?? ''), total, heights, i: c * CHUNK + k, y: els[k].getBoundingClientRect().top - edge }); return; }
      }
    }
    function onScroll() {
      if (!body.isConnected) { scroller.removeEventListener('scroll', onScroll); return; }
      if (busy) return;
      draw(); remember();
    }
    const api = {
      /** brings row i into view */
      show(i) {
        draw(); if (!started || !total) return;
        const els = mounted.get(Math.floor(i / CHUNK)), e = els && els[i % CHUNK];
        if (e) e.scrollIntoView({ block: 'nearest' }); else { busy = true; try { jump(i, null); } finally { busy = false; } }
        draw();
      },
      /** the row that is in the page now, or null */
      element(i) { const els = mounted.get(Math.floor(i / CHUNK)); return els ? els[i % CHUNK] : null; },
      refresh: draw,
    };
    // draws as soon as the list gets a size (also when a closed part of the page opens, or the window changes)
    const ro = new ResizeObserver(() => { if (!body.isConnected) { ro.disconnect(); return; } if (fit) fit(); draw(); });
    // the table is not there yet when the rows are made before it
    queueMicrotask(() => { ro.observe(table && body.parentElement ? body.parentElement : body); if (table && body.parentElement && body.parentElement.parentElement) ro.observe(body.parentElement.parentElement); });
    fresh.add(draw);
    return api;
  }
  root.longList = longList;
  root.longListDraw = () => { for (const d of [...fresh]) { d(); fresh.delete(d); } };
  root.longListReset = (key) => { places.delete(key); };
})(window);
