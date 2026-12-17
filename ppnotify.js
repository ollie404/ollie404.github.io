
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
    const NTFY_TOPIC = "YOUR_NTFY_TOPIC_HERE";

    const CHECK_INTERVAL = 1000;
    const NOTIFY_INTERVAL = 30000;

    const RESOURCES = ["wood", "stone", "iron"];

    // Local in-game alarm settings
    const ALARM_COOLDOWN = 2500;
    let lastRateAlarm = 0;
    let soundEnabled = false;
    let flashEnabled = true;
    let alarmAudioContext = null;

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
        // Use fetch directly. sendBeacon() only reports that the browser queued
        // the request; it cannot expose the server's HTTP response.
        const browserEndpoint = endpoint +
            "?title=" + encodeURIComponent("Tribal Wars Trading Alert") +
            "&priority=4";

        fetch(browserEndpoint, {
            method: "POST",
            mode: "cors",
            headers: {
                "Content-Type": "text/plain;charset=UTF-8"
            },
            body: message
        })
        .then(async function (response) {
            const responseText = await response.text();

            if (!response.ok) {
                throw new Error(
                    "HTTP " + response.status +
                    (responseText ? ": " + responseText : "")
                );
            }

            console.log(
                "ntfy notification delivered (built-in/browser mode):",
                response.status
            );

            $("#tw-monitor-last-alert").text(
                "Notification delivered: " +
                new Date().toLocaleTimeString()
            );
        })
        .catch(function (error) {
            console.error(
                "Built-in/browser ntfy notification failed:",
                error
            );

            $("#tw-monitor-last-alert").text(
                "Notification failed — " + error.message
            );
        });
    }

    // ==========================================
    // LOCAL RATE-CHANGE ALARMS
    // ==========================================

    function playChime() {
        if (!soundEnabled || !alarmAudioContext) return;

        const play = function () {
            const ctx = alarmAudioContext;
            const start = ctx.currentTime;
            const notes = [
                { frequency: 784, offset: 0 },
                { frequency: 988, offset: 0.14 },
                { frequency: 1175, offset: 0.28 }
            ];

            notes.forEach(note => {
                const oscillator = ctx.createOscillator();
                const gain = ctx.createGain();

                oscillator.type = "sine";
                oscillator.frequency.setValueAtTime(
                    note.frequency,
                    start + note.offset
                );

                gain.gain.setValueAtTime(0.0001, start + note.offset);
                gain.gain.exponentialRampToValueAtTime(
                    0.18,
                    start + note.offset + 0.025
                );
                gain.gain.exponentialRampToValueAtTime(
                    0.0001,
                    start + note.offset + 0.20
                );

                oscillator.connect(gain);
                gain.connect(ctx.destination);

                oscillator.start(start + note.offset);
                oscillator.stop(start + note.offset + 0.22);
            });
        };

        if (alarmAudioContext.state === "suspended") {
            alarmAudioContext.resume().then(play).catch(function (error) {
                console.warn("Could not resume alarm audio:", error);
            });
        } else {
            play();
        }
    }

    function showRateFlash(message) {
        if (!flashEnabled) return;

        const overlay = $("#tw-rate-alarm-overlay");
        $("#tw-rate-alarm-message").text(message);

        overlay.removeClass("active");
        // Force animation restart when several changes happen close together.
        void overlay[0].offsetWidth;
        overlay.addClass("active");

        clearTimeout(window.__twRateAlarmFlashTimer);
        window.__twRateAlarmFlashTimer = setTimeout(function () {
            overlay.removeClass("active");
        }, 2400);
    }

    function triggerRateAlarm(changes, force) {
        const now = Date.now();

        if (!force && now - lastRateAlarm < ALARM_COOLDOWN) {
            return;
        }

        lastRateAlarm = now;

        const lines = changes.map(change => {
            const name =
                change.resource.charAt(0).toUpperCase() +
                change.resource.slice(1);

            return name + ": " + change.oldRate + " → " + change.newRate;
        });

        const message = "EXCHANGE RATE CHANGED\n" + lines.join("\n");

        showRateFlash(message);
        playChime();

        $("#tw-monitor-alarm-status").text(
            "Rate changed: " + new Date().toLocaleTimeString()
        );

        console.log("[Tribal Wars alarm]", message);
    }

    // ==========================================
    // MAIN MONITOR
    // ==========================================

    function checkRates() {

        if (!settings.enabled) return;

        const now = Date.now();
        const notifications = [];
        const rateChanges = [];

        RESOURCES.forEach(resource => {

            const current = getRate(resource);

            if (current === null) return;

            const previousRate = previous[resource];

            // Detect every change after the initial reading has been recorded.
            if (previousRate !== null && current !== previousRate) {
                rateChanges.push({
                    resource: resource,
                    oldRate: previousRate,
                    newRate: current
                });
            }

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

        if (rateChanges.length > 0) {
            triggerRateAlarm(rateChanges);
        }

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

                <div class="tw-monitor-section" id="tw-monitor-alarm-controls">
                    <div class="tw-monitor-section-title">
                        🔔 Rate change alarms
                    </div>

                    <button id="tw-monitor-sound">
                        Sound: OFF (click to enable)
                    </button>

                    <button id="tw-monitor-flash">
                        Screen flash: ON
                    </button>

                    <button id="tw-monitor-test-alarm">
                        Test alarm
                    </button>

                    <div id="tw-monitor-alarm-status">
                        Waiting for rate changes
                    </div>
                </div>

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

        #tw-monitor-alarm-status {
            margin-top: 7px;
            font-size: 10px;
            text-align: center;
            color: #765c3e;
        }

        #tw-rate-alarm-overlay {
            position: fixed;
            inset: 0;
            z-index: 999998;
            pointer-events: none;
            display: none;
            align-items: flex-start;
            justify-content: center;
            padding-top: 35px;
            box-sizing: border-box;
        }

        #tw-rate-alarm-overlay.active {
            display: flex;
            animation: twRateAlarmFlash 0.75s ease-in-out 3;
        }

        #tw-rate-alarm-message {
            max-width: min(560px, 90vw);
            padding: 16px 24px;
            border: 3px solid #ffbf00;
            border-radius: 8px;
            background: rgba(45, 30, 5, 0.96);
            color: #fff2b3;
            box-shadow: 0 4px 24px #0009;
            font: bold 17px Arial, sans-serif;
            text-align: center;
            white-space: pre-line;
        }

        @keyframes twRateAlarmFlash {
            0%, 100% { background: rgba(255, 190, 0, 0); }
            25%, 75% { background: rgba(255, 190, 0, 0.28); }
            50% { background: rgba(255, 70, 0, 0.18); }
        }

    `).appendTo("head");

    $("body").append(panel);
    $("body").append(
        '<div id="tw-rate-alarm-overlay"><div id="tw-rate-alarm-message"></div></div>'
    );

    // ==========================================
    // ALARM CONTROLS
    // ==========================================

    $("#tw-monitor-sound").on("click", function () {
        if (soundEnabled) {
            soundEnabled = false;
            $(this).text("Sound: OFF (click to enable)");
            $("#tw-monitor-alarm-status").text("Sound disabled");
            return;
        }

        const AudioContextClass =
            window.AudioContext || window.webkitAudioContext;

        if (!AudioContextClass) {
            $("#tw-monitor-alarm-status").text(
                "This browser does not support sound alarms"
            );
            return;
        }

        try {
            // Creating/resuming audio here is allowed because this runs
            // directly from the user's button click.
            if (!alarmAudioContext) {
                alarmAudioContext = new AudioContextClass();
            }

            soundEnabled = true;
            $(this).text("Sound: ON");
            $("#tw-monitor-alarm-status").text("Sound enabled — test the alarm");
            playChime();
        } catch (error) {
            console.error("Could not enable sound alarm:", error);
            $("#tw-monitor-alarm-status").text("Could not enable sound");
        }
    });

    $("#tw-monitor-flash").on("click", function () {
        flashEnabled = !flashEnabled;
        $(this).text(
            flashEnabled ? "Screen flash: ON" : "Screen flash: OFF"
        );
        $("#tw-monitor-alarm-status").text(
            flashEnabled ? "Screen flashing enabled" : "Screen flashing disabled"
        );
    });

    $("#tw-monitor-test-alarm").on("click", function () {
        triggerRateAlarm([
            {
                resource: "TEST",
                oldRate: "—",
                newRate: "—"
            }
        ], true);
    });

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
            clearTimeout(window.__twRateAlarmFlashTimer);
            $(document).off(".twMonitor");
            panel.remove();
            $("#tw-rate-alarm-overlay").remove();
            delete window.__twTradingMonitor;
        }
    };

    console.log(
        "Tribal Wars Trading Monitor started successfully."
    );

})(jQuery);
