const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only' });
const w = dom.window;
const ie = w.eval;
ie.call(w, "'use strict'; const A = 1; function f(){return A;}");
ie.call(w, "'use strict'; var B = (typeof A !== 'undefined') ? A : 'A-undef'; window.__r = [B, typeof f];");
console.log(w.__r);
// script tag approach
const s = w.document.createElement('script');
s.textContent = "const C = 5;";
w.document.head.appendChild(s);
const s2 = w.document.createElement('script');
s2.textContent = "window.__r2 = typeof C;";
w.document.head.appendChild(s2);
console.log('script tag:', w.__r2);
