/* Highlighter: iOS-style text selection for the desktop, as a browser extension.
   Ported from the Play experiment on raghavprasanna.co.uk (site.js, #region highlighter).

   Select text and you get the iOS blue tint, two drag handles and a liquid-glass
   menu: Copy / Highlight. Click a highlight to recolour it or remove it. Every
   highlight gets its own random seed, so no two marker strokes look the same.

   What changed from the site version:
   - Handles and menu live in a shadow root, so the page's CSS can't restyle them.
   - Highlights are <mark class="rph-hl"> in the page; all classes are prefixed rph-.
   - Highlights are saved in chrome.storage.local (per page URL), not the page's
     localStorage, so sites can't read them.
   - Dark pages are detected from the page's background colour.
   - It can be switched off everywhere or per site from the toolbar popup. */
(function () {
    "use strict";
    if (window.__rphLoaded || !document.documentElement) return;
    window.__rphLoaded = true;

    var html = document.documentElement;
    var PREFIX = "rph-";
    var EXCLUDE = "script, style, noscript, template, svg, math, canvas, input, textarea, select, [contenteditable]:not([contenteditable='false']), .rph-host, [data-hl-skip]";
    var PAGE_KEY = "page:" + location.origin + location.pathname + location.search;
    var CTX = 32;
    // [light pages, dark pages]
    var INK = {
        yellow: ["#ffe94a", "#ffd60a"],
        green: ["#86f76a", "#4cd964"],
        pink: ["#ff8cc6", "#ff5fa8"],
        blue: ["#7dd3ff", "#40a9ff"]
    };
    var COLORS = Object.keys(INK);
    var CFG = { ink: 0.78, wobble: 2, tip: 7, streaks: 2, pass: 0.24 };

    /* ---------- storage (chrome.storage.local, with a fallback for the dev page) ---------- */
    var store = (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) ? chrome.storage.local : null;
    function sGet(keys) {
        return new Promise(function (res) {
            if (!store) return res({});
            try { store.get(keys, function (v) { res(v || {}); }); } catch (e) { res({}); }
        });
    }
    function sSet(obj) { if (store) try { store.set(obj); } catch (e) { /* extension reloaded */ } }
    function sRemove(key) { if (store) try { store.remove(key); } catch (e) { /* extension reloaded */ } }

    var state = { enabled: true, siteOff: false, color: "yellow" };
    function active() { return state.enabled && !state.siteOff; }
    function lastColor() { return INK[state.color] ? state.color : "yellow"; }

    /* ---------- text model ---------- */
    function accept(n) {
        var p = n.parentElement;
        return p && !p.closest(EXCLUDE) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
    function textNodes(within) {
        var root = within || document.body;
        if (!root) return [];
        var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: accept });
        var out = [], n;
        while ((n = w.nextNode())) out.push(n);
        return out;
    }
    function joinText(nodes) { return nodes.map(function (n) { return n.data; }).join(""); }
    function offsetOf(nodes, container, offset) {
        var b = document.createRange();
        b.setStart(container, offset);
        var acc = 0;
        for (var i = 0; i < nodes.length; i++) {
            var t = nodes[i];
            if (t === container) return acc + offset;
            if (b.comparePoint(t, t.length) <= 0) acc += t.length; else return acc;
        }
        return acc;
    }
    function pointAt(nodes, pos, atEnd) {
        var acc = 0;
        for (var i = 0; i < nodes.length; i++) {
            var len = nodes[i].length;
            if (pos < acc + len || (atEnd && pos === acc + len)) return { node: nodes[i], offset: pos - acc };
            acc += len;
        }
        var last = nodes[nodes.length - 1];
        return last ? { node: last, offset: last.length } : null;
    }

    /* ---------- is this a dark page? ---------- */
    function parseRgb(c) {
        var m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(c || "");
        return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] } : null;
    }
    function pageIsDark() {
        var els = [document.body, html];
        for (var i = 0; i < els.length; i++) {
            if (!els[i]) continue;
            var c = parseRgb(getComputedStyle(els[i]).backgroundColor);
            if (c && c.a > 0.5) return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255 < 0.45;
        }
        return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches &&
            getComputedStyle(html).colorScheme.indexOf("dark") >= 0;
    }
    var dark = false;
    function checkDark() {
        var d = pageIsDark();
        html.classList.toggle(PREFIX + "dark", d);
        if (d !== dark) { dark = d; imgCache = {}; if (document.querySelector("mark.rph-hl")) decorate(); }
    }

    /* ---------- the marker stroke: three SVG layers (left tip, body, right tip) ---------- */
    function rng(seed) {
        return function () {
            seed = (seed + 0x6D2B79F5) | 0;
            var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    function svgUrl(w, body) {
        return 'url("data:image/svg+xml,' + encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' 24" preserveAspectRatio="none">' + body + "</svg>") + '")';
    }
    var imgCache = {};
    function strokeImages(color, seed) {
        var key = color + "|" + seed + "|" + dark;
        if (imgCache[key]) return imgCache[key];
        var R = rng(seed), f = function (n) { return n.toFixed(2); };
        var hex = (INK[color] || INK.yellow)[dark ? 1 : 0];
        var a = dark ? Math.min(1, CFG.ink + 0.12) : CFG.ink, edgeA = 0.55;
        var top = 2 + R() * 1.8, bot = 22 - R() * 1.8;
        var fill = 'fill="' + hex + '" fill-opacity="' + a + '"';
        var edge = 'fill="none" stroke="' + hex + '" stroke-opacity="' + edgeA + '" stroke-width="1" vector-effect="non-scaling-stroke"';

        var n = 9, tp = [], bp = [], i;
        for (i = 0; i <= n; i++) {
            var x = 200 * i / n, inner = i > 0 && i < n ? 1 : 0;
            tp.push(f(x) + "," + f(top + inner * (R() - 0.5) * CFG.wobble));
            bp.push(f(x) + "," + f(bot + inner * (R() - 0.5) * CFG.wobble));
        }
        var topEdge = "M" + tp.join(" L"), botEdge = "M" + bp.join(" L");
        var bodyPath = topEdge + " L" + bp.slice().reverse().join(" L") + "Z";
        var x1 = R() * 70, x2 = 200 - R() * 70, y1 = top + 1 + R() * 3, y2 = bot - 1 - R() * 3;
        var pass = '<path d="M' + f(x1) + "," + f(y1 + R()) + " L" + f(x2) + "," + f(y1 + R()) + " L" + f(x2) + "," + f(y2 - R()) +
            " L" + f(x1) + "," + f(y2 - R()) + 'Z" fill="' + hex + '" fill-opacity="' + (dark ? CFG.pass * 0.4 : CFG.pass) + '"/>';
        var streaks = "", count = Math.round(CFG.streaks) + (CFG.streaks > 0 && R() > 0.5 ? 1 : 0);
        for (i = 0; i < count; i++) {
            var sy = top + 3 + R() * (bot - top - 6), sx = R() * 60;
            streaks += '<rect x="' + f(sx) + '" y="' + f(sy) + '" width="' + f(80 + R() * 120) + '" height="' + f(0.35 + R() * 0.5) +
                '" fill="#fff" fill-opacity="' + f((dark ? 0.08 : 0.1) + R() * 0.12) + '"/>';
        }
        var body = svgUrl(200, '<path d="' + bodyPath + '" ' + fill + "/>" + pass + streaks +
            (dark ? "" : '<path d="' + topEdge + '" ' + edge + '/><path d="' + botEdge + '" ' + edge + "/>"));
        function tip(left) {
            var t1 = 1 + R() * 4, t2 = 0.5 + R() * 3, bulge = R() * 2;
            var mid = (top + bot) / 2 + (R() - 0.5) * 4;
            var outline = left
                ? "M10," + f(top) + " L" + f(t1 + 2) + "," + f(top) + " Q" + f(bulge) + "," + f(mid) + " " + f(t2 + 2) + "," + f(bot) + " L10," + f(bot)
                : "M0," + f(top) + " L" + f(8 - t2) + "," + f(top) + " Q" + f(10 - bulge) + "," + f(mid) + " " + f(8 - t1) + "," + f(bot) + " L0," + f(bot);
            return svgUrl(10, '<path d="' + outline + 'Z" ' + fill + "/>" + (dark ? "" : '<path d="' + outline + '" ' + edge + "/>"));
        }
        return (imgCache[key] = tip(true) + ", " + tip(false) + ", " + body);
    }

    /* ---------- highlight model: sorted, non-overlapping {s, e, c, v} ---------- */
    function byStart(a, b) { return a.s - b.s; }
    function addTo(list, n) {
        var keep = [], span = { s: n.s, e: n.e, c: n.c, v: n.v };
        list.forEach(function (x) {
            if (x.e < n.s || x.s > n.e) keep.push(x);
            else { span.s = Math.min(span.s, x.s); span.e = Math.max(span.e, x.e); }
        });
        keep.push(span);
        return keep.sort(byStart);
    }
    function subtract(list, s, e) {
        var out = [];
        list.forEach(function (x) {
            if (x.e <= s || x.s >= e) { out.push(x); return; }
            if (x.s < s) out.push({ s: x.s, e: s, c: x.c, v: x.v });
            if (x.e > e) out.push({ s: e, e: x.e, c: x.c, v: x.v + 1 });
        });
        return out;
    }
    function readMarks(nodes) {
        var list = [], acc = 0, cur = null;
        nodes.forEach(function (t) {
            var len = t.length;
            if (!len) return;
            var m = t.parentElement.closest("mark.rph-hl");
            if (m) {
                var v = +m.dataset.rphV;
                if (cur && cur.v === v) cur.e = acc + len;
                else { cur = { s: acc, e: acc + len, c: m.dataset.rphC, v: v }; list.push(cur); }
            } else if (/\S/.test(t.data)) cur = null;
            acc += len;
        });
        return list;
    }
    function unwrapAll() {
        var parents = [];
        document.querySelectorAll("mark.rph-hl").forEach(function (m) {
            var p = m.parentNode;
            if (!p) return;
            while (m.firstChild) p.insertBefore(m.firstChild, m);
            p.removeChild(m);
            if (parents.indexOf(p) < 0) parents.push(p);
        });
        parents.forEach(function (p) { p.normalize(); });
    }
    function layoutOnlyWhitespace(t) {
        if (/\S/.test(t.data)) return false;
        var r = document.createRange();
        r.selectNodeContents(t);
        var rects = r.getClientRects();
        for (var i = 0; i < rects.length; i++) if (rects[i].width > 0) return false;
        return true;
    }
    function wrap(h) {
        var nodes = textNodes(), acc = 0, targets = [];
        nodes.forEach(function (t) {
            var len = t.length, a = Math.max(h.s, acc), b = Math.min(h.e, acc + len);
            if (b > a) targets.push([t, a - acc, b - acc]);
            acc += len;
        });
        targets.forEach(function (x) {
            var t = x[0];
            if (layoutOnlyWhitespace(t)) return;
            if (x[2] < t.length) t.splitText(x[2]);
            if (x[1] > 0) t = t.splitText(x[1]);
            var m = document.createElement("mark");
            m.className = "rph-hl";
            m.dataset.rphC = h.c;
            m.dataset.rphV = h.v;
            t.parentNode.insertBefore(m, t);
            m.appendChild(t);
        });
    }
    function blockOf(n) {
        var e = n.parentElement;
        while (e && e !== document.body && /^(inline|contents)$/.test(getComputedStyle(e).display)) e = e.parentElement;
        return e;
    }
    function decorate() {
        var prev = null;
        textNodes().forEach(function (t) {
            if (!t.length) return;
            var m = t.parentElement.closest("mark.rph-hl");
            if (m) {
                var joined = prev && prev !== m && prev.dataset.rphV === m.dataset.rphV && blockOf(prev) === blockOf(m);
                if (prev !== m) {
                    m.classList.toggle("rph-join-l", !!joined);
                    m.classList.remove("rph-join-r");
                    m.style.backgroundImage = strokeImages(m.dataset.rphC, +m.dataset.rphV);
                }
                if (joined) prev.classList.add("rph-join-r");
                prev = m;
            } else if (/\S/.test(t.data)) prev = null;
        });
    }
    function render(list) {
        unwrapAll();
        list.forEach(wrap);
        decorate();
    }
    function save(list, text) {
        var data = list.map(function (h) {
            return { p: text.slice(Math.max(0, h.s - CTX), h.s), q: text.slice(h.s, h.e), s: text.slice(h.e, h.e + CTX), c: h.c, v: h.v };
        });
        if (data.length) {
            var o = {};
            o[PAGE_KEY] = { title: document.title, at: Date.now(), list: data };
            sSet(o);
        } else sRemove(PAGE_KEY);
    }
    function newSeed() { return (Math.random() * 1e9) | 0; }

    // saved highlights are text quotes (prefix + text + suffix), so they survive
    // small changes to the page. Ones that can't be found are kept, not deleted.
    var saved = null;
    function restore() {
        if (!saved || !saved.length || !active()) return 0;
        var text = joinText(textNodes()), list = [];
        saved.forEach(function (d) {
            if (!d || !d.q) return;
            var i = text.indexOf((d.p || "") + d.q + (d.s || ""));
            if (i >= 0) i += (d.p || "").length; else i = text.indexOf(d.q);
            if (i >= 0) list.push({ s: i, e: i + d.q.length, c: INK[d.c] ? d.c : "yellow", v: d.v || newSeed() });
        });
        list.sort(byStart);
        // two quotes that now overlap merge into one
        var merged = [];
        list.forEach(function (h) { merged = addTo(merged, h); });
        if (merged.length) render(merged);
        return merged.length;
    }

    /* ---------- the selection UI, in a shadow root ---------- */
    var fine = window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches;
    var host = null, root = null, hStart, hEnd, menu, row, blob, copyBtn;

    var UI_CSS = [
        ":host { all: initial; position: fixed; inset: 0 auto auto 0; width: 0; height: 0; z-index: 2147483646; }",
        ":host(.is-passive) * { pointer-events: none !important; }",
        "* { box-sizing: border-box; }",
        ".ui { --tint: #007aff; --ease: cubic-bezier(.32,.72,0,1); --spring: linear(0, 0.0251, 0.0893, 0.1782, 0.2805, 0.3873, 0.4923, 0.5911, 0.6806, 0.7595, 0.8269, 0.883, 0.9285, 0.9641, 0.9912, 1.0108, 1.0242, 1.0326, 1.037, 1.0384, 1.0376, 1.0352, 1.0318, 1.0279, 1.0238, 1.0197, 1.0159, 1.0125, 1.0094, 1.0068, 1.0046, 1.0028, 1.0015, 1.0004, 0.9996, 0.9991, 0.9988, 0.9986, 0.9985, 0.9986, 1); --spring-dur: 560ms;",
        "  --glass-bg: rgba(255,255,255,.5); --glass-sheen: linear-gradient(180deg, rgba(255,255,255,.62), rgba(255,255,255,.12) 60%, rgba(255,255,255,.28)); --glass-edge: rgba(255,255,255,.85); --glass-rim: rgba(0,0,0,.1); --glass-ink: #111; --glass-blob: rgba(0,0,0,.075); --glass-sep: rgba(60,60,67,.2); --glass-shadow: 0 14px 36px rgba(0,0,0,.16), 0 3px 10px rgba(0,0,0,.08);",
        "  --hl-yellow: #ffe94a; --hl-green: #86f76a; --hl-pink: #ff8cc6; --hl-blue: #7dd3ff; }",
        ".ui.is-dark { --tint: #0a84ff; --glass-bg: rgba(38,38,40,.52); --glass-sheen: linear-gradient(180deg, rgba(255,255,255,.16), rgba(255,255,255,.02) 60%, rgba(255,255,255,.06)); --glass-edge: rgba(255,255,255,.22); --glass-rim: rgba(0,0,0,.55); --glass-ink: #fff; --glass-blob: rgba(255,255,255,.14); --glass-sep: rgba(235,235,245,.2); --glass-shadow: 0 14px 36px rgba(0,0,0,.45), 0 3px 10px rgba(0,0,0,.3);",
        "  --hl-yellow: #ffd60a; --hl-green: #4cd964; --hl-pink: #ff5fa8; --hl-blue: #40a9ff; }",
        /* handles */
        ".handle { position: fixed; left: 0; top: 0; width: 2px; height: var(--h, 20px); border-radius: 1px; background: var(--tint); transform: translate(var(--x, 0), var(--y, 0)); pointer-events: none; user-select: none; -webkit-user-select: none; opacity: 0; visibility: hidden; transition: opacity 180ms var(--ease), visibility 0s linear 180ms; }",
        ".handle.is-on { opacity: 1; visibility: visible; transition: opacity 140ms var(--ease), visibility 0s, transform 150ms var(--ease), height 150ms var(--ease); }",
        ".handle.is-on.is-placing, .ui.is-scrolling .handle.is-on { transition: opacity 140ms var(--ease), visibility 0s; }",
        ".handle i { position: absolute; left: -4px; width: 10px; height: 10px; border-radius: 50%; background: var(--tint); box-shadow: 0 1px 3px rgba(0,0,0,.18); pointer-events: auto; touch-action: none; cursor: grab; scale: .2; transition: scale var(--spring-dur) var(--spring); }",
        ".handle.is-start i { top: -9px; } .handle.is-end i { bottom: -9px; }",
        ".handle.is-on i { scale: 1; } .handle.is-on i:hover, .ui.is-dragging .handle.is-on i { scale: 1.3; }",
        ".handle i::after { content: ''; position: absolute; inset: -9px; border-radius: 50%; }",
        /* glass menu */
        ".menu { position: fixed; left: 0; top: 0; height: 44px; padding: 0 4px; overflow: hidden; border-radius: 999px; background: var(--glass-sheen), var(--glass-bg); -webkit-backdrop-filter: blur(22px) saturate(190%); backdrop-filter: blur(22px) saturate(190%);",
        "  box-shadow: inset 0 1px 0 var(--glass-edge), inset 0 0 0 .5px var(--glass-edge), 0 0 0 .5px var(--glass-rim), var(--glass-shadow); color: var(--glass-ink); font: 400 15px/1 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif; letter-spacing: -.01em; white-space: nowrap; user-select: none; -webkit-user-select: none;",
        "  translate: var(--x, 0) var(--y, 0); transform-origin: var(--ox, 50%) 100%; scale: .82; opacity: 0; visibility: hidden; transition: opacity 160ms var(--ease), scale 220ms var(--ease), visibility 0s linear 220ms; }",
        ".menu.is-below { transform-origin: var(--ox, 50%) 0; }",
        ".menu.is-open { scale: 1; opacity: 1; visibility: visible; transition: opacity 200ms var(--ease), scale var(--spring-dur) var(--spring), translate var(--spring-dur) var(--spring), width var(--spring-dur) var(--spring), visibility 0s; }",
        ".menu.is-placing, .menu.is-placing * { transition: none !important; }",
        ".menu.is-open.is-tracking { transition: opacity 200ms var(--ease), scale var(--spring-dur) var(--spring), width var(--spring-dur) var(--spring), visibility 0s; }",
        ".row { display: flex; align-items: center; width: max-content; height: 100%; }",
        ".blob { position: absolute; top: 5px; left: 0; width: var(--bw, 0); height: 34px; border-radius: 999px; background: var(--glass-blob); translate: var(--bx, 0) 0; opacity: 0; pointer-events: none; transition: translate 460ms var(--spring), width 460ms var(--spring), opacity 180ms var(--ease); }",
        ".blob.is-on { opacity: 1; } .blob.is-placing { transition: none; }",
        "button { position: relative; margin: 0; border: 0; background: none; color: inherit; font: inherit; cursor: default; -webkit-tap-highlight-color: transparent; }",
        ".btn { height: 34px; padding: 0 15px; border-radius: 999px; transition: scale 420ms var(--spring); }",
        ".btn:active { scale: .92; transition-duration: 120ms; }",
        "button:focus-visible { outline: 2px solid var(--tint); outline-offset: -2px; }",
        ".sep { flex: none; width: 1px; height: 18px; margin: 0 2px; background: var(--glass-sep); }",
        ".colors { display: flex; align-items: center; gap: 10px; padding: 0 12px 0 10px; }",
        ".dot { width: 20px; height: 20px; padding: 0; border-radius: 50%; background: var(--dot); box-shadow: inset 0 0 0 .5px rgba(0,0,0,.18), inset 0 1px 1px rgba(255,255,255,.45); transition: scale 460ms var(--spring), box-shadow 200ms var(--ease); }",
        ".dot:hover { scale: 1.15; } .dot:active { scale: .9; transition-duration: 120ms; }",
        ".dot.is-current { box-shadow: inset 0 0 0 .5px rgba(0,0,0,.18), 0 0 0 2px var(--glass-bg), 0 0 0 3.5px var(--dot); }",
        ".menu[data-mode='add'] .edit, .menu[data-mode='edit'] .add { display: none; }",
        "@media (prefers-reduced-motion: reduce) { *, *::after { transition: none !important; } }"
    ].join("\n");

    function buildUI() {
        host = document.createElement("div");
        host.className = "rph-host";
        host.setAttribute("aria-hidden", "false");
        root = host.attachShadow({ mode: "closed" });
        var style = document.createElement("style");
        style.textContent = UI_CSS;
        var ui = document.createElement("div");
        ui.className = "ui";
        ui.innerHTML =
            '<div class="handle is-start" aria-hidden="true"><i></i></div>' +
            '<div class="handle is-end" aria-hidden="true"><i></i></div>' +
            '<div class="menu" role="toolbar" aria-label="Selection" data-mode="add">' +
                '<span class="blob" aria-hidden="true"></span>' +
                '<div class="row">' +
                    '<button type="button" class="btn" data-act="copy">Copy</button>' +
                    '<span class="sep" aria-hidden="true"></span>' +
                    '<button type="button" class="btn add" data-act="hl">Highlight</button>' +
                    '<span class="edit colors">' + COLORS.map(function (c) {
                        return '<button type="button" class="dot" data-color="' + c + '" aria-label="' +
                            c.charAt(0).toUpperCase() + c.slice(1) + '" style="--dot: var(--hl-' + c + ')"></button>';
                    }).join("") + "</span>" +
                    '<span class="edit sep" aria-hidden="true"></span>' +
                    '<button type="button" class="btn edit" data-act="rm">Remove</button>' +
                "</div>" +
            "</div>";
        root.appendChild(style);
        root.appendChild(ui);
        hStart = ui.querySelector(".handle.is-start");
        hEnd = ui.querySelector(".handle.is-end");
        menu = ui.querySelector(".menu");
        row = ui.querySelector(".row");
        blob = ui.querySelector(".blob");
        copyBtn = ui.querySelector('[data-act="copy"]');
        // on <html>, not <body>: some apps replace the body
        html.appendChild(host);
        return ui;
    }

    var ui = null;
    var pointerDown = false, dragging = false, dismissed = false, raf = 0, trackTimer = 0;
    var lastPt = null, hovered = null;

    function isOurs(target) { return !!(target && target === host); }

    function currentRange() {
        var sel = window.getSelection();
        if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
        var r = sel.getRangeAt(0);
        var c = r.commonAncestorContainer;
        var ce = c.nodeType === 1 ? c : c.parentElement;
        if (!ce || ce === host || ce.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return null;
        return r;
    }
    function charRect(t, i) {
        var cr = document.createRange();
        cr.setStart(t, i);
        cr.setEnd(t, i + 1);
        var rs = cr.getClientRects();
        return rs.length ? rs[rs.length - 1] : null;
    }
    function edges(r) {
        var c = r.commonAncestorContainer;
        var nodes = textNodes(c.nodeType === 3 ? c.parentNode : c).filter(function (t) { return r.intersectsNode(t); });
        var first = null, last = null, i, j, t, lo, hi, rect;
        for (i = 0; i < nodes.length && !first; i++) {
            t = nodes[i];
            lo = t === r.startContainer ? r.startOffset : 0;
            hi = t === r.endContainer ? r.endOffset : t.length;
            for (j = lo; j < hi && !first; j++) {
                rect = charRect(t, j);
                if (rect && rect.width > 0 && rect.height > 0) first = rect;
                else if (!/\s/.test(t.data[j])) break;
            }
        }
        for (i = nodes.length - 1; i >= 0 && !last; i--) {
            t = nodes[i];
            lo = t === r.startContainer ? r.startOffset : 0;
            hi = t === r.endContainer ? r.endOffset : t.length;
            for (j = hi - 1; j >= lo && !last; j--) {
                rect = charRect(t, j);
                if (rect && rect.width > 0 && rect.height > 0) last = rect;
                else if (!/\s/.test(t.data[j])) break;
            }
        }
        return first && last ? { first: first, last: last } : null;
    }
    function placeHandle(h, x, y, height) {
        var fresh = !h.classList.contains("is-on");
        if (fresh) h.classList.add("is-placing");
        h.style.setProperty("--x", Math.round(x - 1) + "px");
        h.style.setProperty("--y", Math.round(y) + "px");
        h.style.setProperty("--h", Math.round(height) + "px");
        h.classList.add("is-on");
        if (fresh) { void h.offsetWidth; h.classList.remove("is-placing"); }
    }
    function hideHandles() { if (!ui) return; hStart.classList.remove("is-on"); hEnd.classList.remove("is-on"); }
    function hideMenu() {
        if (!ui) return;
        menu.classList.remove("is-open");
        html.classList.remove(PREFIX + "editing");
        hideBlob();
    }
    function hideAll() { hideHandles(); hideMenu(); }

    function selectionModel(r) {
        var nodes = textNodes(), text = joinText(nodes);
        var s = offsetOf(nodes, r.startContainer, r.startOffset);
        var e = offsetOf(nodes, r.endContainer, r.endOffset);
        while (s < e && /\s/.test(text[s])) s++;
        while (e > s && /\s/.test(text[e - 1])) e--;
        var list = readMarks(nodes);
        var hit = e > s ? list.filter(function (x) { return x.s <= s && x.e >= e; })[0] : null;
        return { s: s, e: e, text: text, list: list, hit: hit || null };
    }

    function moveBlob(b) {
        hovered = b;
        var fresh = !blob.classList.contains("is-on");
        if (fresh) blob.classList.add("is-placing");
        blob.style.setProperty("--bx", b.offsetLeft + "px");
        blob.style.setProperty("--bw", b.offsetWidth + "px");
        if (fresh) { void blob.offsetWidth; blob.classList.remove("is-placing"); }
        blob.classList.add("is-on");
    }
    function hideBlob() { hovered = null; if (blob) blob.classList.remove("is-on"); }

    function setMode(m) {
        var mode = m.hit ? "edit" : "add";
        menu.dataset.mode = mode;
        copyBtn.textContent = "Copy";
        root.querySelectorAll(".dot").forEach(function (d) {
            d.classList.toggle("is-current", !!m.hit && d.dataset.color === m.hit.c);
        });
    }
    function menuWidth() { return row.offsetWidth + 8; }
    function fitWidth() {
        menu.style.width = menuWidth() + "px";
        if (hovered) moveBlob(hovered);
    }

    function layout(kind) {
        if (!ui || !active()) return;
        var r = currentRange();
        var ed = r && edges(r);
        if (!ed) { hideAll(); return; }
        placeHandle(hStart, ed.first.left, ed.first.top, ed.first.height);
        placeHandle(hEnd, ed.last.right, ed.last.top, ed.last.height);

        if (pointerDown || dragging || dismissed) { hideMenu(); return; }
        var opening = !menu.classList.contains("is-open");
        if (kind === "full" || opening) setMode(selectionModel(r));
        var vw = window.innerWidth, vh = window.innerHeight;
        if (ed.last.bottom < 0 || ed.first.top > vh) { hideMenu(); return; }

        var box = r.getBoundingClientRect();
        var mw = menuWidth(), mh = menu.offsetHeight, gap = 18;
        var cx = (Math.max(box.left, 0) + Math.min(box.right, vw)) / 2;
        var x = Math.min(Math.max(cx - mw / 2, 8), vw - mw - 8);
        var y = ed.first.top - mh - gap, below = false;
        if (y < 8) { y = ed.last.bottom + gap; below = true; }
        y = Math.min(Math.max(y, 8), vh - mh - 8);

        if (opening) menu.classList.add("is-placing");
        else if (kind === "track") menu.classList.add("is-tracking");
        menu.style.setProperty("--x", Math.round(x) + "px");
        menu.style.setProperty("--y", Math.round(y) + "px");
        menu.style.setProperty("--ox", Math.round(Math.min(Math.max(cx - x, 16), mw - 16)) + "px");
        menu.classList.toggle("is-below", below);
        fitWidth();
        if (opening) {
            void menu.offsetWidth;
            menu.classList.remove("is-placing");
        }
        menu.classList.add("is-open");
        html.classList.toggle(PREFIX + "editing", menu.dataset.mode === "edit");
    }
    function schedule(kind) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(function () { layout(kind); });
    }

    function caretAt(x, y) {
        var c = null;
        if (document.caretPositionFromPoint) {
            var p = document.caretPositionFromPoint(x, y);
            if (p && p.offsetNode) c = { node: p.offsetNode, offset: p.offset };
        } else if (document.caretRangeFromPoint) {
            var r = document.caretRangeFromPoint(x, y);
            if (r) c = { node: r.startContainer, offset: r.startOffset };
        }
        if (!c) return null;
        var ce = c.node.nodeType === 1 ? c.node : c.node.parentElement;
        return ce && !ce.closest(EXCLUDE) && ce !== document.body && ce !== html ? c : null;
    }
    function compare(a, b) {
        var r = document.createRange();
        r.setStart(b.node, b.offset);
        return r.comparePoint(a.node, a.offset);
    }
    // while drag-selecting over a gap the browser can snap the selection to the
    // whole page; pull it back to the text under the pointer
    function stabilize() {
        if (!pointerDown || !lastPt) return;
        var sel = window.getSelection();
        if (!sel.rangeCount || !sel.focusNode) return;
        var fn = sel.focusNode, fe = fn.nodeType === 1 ? fn : fn.parentElement;
        var bad = !fe || fe === document.body || fe === html || fe === host;
        if (!bad && fn.nodeType === 3) {
            var fr = document.createRange();
            fr.setStart(fn, sel.focusOffset);
            var rect = fr.getBoundingClientRect();
            bad = rect.height > 0 && Math.abs(rect.top + rect.height / 2 - lastPt.y) > Math.max(160, window.innerHeight / 3);
        }
        if (!bad) return;
        var c = caretAt(lastPt.x, lastPt.y);
        if (c) { try { sel.extend(c.node, c.offset); } catch (err) { /* ignore */ } }
    }

    function selectHighlight(mark) {
        var nodes = textNodes();
        var at = offsetOf(nodes, mark, 0);
        var hit = readMarks(nodes).filter(function (x) { return x.s <= at && x.e > at; })[0];
        if (!hit) return;
        var a = pointAt(nodes, hit.s, false), b = pointAt(nodes, hit.e, true);
        if (a && b) window.getSelection().setBaseAndExtent(a.node, a.offset, b.node, b.offset);
    }
    function marksOf(v) { return document.querySelectorAll('mark.rph-hl[data-rph-v="' + v + '"]'); }

    function copySelection() {
        var text = window.getSelection().toString();
        function legacy() {
            try { return document.execCommand("copy") ? Promise.resolve() : Promise.reject(); }
            catch (err) { return Promise.reject(err); }
        }
        if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(legacy);
        return legacy();
    }
    function close() { dismissed = true; hideMenu(); }

    function onMenuClick(e) {
        var b = e.target.closest("button");
        if (!b) return;
        var act = b.dataset.act, color = b.dataset.color;
        var r = currentRange();
        if (!r) return;

        if (act === "copy") {
            copySelection().then(function () {
                copyBtn.textContent = "Copied";
                fitWidth();
                setTimeout(close, 700);
            }, close);
            return;
        }
        var m = selectionModel(r);
        if (m.e <= m.s) return;

        if (act === "hl") {
            var h = { s: m.s, e: m.e, c: lastColor(), v: newSeed() };
            var list = addTo(m.list, h);
            window.getSelection().removeAllRanges();
            hideAll();
            render(list);
            save(list, m.text);
            marksOf(h.v).forEach(function (mk, i) {
                mk.style.animationDelay = i * 70 + "ms";
                mk.classList.add("rph-drawing");
                mk.addEventListener("animationend", function () {
                    mk.classList.remove("rph-drawing");
                    mk.style.animationDelay = "";
                }, { once: true });
            });
            return;
        }
        if (color && m.hit) {
            m.hit.c = color;
            state.color = color;
            sSet({ color: color });
            marksOf(m.hit.v).forEach(function (mk) {
                mk.dataset.rphC = color;
                mk.style.backgroundImage = strokeImages(color, m.hit.v);
            });
            save(m.list, m.text);
            setMode(m);
            return;
        }
        if (act === "rm" && m.hit) {
            var rest = subtract(m.list, m.hit.s, m.hit.e);
            window.getSelection().removeAllRanges();
            hideAll();
            save(rest, m.text);
            marksOf(m.hit.v).forEach(function (mk) { mk.classList.add("rph-erasing"); });
            setTimeout(function () { render(rest); }, 340);
        }
    }

    function startHandleDrag(h, e) {
        if (e.button !== 0) return;
        var r = currentRange();
        if (!r) return;
        e.preventDefault();
        e.stopPropagation();
        var isStart = h === hStart;
        var fixed = isStart ? { node: r.endContainer, offset: r.endOffset } : { node: r.startContainer, offset: r.startOffset };
        var hr = h.getBoundingClientRect();
        var dx = hr.left + 1 - e.clientX, dy = hr.top + hr.height / 2 - e.clientY;
        var sel = window.getSelection();
        dragging = true;
        html.classList.add(PREFIX + "dragging");
        ui.classList.add("is-dragging");
        host.classList.add("is-passive");
        hideMenu();
        function move(ev) {
            var c = caretAt(ev.clientX + dx, ev.clientY + dy);
            if (!c) return;
            var cmp = compare(c, fixed);
            if (isStart ? cmp >= 0 : cmp <= 0) return;
            if (isStart) sel.setBaseAndExtent(c.node, c.offset, fixed.node, fixed.offset);
            else sel.setBaseAndExtent(fixed.node, fixed.offset, c.node, c.offset);
        }
        function up() {
            window.removeEventListener("pointermove", move, true);
            window.removeEventListener("pointerup", up, true);
            window.removeEventListener("pointercancel", up, true);
            dragging = false;
            html.classList.remove(PREFIX + "dragging");
            ui.classList.remove("is-dragging");
            host.classList.remove("is-passive");
            schedule("full");
        }
        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", up, true);
        window.addEventListener("pointercancel", up, true);
    }

    function wireUI() {
        ui = buildUI();
        ui.classList.toggle("is-dark", dark);
        row.addEventListener("pointerover", function (e) {
            var b = e.target.closest(".btn");
            if (b) moveBlob(b); else hideBlob();
        });
        menu.addEventListener("pointerleave", hideBlob);
        // keep the page selection when pressing the menu
        menu.addEventListener("pointerdown", function (e) { e.preventDefault(); e.stopPropagation(); });
        menu.addEventListener("mousedown", function (e) { e.preventDefault(); e.stopPropagation(); });
        menu.addEventListener("click", onMenuClick);
        [hStart, hEnd].forEach(function (h) {
            h.firstChild.addEventListener("pointerdown", function (e) { startHandleDrag(h, e); });
        });

        document.addEventListener("selectionchange", function () {
            if (!active()) return;
            if (!dragging) dismissed = false;
            if (pointerDown) stabilize();
            schedule("full");
        });
        document.addEventListener("pointerdown", function (e) {
            if (!active() || e.button !== 0 || isOurs(e.target)) return;
            pointerDown = true;
            lastPt = { x: e.clientX, y: e.clientY };
            // the overlay must never be under the pointer while the browser selects
            host.classList.add("is-passive");
            hideMenu();
        }, true);
        document.addEventListener("pointermove", function (e) {
            if (pointerDown) lastPt = { x: e.clientX, y: e.clientY };
        }, { passive: true, capture: true });
        document.addEventListener("pointerup", function (e) {
            if (!pointerDown) return;
            pointerDown = false;
            host.classList.remove("is-passive");
            var target = e.target;
            setTimeout(function () {
                var sel = window.getSelection();
                var mark = target && target.closest && target.closest("mark.rph-hl");
                if (sel && sel.isCollapsed && mark && !target.closest("a, button, label")) selectHighlight(mark);
                else schedule("full");
            }, 0);
        }, true);
        window.addEventListener("pointercancel", function () { pointerDown = false; host.classList.remove("is-passive"); });
        window.addEventListener("scroll", function () {
            if (!active()) return;
            ui.classList.add("is-scrolling");
            clearTimeout(trackTimer);
            trackTimer = setTimeout(function () {
                ui.classList.remove("is-scrolling");
                menu.classList.remove("is-tracking");
            }, 160);
            schedule("track");
        }, { passive: true, capture: true });
        window.addEventListener("resize", function () { schedule("track"); });
        document.addEventListener("keydown", function (e) {
            if (e.key === "Escape" && menu.classList.contains("is-open")) {
                window.getSelection().removeAllRanges();
                hideAll();
            }
        });
    }

    /* ---------- on / off ---------- */
    function applyActive() {
        var on = active();
        html.classList.toggle(PREFIX + "on", on);
        if (host) host.style.display = on ? "" : "none";
        if (!on) { hideAll(); unwrapAll(); }
        else if (!document.querySelector("mark.rph-hl")) restore();
    }

    /* ---------- popup messages: count / clear ---------- */
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
            if (!msg || msg.from !== "rph-popup") return;
            if (msg.type === "count") reply({ count: readMarks(textNodes()).length, saved: saved ? saved.length : 0 });
            if (msg.type === "clear") {
                hideAll();
                document.querySelectorAll("mark.rph-hl").forEach(function (m) { m.classList.add("rph-erasing"); });
                setTimeout(unwrapAll, 340);
                saved = [];
                sRemove(PAGE_KEY);
                reply({ count: 0 });
            }
        });
    }
    if (store && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener(function (ch, area) {
            if (area !== "local") return;
            if (ch.enabled) state.enabled = ch.enabled.newValue !== false;
            if (ch.offSites) state.siteOff = (ch.offSites.newValue || []).indexOf(location.hostname) >= 0;
            if (ch.color) state.color = ch.color.newValue;
            if (ch[PAGE_KEY]) saved = ch[PAGE_KEY].newValue ? ch[PAGE_KEY].newValue.list : [];
            if (ch.enabled || ch.offSites) applyActive();
        });
    }

    /* ---------- start ---------- */
    function start() {
        sGet(["enabled", "offSites", "color", PAGE_KEY]).then(function (v) {
            state.enabled = v.enabled !== false;
            state.siteOff = (v.offSites || []).indexOf(location.hostname) >= 0;
            state.color = v.color || "yellow";
            saved = v[PAGE_KEY] ? v[PAGE_KEY].list : null;
            checkDark();
            if (fine) wireUI();
            applyActive();
            // pages that build their text after load (most apps) get a second try
            if (saved && saved.length && active() && !document.querySelector("mark.rph-hl")) {
                setTimeout(function () { if (!document.querySelector("mark.rph-hl")) restore(); }, 1500);
            }
            // light/dark can change (site theme toggles, OS setting)
            new MutationObserver(function () {
                checkDark();
                if (ui) ui.classList.toggle("is-dark", dark);
            }).observe(html, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
        });
    }
    if (document.body) start();
    else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
