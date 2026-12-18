/* Toolbar popup: switch Highlighter off everywhere or on one site, and clear a page. */
(function () {
    var $ = function (id) { return document.getElementById(id); };
    var enabled = $("enabled"), siteOn = $("site-on"), siteRow = $("site-row");
    var count = $("count"), clear = $("clear");
    var tab = null, host = "";

    function talk(type) {
        return new Promise(function (res) {
            if (!tab) return res(null);
            chrome.tabs.sendMessage(tab.id, { from: "rph-popup", type: type }, function (r) {
                void chrome.runtime.lastError; // no content script on this page
                res(r || null);
            });
        });
    }
    function showCount(r) {
        if (!r) {
            count.textContent = "Highlighter can't run on this page.";
            clear.hidden = true;
            return;
        }
        var n = Math.max(r.count, r.saved);
        count.textContent = n ? n + (n === 1 ? " highlight on this page" : " highlights on this page") : "No highlights on this page yet.";
        clear.hidden = !n;
    }

    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        tab = tabs && tabs[0];
        try { host = tab && tab.url ? new URL(tab.url).hostname : ""; } catch (e) { host = ""; }
        $("site").textContent = host || "this site";
        if (!host) siteRow.hidden = true;

        chrome.storage.local.get(["enabled", "offSites"], function (v) {
            var off = v.offSites || [];
            enabled.checked = v.enabled !== false;
            siteOn.checked = off.indexOf(host) < 0;
            siteRow.classList.toggle("is-disabled", !enabled.checked);
        });
        talk("count").then(showCount);
    });

    enabled.addEventListener("change", function () {
        chrome.storage.local.set({ enabled: enabled.checked });
        siteRow.classList.toggle("is-disabled", !enabled.checked);
    });
    siteOn.addEventListener("change", function () {
        chrome.storage.local.get(["offSites"], function (v) {
            var off = (v.offSites || []).filter(function (h) { return h !== host; });
            if (!siteOn.checked) off.push(host);
            chrome.storage.local.set({ offSites: off });
        });
    });
    clear.addEventListener("click", function () {
        talk("clear").then(function () { showCount({ count: 0, saved: 0 }); });
    });
})();
