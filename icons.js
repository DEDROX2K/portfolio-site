// icons.js — the icon packs page: animation strips, browsing by category at huge sizes, and the one-icon viewer.
(function () {
    "use strict";

    var SMALL = { pixel: [14, 21, 28, 42], cove: [16, 20, 32, 40] };
    var CELLS = { pixel: 7, cove: 24 };
    var toastTimer;

    // the viewer is a modal dialog, which covers the page's toast, so it has its own
    function toast(msg) {
        var el = view.querySelector("[data-toast]");
        el.textContent = msg;
        el.classList.add("is-on");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.classList.remove("is-on"); }, 1800);
    }

    function svg(box, body, size) {
        var side = size || box.split(" ")[2];
        return '<svg xmlns="http://www.w3.org/2000/svg" width="' + side + '" height="' + side + '" viewBox="' + box + '" fill="currentColor" aria-hidden="true">' + body + '</svg>';
    }

    var cache = {};
    function load(name) {
        return cache[name] || (cache[name] = fetch("data/icons-" + name + ".json").then(function (r) {
            if (!r.ok) throw new Error(r.status);
            return r.json();
        }).catch(function (e) { delete cache[name]; throw e; }));
    }

    // the icon data is large, so wait until a section is nearly on screen
    function whenNear(el, run) {
        new IntersectionObserver(function (entries, io) {
            if (entries[0].isIntersecting) { io.disconnect(); run(); }
        }, { rootMargin: "600px" }).observe(el);
    }

    /* ---------- Animation strips ---------- */
    document.querySelectorAll("[data-motion-strip]").forEach(function (strip) {
        var pack = strip.closest("[data-pack]").dataset.pack;
        whenNear(strip, function () {
            load(pack).then(function (d) {
                strip.innerHTML = d.animated.map(function (a) {
                    return '<figure title="' + a[0] + '">' + svg(a[2], a[1]) + '</figure>';
                }).join("");
            });
        });
    });

    /* ---------- Browse ---------- */
    var section = document.getElementById("browse"), view = document.querySelector("[data-view]");
    function $(sel, root) { return (root || section).querySelector(sel); }
    var grid = $("[data-grid]"), search = $("[data-search]"), count = $("[data-count]"), more = $("[data-more]"),
        cats = $("[data-cats]"), versions = $("[data-versions]"), stage = $("[data-stage]", view), guides = $("[data-guides]", view);

    var state = { pack: "pixel", version: "line", size: 112, cat: "", limit: 0 };
    var data = null, small = null, found = [], at = 0, started = false, request = 0;

    function press(group, value) {
        group.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.value === String(value)); });
    }

    // how many tiles to add at a time: fewer when they are huge
    function batch() { return state.size > 200 ? 24 : state.size > 100 ? 60 : 160; }

    function sticker() { return state.pack === "cove" && state.version === "sticker"; }

    function refresh() {
        var mine = ++request;
        started = true;
        // shown: what is drawn huge. exported: the drawing that Copy and Download give out.
        var exported = sticker() ? "cove-sticker" : state.pack;
        var shown = state.pack === "cove" && !sticker() ? "cove-large" : exported;
        count.textContent = "Loading icons";
        Promise.all([load(shown), load(exported), load(state.pack)]).then(function (all) {
            if (mine !== request) return;
            data = { box: all[0].box, icons: all[0].icons, cats: all[2].cats };
            small = { box: all[1].box, byName: {} };
            all[1].icons.forEach(function (i) { small.byName[i[0]] = i; });
            chips();
            draw(true);
        }).catch(function () {
            count.textContent = "The icons didn't load. Reload the page, or download the pack.";
        });
    }

    function chips() {
        var totals = {}, order = [];
        data.icons.forEach(function (i) {
            var c = data.cats[i[0]];
            if (!totals[c]) { totals[c] = 0; order.push(c); }
            totals[c]++;
        });
        order.sort();
        if (state.cat && !totals[state.cat]) state.cat = "";
        cats.innerHTML = [""].concat(order).map(function (c) {
            return '<button type="button" data-value="' + c + '" aria-pressed="' + (c === state.cat) + '">' +
                (c ? c.charAt(0).toUpperCase() + c.slice(1) : "All") + "<span>" + (c ? totals[c] : data.icons.length) + "</span></button>";
        }).join("");
    }

    function tile(i, n) {
        return '<button type="button" data-at="' + n + '" title="' + i[0] + '" aria-label="Open ' + i[0] + '">' +
            svg(i[2] || data.box, i[1]) + "<span>" + i[0] + "</span></button>";
    }

    function draw(reset) {
        var q = search.value.trim().toLowerCase().replace(/\s+/g, "-");
        if (reset) state.limit = batch();
        found = data.icons.filter(function (i) {
            return (!state.cat || data.cats[i[0]] === state.cat) && i[0].indexOf(q) > -1;
        });
        grid.style.setProperty("--s", state.size + "px");
        grid.classList.toggle("is-small", state.size < 100);
        grid.innerHTML = found.slice(0, state.limit).map(tile).join("");
        count.textContent = found.length ? found.length + " icons at " + state.size + " px" : "No icon matches";
        more.hidden = found.length <= state.limit;
        more.textContent = "Show more (" + (found.length - state.limit) + " left)";
    }

    function setPack(pack) {
        if (pack === state.pack && started) return;
        state.pack = pack;
        state.cat = "";
        section.dataset.pack = pack;
        versions.hidden = pack !== "cove";
        press($("[data-packs]"), pack);
        data = null;
        grid.innerHTML = cats.innerHTML = "";
        more.hidden = true;
        refresh();
    }

    function onPick(group, run) {
        group.addEventListener("click", function (e) {
            var b = e.target.closest("button");
            if (!b) return;
            press(group, b.dataset.value);
            run(b.dataset.value);
        });
    }

    onPick($("[data-packs]"), setPack);
    onPick(versions, function (v) { state.version = v; refresh(); });
    onPick($("[data-sizes]"), function (v) { state.size = +v; if (data) draw(true); });
    onPick(cats, function (v) { state.cat = v; draw(true); });
    search.addEventListener("input", function () { if (data) draw(true); });
    more.addEventListener("click", function () { state.limit += batch(); draw(false); });
    document.querySelectorAll("[data-open-pack]").forEach(function (a) {
        a.addEventListener("click", function () { setPack(a.dataset.openPack); });
    });
    whenNear(section, function () { if (!started) refresh(); });

    /* ---------- One icon, huge ---------- */
    function exported() { return small.byName[found[at][0]]; }
    function file() {
        var i = exported();
        return svg(i[2] || small.box, i[1]).replace(' aria-hidden="true"', "");
    }

    function show() {
        var i = found[at], name = i[0], e = exported();
        $("[data-view-name]", view).textContent = name;
        $("[data-view-meta]", view).textContent = (state.pack === "cove" ? "Cove Icons" : "Pixel Icons") + " · " + data.cats[name] + " · " + (at + 1) + " of " + found.length;
        view.dataset.pack = state.pack;
        stage.style.setProperty("--cells", CELLS[state.pack]);
        stage.classList.toggle("is-sticker", sticker());
        stage.classList.toggle("has-guides", guides.getAttribute("aria-pressed") === "true");
        stage.innerHTML = svg(i[2] || data.box, i[1]);
        $("[data-scale]", view).innerHTML = SMALL[state.pack].map(function (s) {
            return "<figure>" + svg(e[2] || small.box, e[1], s) + "<figcaption>" + s + "</figcaption></figure>";
        }).join("");
    }

    function step(by) { at = (at + by + found.length) % found.length; show(); }

    grid.addEventListener("click", function (e) {
        var b = e.target.closest("button");
        if (!b) return;
        at = +b.dataset.at;
        show();
        view.showModal();
    });
    $("[data-close]", view).addEventListener("click", function () { view.close(); });
    view.addEventListener("click", function (e) { if (e.target === view) view.close(); });
    $("[data-prev]", view).addEventListener("click", function () { step(-1); });
    $("[data-next]", view).addEventListener("click", function () { step(1); });
    view.addEventListener("keydown", function (e) {
        if (e.key === "ArrowLeft") step(-1);
        else if (e.key === "ArrowRight") step(1);
    });
    guides.addEventListener("click", function () {
        guides.setAttribute("aria-pressed", guides.getAttribute("aria-pressed") !== "true");
        show();
    });
    $("[data-copy]", view).addEventListener("click", function () {
        var name = found[at][0];
        navigator.clipboard.writeText(file()).then(
            function () { toast("Copied " + name); },
            function () { toast("Couldn't copy. Use Download SVG."); });
    });
    $("[data-save]", view).addEventListener("click", function () {
        var a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([file()], { type: "image/svg+xml" }));
        a.download = found[at][0] + ".svg";
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });
})();
