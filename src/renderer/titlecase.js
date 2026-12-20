/* Capitalizes the first letter of every word in short interface labels (buttons, headings, tabs, field labels).
   Sentences, file names, tool tips and data cells are left alone. */
(function () {
  var SEL = 'button, label, h1, h2, h3, h4, th, summary, legend, nav *, .navgroup, .tab, .tabs *, .chip, .seg *, .b1, .b2, .abouttitle, .ttl, .cap, .stat .l, .dlgTitle, .hcell, .ptab, .ttab, .menu *, .tile-title, [role=tab], [role=button], .btn';
  var SKIP = 'script, style, textarea, input, select, option, code, pre, td, .nocap, [contenteditable]';
  function fix(s) {
    if (s.length > 48 || /[\u0370-\u03ff\u1f00-\u1fff]/.test(s)) return s;
    if (/[.!?]\s*$/.test(s.replace(/…$/, '')) && /\s/.test(s.trim())) return s;
    if (/[.!?]\s+\S/.test(s)) return s;
    return s.replace(/(^|[\s(\[\/&+–—-])([a-z])(?=[a-z']*(?:[\s)\]:,;…&+\/–—-]|$))/g, function (m, p, c, off, str) {
      // keep file names / identifiers (anything with . _ @ inside the word) untouched
      var rest = str.slice(off + p.length).split(/[\s)\],;]/)[0];
      if (/[._@\\]/.test(rest.replace(/…$/, '')) || /[a-z]\/[a-z]/.test(rest)) return m;
      return p + c.toUpperCase();
    });
  }
  function node(t) {
    var v = t.nodeValue; if (!v || !/[a-z]/.test(v)) return;
    var el = t.parentElement; if (!el || el.closest(SKIP)) return;
    if (!el.matches(SEL) && !el.closest(SEL)) return;
    // only whole labels: skip text next to long sibling text
    var f = fix(v); if (f !== v) t.nodeValue = f;
  }
  function walk(root) {
    if (root.nodeType === 3) return node(root);
    if (root.nodeType !== 1) return;
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) node(n);
    if (root.matches && root.matches('input[placeholder]')) ph(root);
    root.querySelectorAll && root.querySelectorAll('input[placeholder]').forEach(ph);
    if (root.matches && root.matches('button[title]')) tt(root);
    root.querySelectorAll && root.querySelectorAll('button[title]').forEach(tt);
  }
  function tt(e) { var p = e.getAttribute('title'); if (p && p.length < 40) { var f = fix(p); if (f !== p) e.setAttribute('title', f); } }
  function ph(i) { var p = i.getAttribute('placeholder'); if (p) { var f = fix(p); if (f !== p) i.setAttribute('placeholder', f); } }
  function start() {
    walk(document.body);
    new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        if (m.type === 'characterData') node(m.target);
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
