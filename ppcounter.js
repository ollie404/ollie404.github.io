
// ==UserScript==
// @name         Tribal Wars Premium Points Tracker
// @namespace    https://tribalwars.net/
// @version      1.0.0
// @description  Independent Premium Points log dashboard with Current World and All Worlds views.
// @match        https://*.tribalwars.net/game.php*
// @match        https://*.tribalwars.net/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    "use strict";

    const ROOT_ID = "tw-pp-dashboard";
    const STYLE_ID = "tw-pp-dashboard-style";
    const STORAGE_KEY = "tw_pp_tracker_standalone_v1";
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    document.getElementById(ROOT_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();

    function detectWorld() {
        const active = document.querySelector(".world_button_active");
        const activeText = active?.textContent?.trim();
        if (activeText) return activeText;

        const hostMatch = location.hostname.match(/(?:^|\.)(?:en|uk|us)(\d+)\.tribalwars\.net$/i);
        if (hostMatch) return `World ${hostMatch[1]}`;

        const gameDataWorld = window.game_data?.world;
        return gameDataWorld ? String(gameDataWorld) : "Unknown world";
    }

    const currentWorld = detectWorld();

    function worldKey(value) {
        const s = String(value || "").trim().toLowerCase();
        const n = s.match(/\d+/);
        return n ? `world-${n[0]}` : s.replace(/\s+/g, " ");
    }

    function parseNumber(value) {
        const cleaned = String(value ?? "").replace(/,/g, "").replace(/[^\d.+-]/g, "");
        const n = Number.parseFloat(cleaned);
        return Number.isFinite(n) ? n : 0;
    }

    function readSaved() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
            return {
                transactions: Array.isArray(saved.transactions) ? saved.transactions : [],
                importedAt: saved.importedAt || null,
                pages: Number(saved.pages) || 0
            };
        } catch (_) {
            return { transactions: [], importedAt: null, pages: 0 };
        }
    }

    let store = readSaved();
    let activeTab = "current";
    let searchTerm = "";
    let sortNewest = true;
    let importing = false;

    function save() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
        } catch (e) {
            setStatus("Could not save locally. Browser storage may be full.", true);
        }
    }

    function escapeHtml(value) {
        return String(value ?? "").replace(/[&<>"']/g, ch => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[ch]);
    }

    function classify(transaction, description, change) {
        const text = `${transaction} ${description}`.toLowerCase();

        if (text.includes("premium exchange") && /\bsold\b/.test(text))
            return "Exchange sale";

        if (text.includes("premium exchange") && /\bpurchased?\b/.test(text))
            return "Exchange purchase";

        return change >= 0 ? "Other earned" : "Other spent";
    }

    function parseLogPage(html) {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const tables = [...doc.querySelectorAll("table.vis")];
        let table = null;
        let indexes = null;

        for (const candidate of tables) {
            const headerRow = [...candidate.querySelectorAll("tr")]
                .find(tr => tr.querySelectorAll("th,td").length >= 5);

            if (!headerRow) continue;

            const headers = [...headerRow.querySelectorAll("th,td")]
                .map(c => c.textContent.trim().toLowerCase());

            const find = pred => headers.findIndex(pred);

            const date = find(h => h === "date" || h.includes("date"));
            const world = find(h => h === "world");
            const transaction = find(h => h === "transaction");
            const change = find(h => h === "change");
            const balance = find(h =>
                h.includes("new premium points") || h.includes("premium points")
            );
            const description = find(h =>
                h === "description" || h.includes("description")
            );

            if ([date, world, transaction, change, balance].every(i => i >= 0)) {
                table = candidate;
                indexes = { date, world, transaction, change, balance, description };
                break;
            }
        }

        if (!table)
            throw new Error("Could not find the Premium Points log table or its expected columns.");

        const header = [...table.querySelectorAll("tr")]
            .find(tr => tr.querySelectorAll("th,td").length >= 5);

        const rows = [];

        for (const tr of table.querySelectorAll("tr")) {
            if (tr === header) continue;

            const cells = [...tr.querySelectorAll("td")];
            if (cells.length < 5) continue;

            const get = i => i >= 0 && cells[i] ? cells[i].textContent.trim() : "";

            const date = get(indexes.date);
            const world = get(indexes.world);
            const transaction = get(indexes.transaction);
            const change = parseNumber(get(indexes.change));
            const balance = parseNumber(get(indexes.balance));
            const description = get(indexes.description);

            if (!date || !world || !transaction) continue;

            rows.push({
                date,
                world,
                transaction,
                change,
                balance,
                description,
                category: classify(transaction, description, change)
            });
        }

        let pageCount = 1;

        const pageSelect = doc.querySelector(
            'select[onchange*="document.location.href"], select[name="page"]'
        );

        if (pageSelect?.options?.length)
            pageCount = Math.max(1, pageSelect.options.length);

        for (const link of doc.querySelectorAll('a[href*="page="]')) {
            try {
                const p = Number(new URL(link.href, location.href).searchParams.get("page"));
                if (Number.isFinite(p)) pageCount = Math.max(pageCount, p + 1);
            } catch (_) {}
        }

        return { rows, pageCount };
    }

    function transactionKey(t) {
        return [
            t.date,
            t.world,
            t.transaction,
            t.change,
            t.balance,
            t.description
        ].map(v => String(v ?? "").trim().toLowerCase()).join("|");
    }

    function logUrl(page) {
        const url = new URL(location.href);
        url.searchParams.set("screen", "premium");
        url.searchParams.set("mode", "log");

        if (page > 0)
            url.searchParams.set("page", String(page));
        else
            url.searchParams.delete("page");

        return url.toString();
    }

    async function importAllPages() {
        if (importing) return;

        importing = true;

        const importButton = document.getElementById("tw-pp-import");
        importButton.disabled = true;
        importButton.textContent = "Importing…";

        setStatus("Connecting to the Premium Points log…");

        try {
            const firstResponse = await fetch(logUrl(0), {
                credentials: "same-origin"
            });

            if (!firstResponse.ok)
                throw new Error(`Log request failed (${firstResponse.status}).`);

            const firstHtml = await firstResponse.text();
            const first = parseLogPage(firstHtml);

            const allRows = [...first.rows];
            const totalPages = first.pageCount;

            setStatus(`Reading ${totalPages} log page${totalPages === 1 ? "" : "s"}…`);

            for (let page = 1; page < totalPages; page++) {
                await sleep(180);

                const response = await fetch(logUrl(page), {
                    credentials: "same-origin"
                });

                if (!response.ok)
                    throw new Error(`Page ${page + 1} request failed (${response.status}).`);

                const parsed = parseLogPage(await response.text());
                allRows.push(...parsed.rows);

                setStatus(`Imported page ${page + 1} of ${totalPages}…`);
            }

            const byKey = new Map(
                store.transactions.map(t => [transactionKey(t), t])
            );

            for (const row of allRows)
                byKey.set(transactionKey(row), row);

            store.transactions = [...byKey.values()];
            store.importedAt = new Date().toLocaleString();
            store.pages = totalPages;

            save();
            render();

            setStatus(
                `Import complete: ${allRows.length.toLocaleString()} rows scanned; ` +
                `${store.transactions.length.toLocaleString()} unique transactions saved.`
            );

        } catch (error) {
            console.error("[TW PP Tracker]", error);
            setStatus(`Import failed: ${error.message}`, true);

        } finally {
            importing = false;
            importButton.disabled = false;
            importButton.textContent = "Import / update full log";
        }
    }

    function getVisibleTransactions() {
        let rows = store.transactions.filter(t =>
            activeTab === "all" ||
            worldKey(t.world) === worldKey(currentWorld)
        );

        const q = searchTerm.trim().toLowerCase();

        if (q) {
            rows = rows.filter(t =>
                [
                    t.date,
                    t.world,
                    t.transaction,
                    t.description,
                    t.category
                ].some(v => String(v || "").toLowerCase().includes(q))
            );
        }

        rows.sort((a, b) => {
            const da = Date.parse(a.date) || 0;
            const db = Date.parse(b.date) || 0;
            return sortNewest ? db - da : da - db;
        });

        return rows;
    }

    function summarize(rows) {
        const earned = rows
            .filter(t => t.change > 0)
            .reduce((s, t) => s + t.change, 0);

        const spent = rows
            .filter(t => t.change < 0)
            .reduce((s, t) => s + Math.abs(t.change), 0);

        return { earned, spent, net: earned - spent };
    }

    function fmt(n) {
        return Math.round(n).toLocaleString();
    }

    function renderWorldBreakdown() {
        const groups = new Map();

        for (const t of store.transactions) {
            const key = worldKey(t.world);

            if (!groups.has(key)) {
                groups.set(key, {
                    world: t.world,
                    rows: []
                });
            }

            groups.get(key).rows.push(t);
        }

        const breakdown = [...groups.values()].map(group => ({
            world: group.world,
            count: group.rows.length,
            ...summarize(group.rows)
        })).sort((a, b) => b.net - a.net);

        const maxAbs = Math.max(
            1,
            ...breakdown.map(w => Math.abs(w.net))
        );

        return `
            <section class="panel">
                <div class="section-title">
                    Premium Points by world
                    <span>${breakdown.length} worlds</span>
                </div>

                ${breakdown.length ? breakdown.map(w => `
                    <div class="world-row">
                        <div class="world-label">
                            <b>${escapeHtml(w.world)}</b>
                            <span>${w.count.toLocaleString()} transactions</span>
                        </div>

                        <div class="bar-track">
                            <div class="bar-fill ${w.net < 0 ? "bar-negative" : ""}"
                                style="width:${Math.max(2, Math.abs(w.net) / maxAbs * 100)}%">
                            </div>
                        </div>

                        <strong class="${w.net >= 0 ? "positive" : "negative"}">
                            ${w.net > 0 ? "+" : ""}${fmt(w.net)}
                        </strong>
                    </div>
                `).join("") : `
                    <p class="empty">No transactions imported yet.</p>
                `}
            </section>
        `;
    }

    function render() {
        const rows = getVisibleTransactions();
        const totals = summarize(rows);

        document.getElementById("tw-pp-tabs").innerHTML = `
            <button data-tab="current" class="${activeTab === "current" ? "active" : ""}">
                Current World
                <small>${escapeHtml(currentWorld)}</small>
            </button>

            <button data-tab="all" class="${activeTab === "all" ? "active" : ""}">
                All Worlds
                <small>${store.transactions.length.toLocaleString()} transactions</small>
            </button>
        `;

        document.querySelectorAll("#tw-pp-tabs button").forEach(button => {
            button.addEventListener("click", () => {
                activeTab = button.dataset.tab;
                render();
            });
        });

        document.getElementById("tw-pp-summary").innerHTML = `
            <div class="metric">
                <span>Earned</span>
                <strong class="positive">+${fmt(totals.earned)}</strong>
            </div>

            <div class="metric">
                <span>Spent</span>
                <strong class="negative">-${fmt(totals.spent)}</strong>
            </div>

            <div class="metric">
                <span>Net balance</span>
                <strong class="${totals.net >= 0 ? "positive" : "negative"}">
                    ${totals.net > 0 ? "+" : ""}${fmt(totals.net)}
                </strong>
            </div>
        `;

        const extra = document.getElementById("tw-pp-extra");

        if (activeTab === "all") {
            extra.innerHTML = renderWorldBreakdown();
        } else {
            const worldRows = store.transactions.filter(
                t => worldKey(t.world) === worldKey(currentWorld)
            );

            extra.innerHTML = `
                <div class="world-note">
                    Showing <b>${escapeHtml(currentWorld)}</b> ·
                    ${worldRows.length.toLocaleString()} transactions ·
                    Exchange earned/spent and other PP activity are included.
                </div>
            `;
        }

        document.getElementById("tw-pp-table-wrap").innerHTML = rows.length ? `
            <table>
                <thead>
                    <tr>
                        <th>Date</th>
                        <th>World</th>
                        <th>Transaction</th>
                        <th>Change</th>
                        <th>Balance</th>
                    </tr>
                </thead>

                <tbody>
                    ${rows.map(t => `
                        <tr>
                            <td>${escapeHtml(t.date)}</td>
                            <td>${escapeHtml(t.world)}</td>
                            <td>
                                <b>${escapeHtml(t.transaction)}</b>
                                ${t.description
                                    ? `<small>${escapeHtml(t.description)}</small>`
                                    : ""}
                            </td>
                            <td class="${t.change >= 0 ? "positive" : "negative"}">
                                ${t.change > 0 ? "+" : ""}${fmt(t.change)}
                            </td>
                            <td>${fmt(t.balance)}</td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        ` : `
            <div class="empty">
                No matching transactions. Import the log or adjust your search.
            </div>
        `;

        document.getElementById("tw-pp-count").textContent =
            `${rows.length.toLocaleString()} transactions shown · ` +
            `${store.transactions.length.toLocaleString()} unique saved · ` +
            `${store.pages} pages scanned`;

        document.getElementById("tw-pp-last-import").textContent =
            store.importedAt
                ? `Last import: ${store.importedAt}`
                : "Not imported yet";
    }

    function setStatus(message, isError = false) {
        const el = document.getElementById("tw-pp-status");
        if (!el) return;

        el.textContent = message;
        el.classList.toggle("error", isError);
    }

    const style = document.createElement("style");

    style.id = STYLE_ID;
    style.textContent = `
        #${ROOT_ID}{
            position:fixed;
            z-index:999999;
            right:18px;
            top:90px;
            width:min(760px,calc(100vw - 28px));
            max-height:84vh;
            overflow:auto;
            background:#f4e8cb;
            color:#382b18;
            border:2px solid #80602f;
            border-radius:9px;
            box-shadow:0 12px 38px #0007;
            font:13px/1.4 Arial,sans-serif
        }

        #${ROOT_ID} *{box-sizing:border-box}

        #${ROOT_ID} .head{
            position:sticky;
            top:0;
            z-index:2;
            background:linear-gradient(110deg,#63431e,#8c642c);
            color:#fff;
            padding:13px 16px;
            display:flex;
            align-items:center;
            justify-content:space-between
        }

        #${ROOT_ID} .head strong{font-size:17px}
        #${ROOT_ID} .head small{
            display:block;
            color:#ead9b7;
            font-size:11px;
            margin-top:3px
        }

        #${ROOT_ID} .head button{
            background:transparent;
            color:white;
            border:0;
            font-size:22px;
            cursor:pointer
        }

        #${ROOT_ID} .body{padding:13px}

        #${ROOT_ID} .toolbar{
            display:flex;
            gap:8px;
            align-items:center;
            flex-wrap:wrap;
            margin-bottom:12px
        }

        #${ROOT_ID} button{
            cursor:pointer;
            border:1px solid #9b7a45;
            border-radius:5px;
            padding:8px 11px;
            background:#fff7e6;
            color:#382b18;
            font-weight:700
        }

        #${ROOT_ID} button:disabled{
            opacity:.55;
            cursor:wait
        }

        #${ROOT_ID} .primary{
            background:#dce9c9;
            border-color:#829b5a
        }

        #${ROOT_ID} .tabs{
            display:flex;
            gap:7px;
            margin:10px 0 12px
        }

        #${ROOT_ID} .tabs button{
            flex:1;
            text-align:left;
            background:#ead9b7
        }

        #${ROOT_ID} .tabs button.active{
            background:#fff9ed;
            border:2px solid #8c642c
        }

        #${ROOT_ID} .tabs small{
            display:block;
            font-weight:400;
            color:#796445;
            margin-top:2px
        }

        #${ROOT_ID} .summary{
            display:grid;
            grid-template-columns:repeat(3,1fr);
            gap:9px;
            margin-bottom:11px
        }

        #${ROOT_ID} .metric{
            background:#fff9ed;
            border:1px solid #d2bd94;
            border-radius:6px;
            padding:10px
        }

        #${ROOT_ID} .metric span{
            display:block;
            color:#786344;
            font-size:11px;
            font-weight:bold;
            text-transform:uppercase;
            letter-spacing:.04em
        }

        #${ROOT_ID} .metric strong{
            display:block;
            font-size:21px;
            margin-top:4px
        }

        #${ROOT_ID} .positive{color:#287
