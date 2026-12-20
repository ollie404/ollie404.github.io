
(function ($) {
    if (!$ || !$("#premium_exchange_form").length) {
        alert("Open the Tribal Wars Premium Exchange page first.");
        return;
    }

    // Remove an earlier copy of the script.
    $("#tw-auto-exchange").remove();

    const KEY = "tw_auto_sell_only_v1";
    const LEGACY_KEY = "tw_auto_exchange_v1";
    const RESOURCES = ["wood", "stone", "iron"];
    const LABELS = { wood: "Wood", stone: "Clay", iron: "Iron" };
    const COOLDOWN = 5000;

    const defaults = {};
    RESOURCES.forEach(resource => {
        defaults[resource] = {
            sellEnabled: false,
            sellThreshold: 1000,
            sellAmount: 0
        };
    });

    let config = defaults;
    let running = false;
    let busy = false;
    let liveTrading = false;
    let cooldownUntil = 0;
    let lastDrySignal = "";
    let history = [];
    let loopStarted = false;

    try {
        const saved = JSON.parse(
            localStorage.getItem(KEY) || localStorage.getItem(LEGACY_KEY) || "{}"
        );
        config = saved.config || defaults;
        history = saved.history || [];

        RESOURCES.forEach(resource => {
            config[resource] = {
                ...defaults[resource],
                ...(config[resource] || {})
            };
        });
    } catch (e) {
        config = defaults;
        history = [];
    }

    function save() {
        localStorage.setItem(KEY, JSON.stringify({
            config,
            history: history.slice(0, 50),
        }));
    }

    function log(message, type = "info") {
        const time = new Date().toLocaleTimeString();
        history.unshift({ time, message, type });
        history = history.slice(0, 50);
        save();
        renderHistory();
        console.log("[TW Auto Exchange]", message);
    }

    function number(value) {
        const parsed = parseFloat(
            String(value).replace(/,/g, "").replace(/[^\d.-]/g, "")
        );
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function getRate(resource) {
        const text = $(`#premium_exchange_rate_${resource} .premium-exchange-sep`)
            .first().text().replace(/,/g, "").trim();
        if (!text) return null;
        const value = parseFloat(text.replace(/[^\d.-]/g, ""));
        return Number.isFinite(value) ? value : null;
    }

    function getStock(resource) {
        return number($(`#premium_exchange_stock_${resource}`).text());
    }

    function getCapacity(resource) {
        return number($(`#premium_exchange_capacity_${resource}`).text());
    }

    function calculateButton() {
        return $(".btn-premium-exchange-buy").first();
    }

    function modal() {
        return $(".confirmation-box").first();
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async function waitFor(condition, timeout = 10000, interval = 150) {
        const end = Date.now() + timeout;

        while (Date.now() < end) {
            if (condition()) return true;
            await sleep(interval);
        }

        return false;
    }

    function renderHistory() {
        const list = $("#tw-exchange-history");

        if (!list.length) return;

        list.html(history.slice(0, 15).map(item => `
            <div class="tw-history-item">
                <span>${item.time}</span>
                <span>${$("<div>").text(item.message).html()}</span>
            </div>
        `).join(""));
    }

    function renderPanel() {
        const rows = RESOURCES.map(resource => {
            const c = config[resource];
            return `
                <div class="tw-resource">
                    <h4>${LABELS[resource]}</h4>
                    <label class="tw-enable">
                        <input type="checkbox" data-resource="${resource}"
                            data-field="sellEnabled" ${c.sellEnabled ? "checked" : ""}>
                        Enable selling
                    </label>
                    <div class="tw-setting-row">
                        <label>Sell at or below rate</label>
                        <input type="number" min="0" step="any"
                            data-resource="${resource}" data-field="sellThreshold"
                            value="${c.sellThreshold}">
                    </div>
                    <div class="tw-setting-row">
                        <label>Amount per trade</label>
                        <input type="number" min="1" step="1"
                            data-resource="${resource}" data-field="sellAmount"
                            value="${c.sellAmount}">
                    </div>
                    <div class="tw-rate">
                        Current rate: <b id="tw-rate-${resource}">--</b>
                        &nbsp; Stock: <b id="tw-stock-${resource}">--</b>
                    </div>
                </div>
            `;
        }).join("");

        $("#tw-auto-exchange").html(`
            <div id="tw-exchange-header">
                <strong>Tribal Wars Auto SELL</strong>
                <span id="tw-minimise" style="cursor:pointer">−</span>
            </div>
            <div id="tw-exchange-content">
                <div class="tw-notice">
                    SELL-only automation. Each resource has its own threshold and trade amount.
                    Selling runs while the rate is at or below your threshold.
                </div>

                ${rows}

                <div class="tw-live">
                    <label>
                        <input type="checkbox" id="tw-live">
                        Enable LIVE selling
                    </label>
                    <div class="tw-notice">
                        Live mode can execute real in-game SELL trades.
                        Check all thresholds and quantities before enabling it.
                    </div>
                </div>

                <div class="tw-buttons">
                    <button id="tw-start">Start automation</button>
                    <button id="tw-stop">STOP</button>
                </div>

                <div id="tw-status">Status: Stopped</div>
                <div id="tw-history-title">Script activity</div>
                <div id="tw-exchange-history"></div>
            </div>
        `);

        renderHistory();
        updateRates();
    }

    $("<style>").text(`
        #tw-auto-exchange {
            position: fixed;
            top: var(--tw-auto-exchange-top, 80px);
            right: 8px;
            width: min(370px, calc(100vw - 16px));
            max-height: 82vh;
            overflow-y: auto;
            z-index: 999999;
            background: #f4e4bc;
            border: 2px solid #7d510d;
            border-radius: 5px;
            box-shadow: 0 4px 15px #0008;
            color: #30220e;
            font: 12px Arial, sans-serif;
        }
        #tw-exchange-header {
            background: #7d510d;
            color: white;
            padding: 12px;
            cursor: default;
            display: flex;
            justify-content: space-between;
            font-size: 14px;
        }
        #tw-exchange-content { padding: 10px; }
        .tw-resource {
            background: #fff7e5;
            border: 1px solid #b99a60;
            padding: 9px;
            margin: 8px 0;
            border-radius: 4px;
        }
        .tw-resource h4 {
            margin: 0 0 8px;
            font-size: 14px;
        }
        .tw-setting-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            margin: 7px 0;
        }
        .tw-setting-row input[type=number] {
            width: 112px;
            max-width: 42%;
            box-sizing: border-box;
            padding: 6px;
        }
        .tw-enable { display: block; margin: 7px 0; }
        @media (max-width: 480px) {
            #tw-auto-exchange {
                right: 8px;
                width: calc(100vw - 16px);
                max-height: 78vh;
                font-size: 13px;
            }
            #tw-exchange-content { padding: 8px; }
            .tw-resource { padding: 8px; margin: 6px 0; }
            .tw-setting-row input[type=number] { width: 105px; }
        }
        .tw-rate {
            border-top: 1px solid #ddd0ae;
            margin-top: 8px;
            padding-top: 6px;
        }
        .tw-notice {
            background: #fff0c9;
            padding: 8px;
            margin-bottom: 8px;
            border: 1px solid #d9bd78;
        }
        .tw-live {
            background: #fff7e5;
            padding: 9px;
            border: 1px solid #b99a60;
        }
        .tw-buttons {
            display: flex;
            gap: 8px;
            margin: 10px 0;
        }
        .tw-buttons button {
            flex: 1;
            padding: 9px;
            cursor: pointer;
            font-weight: bold;
        }
        #tw-start { background: #d9edc4; }
        #tw-stop { background: #f2c4b9; }
        #tw-status {
            padding: 8px;
            background: #eee;
            font-weight: bold;
        }
        #tw-history-title {
            font-weight: bold;
            margin-top: 12px;
        }
        .tw-history-item {
            display: flex;
            gap: 8px;
            padding: 5px 0;
            border-bottom: 1px solid #d6c8a7;
        }
        .tw-history-item span:first-child {
            white-space: nowrap;
            color: #765a30;
        }
    `).appendTo("head");

    $("body").append('<div id="tw-auto-exchange"></div>');
    renderPanel();

    function updateRates() {
        RESOURCES.forEach(resource => {
            const rate = getRate(resource);
            $(`#tw-rate-${resource}`).text(rate === null ? "--" : rate);
            $(`#tw-stock-${resource}`).text(getStock(resource));
        });
    }

    // Save settings whenever an input changes.
    $("#tw-auto-exchange").on("change input", "[data-resource][data-field]", function () {
        const resource = $(this).data("resource");
        const field = $(this).data("field");

        config[resource][field] = this.type === "checkbox"
            ? this.checked
            : Math.max(0, number(this.value));

        save();
    });

    $("#tw-live").on("change", function () {
        liveTrading = this.checked;
        log(liveTrading
            ? "LIVE trading enabled."
            : "LIVE trading disabled.");
    });

    $("#tw-start").on("click", function () {
        if (running) return;

        running = true;
        $("#tw-status").text(
            liveTrading
                ? "Status: LIVE monitoring"
                : "Status: DRY RUN monitoring"
        );

        log(liveTrading
            ? "Live selling started."
            : "Dry-run selling started.");

        if (!loopStarted) {
            loopStarted = true;
            monitorLoop();
        }
    });

    $("#tw-stop").on("click", function () {
        running = false;
        $("#tw-status").text("Status: STOPPED");
        log("Emergency stop activated.");
    });

    $("#tw-minimise").on("click", function () {
        $("#tw-exchange-content").toggle();
    });

    // Keep the panel fixed directly underneath the Tribal Wars quick bar.
    // The quick bar can have different heights on desktop and mobile, so
    // calculate its visible bottom edge instead of hard-coding a top offset.
    function positionUnderQuickbar() {
        const selectors = ["#quickbar", "#quickbar_outer", ".quickbar"];
        let quickbar = null;

        for (const selector of selectors) {
            const candidate = $(selector).filter(":visible").first();
            if (candidate.length) {
                quickbar = candidate[0];
                break;
            }
        }

        let top = 8;
        if (quickbar) {
            const rect = quickbar.getBoundingClientRect();
            top = Math.max(8, Math.ceil(rect.bottom + 6));
        }

        $("#tw-auto-exchange")[0].style.setProperty(
            "--tw-auto-exchange-top", `${top}px`
        );
    }

    positionUnderQuickbar();
    $(window).on("resize.twExchange orientationchange.twExchange scroll.twExchange", positionUnderQuickbar);

    function findOpportunity() {
        for (const resource of RESOURCES) {
            const c = config[resource];
            const rate = getRate(resource);
            if (!c.sellEnabled || c.sellAmount <= 0 || !Number.isFinite(rate)) continue;

            // Lower exchange rate is better for selling. Equality qualifies.
            if (rate <= c.sellThreshold) {
                const stock = getStock(resource);
                if (stock >= c.sellAmount) {
                    return { resource, type: "sell", amount: c.sellAmount, rate };
                }
            }
        }
        return null;
    }

    async function executeTrade(trade) {
        const { resource, amount, rate } = trade;
        const stockBefore = getStock(resource);
        const expectedRow = `premium_exchange_sell_${resource}`;
        const input = $(`#${expectedRow} input.premium-exchange-input`);

        if (
            input.length !== 1 ||
            input.closest("td").attr("id") !== expectedRow ||
            input.data("type") !== "sell" ||
            input.data("resource") !== resource
        ) {
            throw new Error(`Wrong exchange input selected. Expected ${expectedRow}. Trade cancelled.`);
        }

        const button = calculateButton();
        if (input.prop("disabled")) throw new Error("Sell input is unavailable.");
        if (button.prop("disabled")) throw new Error("Exchange calculate button is disabled.");
        if (amount > getStock(resource)) throw new Error("Insufficient stock.");

        // Recheck the trigger before preparing the offer.
        if (!config[resource].sellEnabled || getRate(resource) > Number(config[resource].sellThreshold)) {
            log(`${LABELS[resource]} rate moved above its threshold. Selling stopped.`, "info");
            return;
        }

        input.val(String(amount)).trigger("input").trigger("keyup").trigger("change");
        await sleep(300);

        if (button.prop("disabled")) {
            const ready = await waitFor(() => !button.prop("disabled"), 5000);
            if (!ready) throw new Error("Calculate button did not become available.");
        }

        // Check once more immediately before calculating.
        const rateBeforeCalculate = getRate(resource);
        if (!running || !config[resource].sellEnabled || rateBeforeCalculate > Number(config[resource].sellThreshold)) {
            input.val("").trigger("input").trigger("change");
            log(`${LABELS[resource]} selling cancelled: rate is now above threshold.`);
            return;
        }

        log(`Calculating SELL ${amount} ${resource} at rate ${rateBeforeCalculate}.`);
        button.trigger("click");

        const dialogOpened = await waitFor(
            () => modal().length && modal().is(":visible"), 10000
        );
        if (!dialogOpened) throw new Error("No confirmation dialog appeared.");

        if (!running || !liveTrading) {
            modal().find(".btn-confirm-no").first().trigger("click");
            log("Trade cancelled because automation or LIVE selling was switched off.");
            return;
        }

        // Critical final check: do not confirm if the rate has risen above threshold.
        const finalRate = getRate(resource);
        if (!config[resource].sellEnabled || !liveTrading || finalRate > Number(config[resource].sellThreshold)) {
            modal().find(".btn-confirm-no").first().trigger("click");
            log(`${LABELS[resource]} trade cancelled: LIVE selling was disabled or rate ${finalRate} is above threshold ${config[resource].sellThreshold}.`);
            return;
        }

        const confirm = modal().find(".btn-confirm-yes").first();
        if (!confirm.length || confirm.prop("disabled")) throw new Error("Confirmation button unavailable.");

        // The game enforces a five-second exchange cooldown after submission.
        cooldownUntil = Date.now() + COOLDOWN;
        confirm.trigger("click");
        log(`Confirmation submitted: SELL ${amount} ${resource} at rate ${finalRate}.`);

        const closed = await waitFor(() => !modal().length || !modal().is(":visible"), 10000);
        if (!closed) throw new Error("Confirmation dialog did not close. Please check the game manually.");

        // Verify the stock change for the activity log. No duplicate-prevention pause is added.
        const stockChanged = await waitFor(
            () => getStock(resource) < stockBefore, 15000
        );
        if (stockChanged) {
            const sold = stockBefore - getStock(resource);
            log(`SUCCESS: SELL ${sold} ${resource} at rate ${finalRate}.`, "success");
        } else {
            log(`NOTICE: SELL ${amount} ${resource} was submitted, but the stock update was not detected. Monitoring continues.`, "error");
        }

        const remaining = cooldownUntil - Date.now();
        if (remaining > 0) await sleep(remaining);

        const ready = await waitFor(() => !calculateButton().prop("disabled"), 30000);
        if (!ready) throw new Error("Exchange did not become ready after cooldown.");
        updateRates();
    }

    async function monitorLoop() {
        while (running) {
            updateRates();

            if (!busy) {
                const trade = findOpportunity();

                if (trade) {
                    const signal = `${trade.type}-${trade.resource}-${trade.amount}`;

                    if (!liveTrading) {
                        if (signal !== lastDrySignal) {
                            log(
                                `DRY RUN: Would ${trade.type.toUpperCase()} ` +
                                `${trade.amount} ${trade.resource} at rate ${trade.rate}.`
                            );
                            lastDrySignal = signal;
                        }
                    } else {
                        busy = true;

                        try {
                            await executeTrade(trade);
                        } catch (error) {
                            // Keep monitoring; with duplicate protection removed, an active trigger
                            // may be attempted again on the next monitoring cycle.
                            log(`WARNING: ${error.message} Monitoring continues.`, "error");
                        } finally {
                            busy = false;
                        }
                    }
                } else {
                    lastDrySignal = "";
                }
            }

            await sleep(1000);
        }

        loopStarted = false;
    }

    log("Auto SELL loaded. Configure thresholds and quantities before enabling live selling.");
    console.log("Tribal Wars Auto SELL ready.");
})(window.jQuery);
