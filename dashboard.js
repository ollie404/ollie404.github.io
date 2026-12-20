
// ==UserScript==
// @name         TW Recruitment Economy Monitor
// @namespace    tw.recruitment.economy
// @version      0.1.1
// @description  Mobile recruitment and resource monitoring dashboard
// @match        https://*.tribalwars.*/game.php*
// @grant        none
// ==/UserScript==

(function () {
    "use strict";

    const CONFIG = {
        refreshInterval: 3000,
        quickbarId: "quickbar_outer",
        headerId: "header_info",
        panelId: "tw_recruitment_monitor"
    };

    const UNITS = {
        spear: {
            name: "Spearmen",
            wood: 50,
            stone: 30,
            iron: 10,
            pop: 1
        },
        light: {
            name: "Light cavalry",
            wood: 125,
            stone: 100,
            iron: 250,
            pop: 4
        }
    };

    let panel = null;

    // ==========================================
    // HELPERS
    // ==========================================

    function format(value) {
        if (value === null || value === undefined ||
            !Number.isFinite(value)) return "?";

        return Math.floor(value).toLocaleString("en-GB");
    }

    function readNumber(element) {
        if (!element) return null;

        const value = String(element.textContent)
            .replace(/[^\d]/g, "");

        return value ? Number(value) : null;
    }

    function readResource(id, gameKey) {
        const element = document.getElementById(id);

        if (element) {
            const value = readNumber(element);
            if (value !== null) return value;
        }

        const village = window.game_data?.village || {};
        const value = Number(village[gameKey]);

        return Number.isFinite(value) ? value : null;
    }

    // ==========================================
    // GAME DATA
    // ==========================================

    function getWorldInformation() {
        const gd = window.game_data || {};

        return {
            world: gd.world || "Unknown",
            village: gd.village?.id || gd.village_id || "?",
            player: gd.player?.name || "?",
            speed: gd.speed || "?",
            units: gd.units || null
        };
    }

    function getVillageResources() {
        return {
            wood: readResource("wood", "wood"),
            stone: readResource("stone", "stone"),
            iron: readResource("iron", "iron"),
            population: readResource("pop_current", "pop"),
            maxPopulation: readResource("pop_max", "pop_max")
        };
    }

    function unitEnabled(unit) {
        const units = window.game_data?.units;

        if (!units) return null;

        if (Array.isArray(units)) {
            return units.includes(unit);
        }

        if (typeof units === "string") {
            return units.split(",").includes(unit);
        }

        if (typeof units === "object") {
            return Object.prototype.hasOwnProperty.call(units, unit);
        }

        return null;
    }

    // ==========================================
    // RECRUITMENT CALCULATIONS
    // ==========================================

    function calculateRecruitment(resources, unitName) {
        const unit = UNITS[unitName];

        if (
            resources.wood === null ||
            resources.stone === null ||
            resources.iron === null
        ) return null;

        const resourceLimit = Math.min(
            Math.floor(resources.wood / unit.wood),
            Math.floor(resources.stone / unit.stone),
            Math.floor(resources.iron / unit.iron)
        );

        let populationLimit = Infinity;

        if (
            resources.population !== null &&
            resources.maxPopulation !== null
        ) {
            populationLimit = Math.floor(
                (resources.maxPopulation - resources.population) /
                unit.pop
            );
        }

        return Math.max(0, Math.min(resourceLimit, populationLimit));
    }

    function getRecommendation(resources) {
        const spears = calculateRecruitment(resources, "spear");
        const cavalry = calculateRecruitment(resources, "light");

        if (spears === null) {
            return "Waiting for resource information.";
        }

        if (spears > 0) {
            return `Spears: ${format(spears)} affordable.`;
        }

        if (unitEnabled("light") !== false && cavalry > 0) {
            return `Light cavalry: ${format(cavalry)} affordable.`;
        }

        return "Accumulate resources for recruitment.";
    }

    // ==========================================
    // RECRUITMENT QUEUE
    // ==========================================

    function getQueueInformation() {
        const selectors = [
            "#trainqueue_wrap",
            ".trainqueue_wrap",
            "#trainqueue",
            ".trainqueue"
        ];

        for (const selector of selectors) {
            const element = document.querySelector(selector);

            if (element && element.textContent.trim()) {
                return element.textContent.trim().replace(/\s+/g, " ");
            }
        }

        return "Queue not visible on this page.";
    }

    // ==========================================
    // STYLING
    // ==========================================

    function addStyles() {
        if (document.getElementById("tw-monitor-style")) return;

        const style = document.createElement("style");
        style.id = "tw-monitor-style";

        style.textContent = `
            #${CONFIG.panelId} {
                display: block;
                width: 100%;
                box-sizing: border-box;
                margin: 4px 0;
                padding: 9px;
                background: #292929;
                color: #eee;
                border: 1px solid #555;
                border-radius: 3px;
                font-family: Arial, sans-serif;
                font-size: 12px;
                line-height: 1.4;
                overflow-wrap: anywhere;
            }

            #${CONFIG.panelId} * {
                box-sizing: border-box;
            }

            #${CONFIG.panelId} .header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                font-weight: bold;
                font-size: 13px;
            }

            #${CONFIG.panelId} .status {
                color: #8fd18f;
                font-size: 10px;
            }

            #${CONFIG.panelId} .world {
                display: flex;
                justify-content: space-between;
                color: #bbb;
                font-size: 10px;
                margin-top: 4px;
                gap: 5px;
            }

            #${CONFIG.panelId} .resources {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 5px;
                margin-top: 9px;
            }

            #${CONFIG.panelId} .resource {
                background: #383838;
                padding: 7px 5px;
                border-radius: 3px;
                min-width: 0;
            }

            #${CONFIG.panelId} small {
                display: block;
                color: #aaa;
                font-size: 9px;
            }

            #${CONFIG.panelId} .resource strong {
                display: block;
                font-size: 15px;
                margin-top: 3px;
            }

            #${CONFIG.panelId} .row {
                display: flex;
                justify-content: space-between;
                gap: 8px;
                padding: 5px 2px;
            }

            #${CONFIG.panelId} .divider {
                border-top: 1px solid #505050;
                margin: 7px 0;
            }

            #${CONFIG.panelId} .section-title {
                font-weight: bold;
                font-size: 10px;
                color: #bcbcbc;
                margin-bottom: 5px;
            }

            #${CONFIG.panelId} .recommendation,
            #${CONFIG.panelId} .queue {
                background: #383838;
                padding: 8px;
                border-radius: 3px;
                overflow-wrap: anywhere;
            }

            #${CONFIG.panelId} .footer {
                text-align: center;
                color: #888;
                font-size: 9px;
                margin-top: 9px;
            }
        `;

        document.head.appendChild(style);
    }

    // ==========================================
    // PANEL CREATION
    // ==========================================

    function createPanel() {
        if (document.getElementById(CONFIG.panelId)) {
            panel = document.getElementById(CONFIG.panelId);
            return;
        }

        const quickbar = document.getElementById(CONFIG.quickbarId);

        if (!quickbar) return;

        panel = document.createElement("div");
        panel.id = CONFIG.panelId;

        panel.innerHTML = `
            <div class="header">
                <span>RECRUITMENT CONTROLLER</span>
                <span class="status">MONITORING</span>
            </div>

            <div class="world">
                <span id="tw-world">World: --</span>
                <span id="tw-village">Village: --</span>
            </div>

            <div class="resources">
                <div class="resource">
                    <small>WOOD</small>
                    <strong id="tw-wood">--</strong>
                </div>
                <div class="resource">
                    <small>CLAY</small>
                    <strong id="tw-clay">--</strong>
                </div>
                <div class="resource">
                    <small>IRON</small>
                    <strong id="tw-iron">--</strong>
                </div>
            </div>

            <div class="row">
                <span>Population</span>
                <strong id="tw-population">--</strong>
            </div>

            <div class="divider"></div>

            <div class="section-title">RECRUITMENT AFFORDABILITY</div>

            <div class="row">
                <span>Spearmen</span>
                <strong id="tw-spears">--</strong>
            </div>

            <div class="row">
                <span>Light cavalry</span>
                <strong id="tw-cavalry">--</strong>
            </div>

            <div class="divider"></div>

            <div class="section-title">RECOMMENDATION</div>
            <div class="recommendation" id="tw-recommendation">
                Waiting for game data...
            </div>

            <div class="divider"></div>

            <div class="section-title">RECRUITMENT QUEUE</div>
            <div class="queue" id="tw-queue">
                Checking...
            </div>

            <div class="footer">
                Read-only monitor | Updates every 3 seconds
            </div>
        `;

        addStyles();

        const header = document.getElementById(CONFIG.headerId);

        if (
            header &&
            quickbar.parentElement === header.parentElement
        ) {
            header.parentElement.insertBefore(panel, header);
        } else {
            quickbar.insertAdjacentElement("afterend", panel);
        }
    }

    // ==========================================
    // UI UPDATE
    // ==========================================

    function updateElement(id, value) {
        const element = document.getElementById(id);

        if (element) element.textContent = value;
    }

    function updatePanel() {
        if (!panel || !panel.isConnected) {
            createPanel();
        }

        if (!panel) return;

        const resources = getVillageResources();
        const world = getWorldInformation();

        const spears = calculateRecruitment(resources, "spear");
        const cavalry = calculateRecruitment(resources, "light");

        updateElement("tw-world", "World: " + world.world);
        updateElement("tw-village", "Village: " + world.village);

        updateElement("tw-wood", format(resources.wood));
        updateElement("tw-clay", format(resources.stone));
        updateElement("tw-iron", format(resources.iron));

        updateElement(
            "tw-population",
            resources.population !== null &&
            resources.maxPopulation !== null
                ? format(resources.population) + " / " +
                  format(resources.maxPopulation)
                : "Unavailable"
        );

        updateElement(
            "tw-spears",
            unitEnabled("spear") === false
                ? "Disabled"
                : spears === null
                    ? "Unknown"
                    : format(spears) + " affordable"
        );

        updateElement(
            "tw-cavalry",
            unitEnabled("light") === false
                ? "Disabled"
                : cavalry === null
                    ? "Unknown"
                    : format(cavalry) + " affordable"
        );

        updateElement(
            "tw-recommendation",
            getRecommendation(resources)
        );

        updateElement("tw-queue", getQueueInformation());
    }

    // ==========================================
    // INITIALISATION
    // ==========================================

    function initialise() {
        createPanel();
        updatePanel();

        setInterval(updatePanel, CONFIG.refreshInterval);

        console.log(
            "TW Recruitment Economy Monitor started.",
            getWorldInformation()
        );
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initialise);
    } else {
        initialise();
    }

})();
