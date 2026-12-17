// ==UserScript==
// @name         vGOD HELP YOU
// @namespace    http://tampermonkey.net/
// @version      2026-12-17
// @description  Tribal Wars Exchange Rate Monitor
// @author       You
// @match        https://*.tribalwars.net/game.php?village=*&screen=market&mode=exchange*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=tribalwars.net
// @grant        GM_xmlhttpRequest
// @connect      ntfy.sh
// ==/UserScript==

(function ($) {
    "use strict";

    // ==========================================
    // CONFIGURATION
    // ==========================================

    const STORAGE_KEY = "tw_trading_monitor_v1";

    // Replace with your own unique ntfy topic
    const NTFY_TOPIC = "MUTHER-DUCKER-OLIVER-HAS-YOUR-TUCKER";

    const CHECK_INTERVAL = 1000;
    const NOTIFY_INTERVAL = 30000;

    const RESOURCES = ["wood", "stone", "iron"];

    const DEFAULT_SETTINGS = {
        enabled: true,
        wood: { sellBelow: 1000, buyAbove: 1200 },
        stone: { sellBelow: 1000, buyAbove: 1200 },
        iron: { sellBelow: 1000, buyAbove: 1200 },
        position: null
    };

    // ==========================================
    // CLEAN UP PREVIOUS INSTANCE
    // ==========================================

    if (window.__twTradingMonitor) {
        clearInterval(window.__twTradingMonitor.timer);
        $("#tw-trading-monitor").remove();
    }

    // ==========================================
    // LOAD SETTINGS
    // ==========================================

    function loadSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));

            if (!saved) return structuredClone(DEFAULT_SETTINGS);

            const result = {
                ...DEFAULT_SETTINGS,
                ...saved
            };

            RESOURCES.forEach(resource => {
                result[resource] = {
                    ...DEFAULT_SETTINGS[resource],
                    ...(saved[resource] || {})
                };
            });

            return result;
        } catch (e) {
            return structuredClone(DEFAULT_SETTINGS);
        }
    }

    let settings = loadSettings();

    function saveSettings() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    }

    // ==========================================
    // MONITORING STATE
    // ==========================================

    let previous = {
        wood: null,
        stone: null,
        iron: null
    };

    let lastNotified = {
        wood: { sell: 0, buy: 0 },
        stone: { sell: 0, buy: 0 },
        iron: { sell: 0, buy: 0 }
    };

    // ==========================================
    // READ EXCHANGE RATES
    // ==========================================

    function getRate(resource) {
        const text = $(
            "#premium_exchange_rate_" + resource + " div"
        ).first().text().replace(/,/g, "").trim();

        const value = parseFloat(text);

        return Number.isFinite(value) ? value : null;
    }

    // ==========================================
    // NOTIFICATION SYSTEM
    // ==========================================

    function sendNotification(messages) {

        if (!messages || !messages.length) return;

        const message =
            "TRIBAL WARS - EXCHANGE RATE ALERT\n\n" +
            messages.join("\n\n");

        const endpoint =
            "https://ntfy.sh/" + encodeURIComponent(NTFY_TOPIC);

        // METHOD 1: Tampermonkey
        if (typeof GM_xmlhttpRequest === "function") {

            GM_xmlhttpRequest({
                method: "POST",
                url: endpoint,

                headers: {
                    "Content-Type": "text/plain; charset=utf-8",
                    "Title": "Tribal Wars Trading Alert",
                    "Priority": "high"
                },

                data: message,
                timeout: 15000,

                onload: function (response) {
                    if (response.status >= 200 && response.status < 300) {
                        console.log(
                            "ntfy notification delivered (Tampermonkey):",
                            response.status
                        );

                        $("#tw-monitor-last-alert").text(
                            "Notification delivered: " +
                            new Date().toLocaleTimeString()
                        );
                    } else {
                        console.error(
                            "ntfy rejected notification:",
                            response.status,
                            response.responseText
                        );

                        $("#tw-monitor-last-alert").text(
                            "Notification failed: HTTP " + response.status
                        );
                    }
                },

                onerror: function (error) {
                    console.error(
                        "ntfy request failed (Tampermonkey):",
                        error
                    );

                    $("#tw-monitor-last-alert").text(
                        "Notification request failed"
                    );
                },

                ontimeout: function () {
                    console.error(
                        "ntfy request timed out (Tampermonkey)"
                    );

                    $("#tw-monitor-last-alert").text(
                        "Notification timed out"
                    );
                }
            });

            return;
        }

        // METHOD 2: Tribal Wars built-in JS box / ordinary browser JavaScript
        const browserEndpoint = endpoint +
            "?title=" + encodeURIComponent("Tribal Wars Trading Alert") +
            "&priority=4";

        if (navigator.sendBeacon) {
            try {
                const payload = new Blob(
                    [message],
                    { type: "text/plain;charset=UTF-8" }
                );

                const queued = navigator.sendBeacon(
                    browserEndpoint,
                    payload
                );

                if (queued) {
                    console.log(
                        "ntfy notification queued (built-in/browser mode)."
                    );

                    $("#tw-monitor-last-alert").text(
                        "Notification queued: " +
                        new Date().toLocaleTimeString()
                    );

                    return;
                }
            } catch (error) {
                console.warn(
                    "sendBeacon unavailable; trying fetch:",
                    error
                );
            }
        }

        // Fallback: fetch
        fetch(browserEndpoint, {
            method: "POST",
            mode: "cors",
            headers: {
                "Content-Type": "text/plain;charset=UTF-8"
            },
            body: message,
            keepalive: true
        })
        .then(function (response) {
            if (!response.ok) {
                throw new Error("HTTP " + response.status);
            }

            console.log(
                "ntfy notification delivered (browser mode):",
                response.status
            );

            $("#tw-monitor-last-alert").text(
                "Notification delivered: " +
                new Date().toLocaleTimeString()
            );
        })
        .catch(function (error) {
            console.error(
                "Browser notification request failed. " +
                "The game page may block cross-origin requests:",
                error
            );

            $("#tw-monitor-last-alert").text(
                "Browser notification failed — check console/CORS"
            );
        });
    }

    // ==========================================
    // MAIN MONITOR
    // ==========================================

    function checkRates() {

        if (!settings.enabled) return;

        const now = Date.now();
        const notifications = [];

        RESOURCES.forEach(resource => {

            const current = getRate(resource);

            if (current === null) return;

            const config = settings[resource];

            const sellTarget = Number(config.sellBelow);
            const buyTarget = Number(config.buyAbove);

            if (
                !Number.isFinite(sellTarget) ||
                !Number.isFinite(buyTarget) ||
                sellTarget < 0 ||
                buyTarget <= sellTarget
            ) {
                previous[resource] = current;
                return;
            }

            const previousRate = previous[resource];

            const isSellOpportunity = current < sellTarget;
            const isBuyOpportunity = current > buyTarget;

            // SELL
            if (isSellOpportunity) {

                if (
                    now - lastNotified[resource].sell >=
                    NOTIFY_INTERVAL
                ) {
                    notifications.push(
                        "🟢 SELL - " + resource.toUpperCase() +
                        "\nCurrent rate: " + current +
                        "\nSell threshold: " + sellTarget
                    );

                    lastNotified[resource].sell = now;
                }

            } else {
                lastNotified[resource].sell = 0;
            }

            // BUY
            if (isBuyOpportunity) {

                if (
                    now - lastNotified[resource].buy >=
                    NOTIFY_INTERVAL
                ) {
                    notifications.push(
                        "🔵 BUY - " + resource.toUpperCase() +
                        "\nCurrent rate: " + current +
                        "\nBuy threshold: " + buyTarget
                    );

                    lastNotified[resource].buy = now;
                }

            } else {
                lastNotified[resource].buy = 0;
            }

            previous[resource] = current;
        });

        if (notifications.length > 0) {
            sendNotification(notifications);

            $("#tw-monitor-last-alert").text(
                "Last alert: " + new Date().toLocaleTimeString()
            );
        }

        updateLiveRates();
    }

    // ==========================================
    // UI
    // ==========================================

    const panel = $(`
        <div id="tw-trading-monitor">

            <div id="tw-monitor-header">
                <strong>⚖ Exchange Rate Monitor</strong>
                <span id="tw-monitor-status">● ACTIVE</span>
            </div>

            <div id="tw-monitor-content">

                <div class="tw-monitor-section">
                    <div class="tw-monitor-section-title">
                        🟢 SELL - Rate drops below
                    </div>

                    <label>Wood
                        <input type="number" step="any"
                            id="tw-wood-sell">
                    </label>

                    <label>Stone
                        <input type="number" step="any"
                            id="tw-stone-sell">
                    </label>

                    <label>Iron
                        <input type="number" step="any"
                            id="tw-iron-sell">
                    </label>
                </div>

                <div class="tw-monitor-section">
                    <div class="tw-monitor-section-title">
                        🔵 BUY - Rate rises above
                    </div>

                    <label>Wood
                        <input type="number" step="any"
                            id="tw-wood-buy">
                    </label>

                    <label>Stone
                        <input type="number" step="any"
                            id="tw-stone-buy">
                    </label>

                    <label>Iron
                        <input type="number" step="any"
                            id="tw-iron-buy">
                    </label>
                </div>

                <div id="tw-monitor-rates">
                    <strong>Current exchange rates</strong>
                    <div id="tw-rate-wood">Wood: --</div>
                    <div id="tw-rate-stone">Stone: --</div>
                    <div id="tw-rate-iron">Iron: --</div>
                </div>

                <div id="tw-monitor-warning"></div>

                <button id="tw-monitor-toggle">
                    Pause monitoring
                </button>

                <button id="tw-monitor-test">
                    Test phone notification
                </button>

                <div id="tw-monitor-last-alert">
                    No alerts sent yet
                </div>

                <div id="tw-monitor-interval">
                    Checking every 1 second | Alerts every 1 minute
                </div>

            </div>
        </div>
    `);

    // ==========================================
    // CSS
    // ==========================================

    $("<style>").text(`

        #tw-trading-monitor {
            position: fixed;
            top: 100px;
            right: 20px;
            width: 260px;
            z-index: 999999;
            background: #f4e4c3;
            color: #3d2915;
            border: 2px solid #795c36;
            border-radius: 5px;
            box-shadow: 0 4px 15px #0006;
            font: 13px Arial, sans-serif;
        }

        #tw-monitor-header {
            background: #795c36;
            color: white;
            padding: 11px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            cursor: move;
            user-select: none;
        }

        #tw-monitor-status {
            font-size: 10px;
            color: #9cff9c;
        }

        #tw-monitor-content {
            padding: 12px;
        }

        .tw-monitor-section {
            margin-bottom: 14px;
            padding-bottom: 10px;
            border-bottom: 1px solid #c8b18e;
        }

        .tw-monitor-section-title {
            font-weight: bold;
            margin-bottom: 9px;
        }

        #tw-trading-monitor label {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin: 7px 0;
        }

        #tw-trading-monitor input {
            width: 105px;
            padding: 5px;
            box-sizing: border-box;
            border: 1px solid #9b805d;
            border-radius: 3px;
            background: white;
            color: #333;
        }

        #tw-monitor-rates {
            background: #e9d5ae;
            padding: 9px;
            border-radius: 4px;
            margin-bottom: 10px;
            line-height: 1.8;
        }

        #tw-monitor-warning {
            color: #a00000;
            font-size: 11px;
            margin-bottom: 5px;
        }

        #tw-trading-monitor button {
            width: 100%;
            padding: 9px;
            margin-top: 6px;
            cursor: pointer;
            border: 1px solid #795c36;
            border-radius: 3px;
            background: #795c36;
            color: white;
        }

        #tw-trading-monitor button:hover {
            background: #604525;
        }

        #tw-monitor-last-alert {
            margin-top: 10px;
            font-size: 10px;
            text-align: center;
        }

        #tw-monitor-interval {
            margin-top: 7px;
            font-size: 10px;
            text-align: center;
            color: #765c3e;
        }

    `).appendTo("head");

    $("body").append(panel);

    // ==========================================
    // POPULATE INPUTS
    // ==========================================

    RESOURCES.forEach(resource => {

        $("#tw-" + resource + "-sell")
            .val(settings[resource].sellBelow);

        $("#tw-" + resource + "-buy")
            .val(settings[resource].buyAbove);

    });

    // ==========================================
    // INPUT CHANGES / SAVE SETTINGS
    // ==========================================

    $("#tw-trading-monitor input").on("input change", function () {

        const parts = this.id.match(
            /^tw-(wood|stone|iron)-(sell|buy)$/
        );

        if (!parts) return;

        const resource = parts[1];
        const type = parts[2];

        const value = this.value.trim();

        settings[resource][
            type === "sell" ? "sellBelow" : "buyAbove"
        ] = value === "" ? null : Number(value);

        saveSettings();
        validateSettings();
    });

    // ==========================================
    // VALIDATE THRESHOLDS
    // ==========================================

    function validateSettings() {

        const warnings = [];

        RESOURCES.forEach(resource => {

            const sell = Number(settings[resource].sellBelow);
            const buy = Number(settings[resource].buyAbove);

            if (
                settings[resource].sellBelow === null ||
                settings[resource].buyAbove === null ||
                !Number.isFinite(sell) ||
                !Number.isFinite(buy) ||
                sell < 0 ||
                buy <= sell
            ) {
                warnings.push(
                    resource.toUpperCase() +
                    ": Buy threshold must be higher than sell threshold."
                );
            }
        });

        $("#tw-monitor-warning").text(warnings.join(" "));

        return warnings.length === 0;
    }

    // ==========================================
    // LIVE RATE DISPLAY
    // ==========================================

    function updateLiveRates() {

        RESOURCES.forEach(resource => {

            const rate = getRate(resource);

            $("#tw-rate-" + resource).text(
                resource.charAt(0).toUpperCase() +
                resource.slice(1) + ": " +
                (rate === null ? "--" : rate)
            );

        });
    }

    // ==========================================
    // ENABLE / PAUSE
    // ==========================================

    function updateStatus() {

        $("#tw-monitor-status").text(
            settings.enabled ? "● ACTIVE" : "● PAUSED"
        );

        $("#tw-monitor-status").css(
            "color",
            settings.enabled ? "#9cff9c" : "#ffaaaa"
        );

        $("#tw-monitor-toggle").text(
            settings.enabled
                ? "Pause monitoring"
                : "Resume monitoring"
        );

        saveSettings();
    }

    $("#tw-monitor-toggle").on("click", function () {

        settings.enabled = !settings.enabled;
        updateStatus();

    });

    // ==========================================
    // TEST NOTIFICATION
    // ==========================================

    $("#tw-monitor-test").on("click", function () {

        sendNotification([
            "TEST NOTIFICATION",
            "Your Tribal Wars Exchange Rate Monitor is working!"
        ]);

    });

    // ==========================================
    // DRAGGABLE PANEL
    // ==========================================

    const header = $("#tw-monitor-header");

    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    if (settings.position) {

        panel.css({
            left: settings.position.left + "px",
            top: settings.position.top + "px",
            right: "auto"
        });

    }

    header.on("pointerdown", function (e) {

        if (e.button !== 0) return;

        dragging = true;

        const rect = panel[0].getBoundingClientRect();

        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;

        panel.css({
            left: rect.left + "px",
            top: rect.top + "px",
            right: "auto"
        });

        e.preventDefault();

    });

    $(document).on("pointermove.twMonitor", function (e) {

        if (!dragging) return;

        const left = Math.max(
            0,
            Math.min(
                window.innerWidth - panel.outerWidth(),
                e.clientX - offsetX
            )
        );

        const top = Math.max(
            0,
            Math.min(
                window.innerHeight - 40,
                e.clientY - offsetY
            )
        );

        panel.css({
            left: left + "px",
            top: top + "px"
        });

    });

    $(document).on("pointerup.twMonitor", function () {

        if (!dragging) return;

        dragging = false;

        settings.position = {
            left: panel.position().left,
            top: panel.position().top
        };

        saveSettings();

    });

    // ==========================================
    // START MONITORING
    // ==========================================

    updateStatus();
    validateSettings();
    updateLiveRates();

    checkRates();

    const timer = setInterval(checkRates, CHECK_INTERVAL);

    window.__twTradingMonitor = {
        timer: timer,
        settings: settings,
        check: checkRates,

        stop: function () {
            clearInterval(timer);
            $(document).off(".twMonitor");
            panel.remove();
            delete window.__twTradingMonitor;
        }
    };

    console.log(
        "Tribal Wars Trading Monitor started successfully."
    );

})(jQuery);
