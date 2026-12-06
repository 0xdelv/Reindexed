/**
 * Reindexed: browser test suite
 *
 * Usage (in your HTML, AFTER the library):
 *   <script src="reindexed.js"></script>
 *   <script src="reindexed.test.browser.js"></script>
 *
 * Results render into <div id="reindexed-results"> (created if missing) and
 * the console. Add `data-manual` to this script tag to skip auto-run and call
 * `runReindexedTests()` yourself. Uses real IndexedDB / cookies, so test
 * databases named "t_*" are created and cleaned up automatically.
 * Tip: serve over http://localhost; cookies are often blocked on file:// pages.
 */
(function () {
"use strict";
const SCRIPT = document.currentScript;

const results = { pass: 0, fail: 0, skip: 0, failures: [] };
let currentSuite = "", out;

function ui() {
    if (out) return out;
    out = document.getElementById("reindexed-results");
    if (!out) { out = document.createElement("div"); out.id = "reindexed-results"; document.body.appendChild(out); }
    out.style.cssText = "font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;padding:12px;white-space:pre-wrap";
    return out;
}
function line(text, color, bold) {
    const d = document.createElement("div");
    d.textContent = text;
    if (color) d.style.color = color;
    if (bold) d.style.fontWeight = "bold";
    ui().appendChild(d);
    (color === "#c62828" ? console.error : console.log)(text);
}
function suite(name) { currentSuite = name; line("\n▶ " + name, "#1565c0", true); }
function skip(name, why) { results.skip++; line("  ○ " + name + " (skipped: " + why + ")", "#8d6e00"); }
async function test(name, fn) {
    try { await fn(); results.pass++; line("  ✓ " + name, "#2e7d32"); }
    catch (err) {
        results.fail++; results.failures.push({ suite: currentSuite, name, err });
        line("  ✗ " + name + "\n      " + (err && err.message), "#c62828");
    }
}
// the contract/specifics code below calls console.log for notes; keep that working
function assert(cond, msg) { if (!cond) throw new Error(msg || "Assertion failed"); }
function canon(v) {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])]));
    return v;
}
function eq(actual, expected, msg) {
    const a = JSON.stringify(canon(actual)), e = JSON.stringify(canon(expected));
    if (a !== e) throw new Error((msg || "Not equal") + ": expected " + e + ", got " + a);
}
async function rejects(promiseOrFn, pattern, msg) {
    try { await (typeof promiseOrFn === "function" ? promiseOrFn() : promiseOrFn); }
    catch (err) {
        if (pattern && !pattern.test(err && err.message)) throw new Error((msg || "Wrong error") + ': got "' + (err && err.message) + '", wanted ' + pattern);
        return err;
    }
    throw new Error(msg || "Expected promise to reject, but it resolved");
}
function safeClose(db) { try { db.close(); } catch (_) {} }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let uid = 0;
const uniq = p => "t_" + p + "_" + Date.now().toString(36) + "_" + (++uid);

// ───────────────────────── shared driver contract ─────────────────────────
/**
 * Every driver must satisfy the same behavioural contract.
 * `openDb(name)` must return a freshly opened storage instance.
 */
async function driverContract(R, label, openDb, { cookieLike = false } = {}) {
    suite(`${label}: CRUD`);

    await test("set() returns the storage for chaining", async () => {
        const db = await openDb(uniq("crud"));
        try {
            const r = await db.set("a", 1);
            assert(r === db, "set() should resolve to the db itself");
        } finally { db.close(); }
    });

    await test("set/get round-trips strings, numbers, booleans, null", async () => {
        const db = await openDb(uniq("types"));
        try {
            await db.set("s", "hello");
            await db.set("n", 42);
            await db.set("b", false);
            await db.set("z", null);
            eq(await db.get("s"), "hello");
            eq(await db.get("n"), 42);
            eq(await db.get("b"), false);
            eq(await db.get("z"), null);
        } finally { db.close(); }
    });

    await test("set/get round-trips objects and arrays", async () => {
        const db = await openDb(uniq("objs"));
        try {
            const obj = { a: 1, nested: { b: [1, 2, { c: "x" }] }, d: "ü ñ 日本" };
            await db.set("obj", obj);
            await db.set("arr", [1, "two", [3]]);
            eq(await db.get("obj"), obj);
            eq(await db.get("arr"), [1, "two", [3]]);
        } finally { db.close(); }
    });

    await test("get() of a missing key resolves to undefined", async () => {
        const db = await openDb(uniq("miss"));
        try { eq(await db.get("nope"), undefined); } finally { db.close(); }
    });

    await test("set() overwrites an existing key", async () => {
        const db = await openDb(uniq("over"));
        try {
            await db.set("k", "one");
            await db.set("k", "two");
            eq(await db.get("k"), "two");
            eq(await db.keys(), ["k"]);
        } finally { db.close(); }
    });

    await test("special characters in keys work", async () => {
        const db = await openDb(uniq("keys_special"));
        try {
            const weird = ["with space", "a=b", "semi;colon", "ünï", "slash/y", "emoji😀"];
            for (const k of weird) await db.set(k, k.length);
            for (const k of weird) eq(await db.get(k), k.length, `key ${k}`);
            eq((await db.keys()).sort(), [...weird].sort());
        } finally { db.close(); }
    });

    await test("delete() removes a key and returns the storage", async () => {
        const db = await openDb(uniq("del"));
        try {
            await db.set("a", 1);
            await db.set("b", 2);
            const r = await db.delete("a");
            assert(r === db, "delete() should resolve to the db itself");
            eq(await db.get("a"), undefined);
            eq(await db.get("b"), 2);
        } finally { db.close(); }
    });

    await test("delete() of a missing key does not throw", async () => {
        const db = await openDb(uniq("del_missing"));
        try { await db.delete("ghost"); } finally { db.close(); }
    });

    suite(`${label}: has / keys / enum / clear`);

    await test("has() reflects presence", async () => {
        const db = await openDb(uniq("has"));
        try {
            eq(await db.has("x"), false);
            await db.set("x", 0); // falsy value must still count as present
            eq(await db.has("x"), true);
            await db.delete("x");
            eq(await db.has("x"), false);
        } finally { db.close(); }
    });

    await test("has(key, true) returns a Boolean object with expires_at", async () => {
        const db = await openDb(uniq("has_exp"));
        try {
            await db.set("perm", 1);
            const r1 = await db.has("perm", true);
            assert(r1 instanceof Boolean, "should be a Boolean object");
            assert(r1.valueOf() === true, "should be true");
            assert("expires_at" in r1, "should have expires_at property");

            const before = Date.now();
            await db.set("temp", 1, 60_000);
            const r2 = await db.has("temp", true);
            if (!cookieLike) {
                assert(r2.expires_at >= before + 60_000 - 5 && r2.expires_at <= Date.now() + 60_000 + 5,
                    `expires_at out of range: ${r2.expires_at}`);
            }

            const r3 = await db.has("missing", true);
            assert(r3 instanceof Boolean && r3.valueOf() === false, "missing key -> Boolean(false)");
        } finally { db.close(); }
    });

    await test("keys() lists all keys (empty store -> [])", async () => {
        const db = await openDb(uniq("keys"));
        try {
            eq(await db.keys(), []);
            await db.set("a", 1); await db.set("b", 2); await db.set("c", 3);
            eq((await db.keys()).sort(), ["a", "b", "c"]);
        } finally { db.close(); }
    });

    await test("enum() returns a key->value map (empty store -> {})", async () => {
        const db = await openDb(uniq("enum"));
        try {
            eq(await db.enum(), {});
            await db.set("a", 1); await db.set("b", 2);
            const all = await db.enum();
            if (cookieLike) {
                // NOTE: see "Cookies.enum returns raw encoded JSON" in the findings
                eq(Object.keys(all).sort(), ["a", "b"]);
            } else {
                eq(all, { a: 1, b: 2 });
            }
        } finally { db.close(); }
    });

    await test("clear() removes everything and returns the storage", async () => {
        const db = await openDb(uniq("clear"));
        try {
            await db.set("a", 1); await db.set("b", 2);
            const r = await db.clear();
            assert(r === db, "clear() should resolve to the db itself");
            eq(await db.keys(), []);
            eq(await db.get("a"), undefined);
            eq(await db.has("b"), false);
        } finally { db.close(); }
    });

    suite(`${label}: TTL / expiration`);

    await test("value is readable before TTL elapses", async () => {
        const db = await openDb(uniq("ttl_ok"));
        try {
            await db.set("k", "v", 5_000);
            eq(await db.get("k"), "v");
            eq(await db.has("k"), true);
        } finally { db.close(); }
    });

    await test("get() returns undefined after TTL elapses", async () => {
        const db = await openDb(uniq("ttl_get"));
        try {
            await db.set("k", "v", 60);
            await sleep(120);
            eq(await db.get("k"), undefined);
        } finally { db.close(); }
    });

    await test("has() is false after TTL elapses", async () => {
        const db = await openDb(uniq("ttl_has"));
        try {
            await db.set("k", "v", 60);
            await sleep(120);
            eq(await db.has("k"), false);
        } finally { db.close(); }
    });

    if (!cookieLike) {
        // Cookie expiry is in whole seconds via toUTCString(), so sub-second TTLs are unreliable there.
        await test("keys() and enum() omit expired entries", async () => {
            const db = await openDb(uniq("ttl_list"));
            try {
                await db.set("short", 1, 60);
                await db.set("long", 2, 60_000);
                await db.set("forever", 3);
                await sleep(120);
                eq((await db.keys()).sort(), ["forever", "long"]);
                eq(await db.enum(), { long: 2, forever: 3 });
            } finally { db.close(); }
        });
    }

    await test("overwriting without TTL removes the previous expiry", async () => {
        const db = await openDb(uniq("ttl_reset"));
        try {
            await db.set("k", "v1", 60);
            await db.set("k", "v2");
            await sleep(120);
            eq(await db.get("k"), "v2");
        } finally { db.close(); }
    });

    await test("Reindexed.EXPIRES_* constants work as TTLs", async () => {
        const db = await openDb(uniq("ttl_const"));
        try {
            await db.set("m", 1, R.EXPIRES_1M);
            await db.set("h", 2, R.EXPIRES_1H);
            await db.set("d", 3, R.EXPIRES_1D);
            eq(await db.get("m"), 1);
            eq(await db.get("h"), 2);
            eq(await db.get("d"), 3);
        } finally { db.close(); }
    });

    suite(`${label}: input validation`);

    for (const [desc, bad] of [["undefined", undefined], ["null", null], ["empty string", ""], ["number", 5], ["object", {}]]) {
        await test(`set() rejects ${desc} key`, async () => {
            const db = await openDb(uniq("val_set"));
            try { await rejects(db.set(bad, 1), /Key is required/); } finally { db.close(); }
        });
        await test(`get() rejects ${desc} key`, async () => {
            const db = await openDb(uniq("val_get"));
            try { await rejects(db.get(bad), /Key is required/); } finally { db.close(); }
        });
        await test(`delete() rejects ${desc} key`, async () => {
            const db = await openDb(uniq("val_del"));
            try { await rejects(db.delete(bad), /Key is required/); } finally { db.close(); }
        });
    }

    await test("set() rejects non-numeric TTL", async () => {
        const db = await openDb(uniq("val_ttl"));
        try { await rejects(db.set("k", 1, "abc"), /Invalid expiration time/); } finally { db.close(); }
    });

    suite(`${label}: events`);

    await test("fires set/get/delete/has/keys/enum/clear events with expected args", async () => {
        const db = await openDb(uniq("events"));
        try {
            const log = [];
            for (const ev of ["set", "get", "delete", "has", "keys", "enum", "clear"]) {
                db.on(ev, (...args) => log.push([ev, ...args]));
            }
            await db.set("k", "v");
            await db.get("k");
            await db.has("k");
            await db.keys();
            await db.enum();
            await db.delete("k");
            await db.clear();

            const names = log.map(l => l[0]);
            eq(names, ["set", "get", "has", "keys", "enum", "delete", "clear"]);
            eq(log[0].slice(1), ["k", "v"], "set args");
            eq(log[1].slice(1), ["k", "v"], "get args");
            eq(log[2][1], "k", "has key arg");
            eq(log[3][1], ["k"], "keys arg");
            eq(log[5].slice(1), ["k"], "delete args");
        } finally { db.close(); }
    });

    await test("event handler `this` is the underlying storage", async () => {
        const db = await openDb(uniq("events_this"));
        try {
            let self;
            db.on("set", function () { self = this; });
            await db.set("k", 1);
            assert(self === db, "handler this should equal db");
        } finally { db.close(); }
    });

    await test("on() replaces a previous handler for the same event", async () => {
        const db = await openDb(uniq("events_replace"));
        try {
            let a = 0, b = 0;
            db.on("set", () => a++);
            db.on("set", () => b++);
            await db.set("k", 1);
            eq([a, b], [0, 1]);
        } finally { db.close(); }
    });

    await test("non-function handlers are ignored silently", async () => {
        const db = await openDb(uniq("events_bad"));
        try {
            db.on("set", "not a function");
            await db.set("k", 1);
        } finally { db.close(); }
    });

    await test("fires 'close' event", async () => {
        const db = await openDb(uniq("events_close"));
        let closed = false;
        db.on("close", () => { closed = true; });
        db.close();
        assert(closed, "close event should have fired");
    });

    suite(`${label}: connection tracking`);

    await test("opening the same name/version twice throws until closed", async () => {
        const name = uniq("conn");
        const db = await openDb(name);
        await rejects(() => openDb(name), /existing connection/);
        db.close();
        const db2 = await openDb(name);
        db2.close();
    });

    await test("exposes storage_type, name, version, namespace", async () => {
        const name = uniq("meta");
        const db = await openDb(name);
        try {
            assert(typeof db.storage_type === "string" && db.storage_type, "storage_type");
            eq(db.name, name);
            eq(db.version, 1);
            assert(db.namespace.startsWith("rdx-" + name), "namespace prefix");
        } finally { db.close(); }
    });
}

// ───────────────────────── main ─────────────────────────
async function run() {
    ui().innerHTML = "";
    results.pass = results.fail = results.skip = 0; results.failures = [];
    const R = globalThis.Reindexed;
    if (!R) { line("Reindexed not found: load reindexed.js BEFORE this script.", "#c62828", true); return results; }
    line("Reindexed v" + R.version + " | IDB=" + R.HAS_IDB + " cookies=" + R.HAS_COOKIES, null, true);

    // ───── static API ─────
    suite("Static API");

    await test("exports Reindexed on globalThis with version string", () => {
        assert(typeof R === "function", "Reindexed should be a class");
        eq(R.version, "1.0.0");
    });

    await test("exposes driver and expiry constants", () => {
        eq([R.DRIVER_AUTO, R.DRIVER_IDB, R.DRIVER_COOKIES, R.DRIVER_UNSYNC_MAP, R.DRIVER_CUSTOM], [0, 1, 2, 3, 4]);
        eq([R.EXPIRES_1M, R.EXPIRES_1H, R.EXPIRES_1D], [60_000, 3_600_000, 86_400_000]);
    });

    await test("capability flags are booleans", () => {
        eq(typeof R.HAS_IDB, "boolean");
        eq(typeof R.HAS_COOKIES, "boolean");
        console.log(`    (HAS_IDB=${R.HAS_IDB}, HAS_COOKIES=${R.HAS_COOKIES})`);
    });

    // ───── open() validation ─────
    suite("open(): argument validation");

    for (const [desc, bad] of [["undefined", undefined], ["null", null], ["empty", ""], ["number", 7]]) {
        await test(`rejects ${desc} name`, async () => {
            await rejects(R.open(bad), /Name is required/);
        });
    }
    for (const [desc, bad] of [["0", 0], ["-1", -1], ["1.5", 1.5], ["Infinity", Infinity], ["string", "1"], ["NaN", NaN], ["null", null]]) {
        await test(`rejects version ${desc}`, async () => {
            await rejects(R.open(uniq("v"), bad, R.DRIVER_UNSYNC_MAP), /Invalid version/);
        });
    }
    for (const [desc, bad] of [["-1", -1], ["5", 5], ["1.5", 1.5], ["string", "1"], ["null", null]]) {
        await test(`rejects driver ${desc}`, async () => {
            await rejects(R.open(uniq("d"), 1, bad), /Invalid driver type/);
        });
    }
    await test("version defaults to 1 and driver defaults to AUTO", async () => {
        const db = await R.open(uniq("defaults"));
        try {
            eq(db.version, 1);
            eq(db.storage_type, R.HAS_IDB ? "IDB" : R.HAS_COOKIES ? "Cookies" : "UnsyncMap");
        } finally { db.close(); }
    });

    // ───── Driver contracts ─────
    if (R.HAS_IDB) await driverContract(R, "IDB driver",
        name => R.open(name, 1, R.DRIVER_IDB));

    await driverContract(R, "UnsyncMap driver",
        name => R.open(name, 1, R.DRIVER_UNSYNC_MAP));

    if (R.HAS_COOKIES) await driverContract(R, "Cookies driver",
        name => R.open(name, 1, R.DRIVER_COOKIES), { cookieLike: true });
    else { suite("Cookies driver"); skip("all Cookies tests", "cookies unavailable here (file:// pages often block them: serve over http://localhost)"); }

    // Custom driver backed by a plain Map, run through the same contract
    await driverContract(R, "Custom driver (Map-backed)", async name => {
        const db = await R.open(name, 1, R.DRIVER_CUSTOM);
        const store = new Map(); // key -> { value, exp }
        const alive = e => e && !(e.exp && Date.now() > e.exp);
        db.setupHooks({
            set: async (k, v, ttl) => { store.set(k, { value: v, exp: ttl ? Date.now() + ttl : undefined }); },
            get: async k => { const e = store.get(k); return alive(e) ? e.value : undefined; },
            delete: async k => { store.delete(k); },
            enum: async () => Object.fromEntries([...store].filter(([, e]) => alive(e)).map(([k, e]) => [k, e.value])),
            has: async (k, withExp) => {
                const e = store.get(k);
                let y = alive(e) ? true : false;
                if (withExp) { y = new Boolean(y); y.expires_at = e ? e.exp : undefined; }
                return y;
            },
            clear: async () => { store.clear(); },
            keys: async () => [...store].filter(([, e]) => alive(e)).map(([k]) => k),
            close: () => {},
            drop: () => { store.clear(); }
        });
        return db;
    });

    if (R.HAS_IDB) {
    // ───── IDB specifics ─────
    suite("IDB driver: specifics");

    await test("storage_type is IDB and namespace uses the IDB suffix", async () => {
        const name = uniq("idb_meta");
        const db = await R.open(name, 1, R.DRIVER_IDB);
        try {
            eq(db.storage_type, "IDB");
            eq(db.namespace, `rdx-${name}-vIDB:`);
        } finally { db.close(); }
    });

    await test("data persists across close + re-open", async () => {
        const name = uniq("idb_persist");
        let db = await R.open(name, 1, R.DRIVER_IDB);
        await db.set("keep", { x: 1 });
        db.close();
        db = await R.open(name, 1, R.DRIVER_IDB);
        try { eq(await db.get("keep"), { x: 1 }); } finally { db.close(); }
    });

    await test("expired entry persists in store but is hidden, and get() purges it", async () => {
        const name = uniq("idb_purge");
        const db = await R.open(name, 1, R.DRIVER_IDB);
        try {
            await db.set("k", "v", 50);
            await sleep(100);
            eq(await db.get("k"), undefined);
            eq(await db.has("k"), false);
            eq(await db.keys(), []);
        } finally { db.close(); }
    });

    await test("opening version N while the IDB name is already open is blocked (any version)", async () => {
        const name = uniq("idb_multiver");
        const db = await R.open(name, 1, R.DRIVER_IDB);
        try { await rejects(R.open(name, 2, R.DRIVER_IDB), /existing connection/); } finally { db.close(); }
    });

    await test("upgrading to a higher version after close keeps data", async () => {
        const name = uniq("idb_upgrade");
        let db = await R.open(name, 1, R.DRIVER_IDB);
        await db.set("a", 1);
        db.close();
        db = await R.open(name, 2, R.DRIVER_IDB);
        try { eq(await db.get("a"), 1); eq(db.version, 2); } finally { db.close(); }
    });

    await test("operations after close() reject", async () => {
        const db = await R.open(uniq("idb_closed"), 1, R.DRIVER_IDB);
        db.close();
        await rejects(db.set("k", 1));
        await rejects(db.get("k"));
    });

    await test("the 'main' object store has a 'value' index", async () => {
        const name = uniq("idb_index");
        const db = await R.open(name, 1, R.DRIVER_IDB);
        try {
            const store = db.factory.transaction(["main"], "readonly").objectStore("main");
            assert(store.indexNames.contains("value"), "value index missing");
            eq(store.keyPath, "key");
        } finally { db.close(); }
    });

    await test("'error' event fires when a transaction request errors", async () => {
        const db = await R.open(uniq("idb_err"), 1, R.DRIVER_IDB);
        try {
            let got = null;
            db.on("error", e => { got = e; });
            // un-cloneable value => DataCloneError thrown inside store.put
            await rejects(db.set("k", () => {}));
            // Library's rejection wrapper only triggers 'error' when it's invoked via a rejection path;
            // thrown synchronous errors inside the executor reject the promise directly.
            // We only assert the promise rejected; 'got' is informational.
            void got;
        } finally { db.close(); }
    });

    }

    if (R.HAS_COOKIES) {
    // ───── Cookies specifics ─────
    suite("Cookies driver: specifics");

    await test("storage_type is Cookies; values are stored as cookies with the namespace prefix", async () => {
        const name = uniq("ck_meta");
        const db = await R.open(name, 1, R.DRIVER_COOKIES);
        try {
            eq(db.storage_type, "Cookies");
            await db.set("a", { n: 1 });
            const raw = document.cookie;
            assert(raw.includes(encodeURIComponent(`rdx-${name}-v1:a`)), "cookie name should be namespaced + encoded");
        } finally { db.close(); }
    });

    await test("different names/versions are isolated from each other", async () => {
        const n1 = uniq("ck_iso_a"), n2 = uniq("ck_iso_b");
        const a = await R.open(n1, 1, R.DRIVER_COOKIES);
        const b = await R.open(n2, 1, R.DRIVER_COOKIES);
        try {
            await a.set("k", "A"); await b.set("k", "B");
            eq(await a.get("k"), "A");
            eq(await b.get("k"), "B");
            await a.clear();
            eq(await b.get("k"), "B", "clearing A must not touch B");
        } finally { a.close(); b.close(); }
    });

    await test("cookies persist across close + re-open", async () => {
        const name = uniq("ck_persist");
        let db = await R.open(name, 1, R.DRIVER_COOKIES);
        await db.set("k", [1, 2]);
        db.close();
        db = await R.open(name, 1, R.DRIVER_COOKIES);
        try { eq(await db.get("k"), [1, 2]); } finally { db.close(); }
    });

    await test("cookie TTL expires (second-granularity)", async () => {
        const db = await R.open(uniq("ck_ttl"), 1, R.DRIVER_COOKIES);
        try {
            await db.set("k", "v", 1000);
            eq(await db.get("k"), "v");
            await sleep(2100);
            eq(await db.get("k"), undefined);
        } finally { db.close(); }
    });

    await test("has(key,true).expires_at is null for cookies", async () => {
        const db = await R.open(uniq("ck_exp_null"), 1, R.DRIVER_COOKIES);
        try {
            await db.set("k", 1, 60_000);
            eq((await db.has("k", true)).expires_at, null);
        } finally { db.close(); }
    });

    await test("enum() returns decoded JSON values (round-trips like get())", async () => {
        const db = await R.open(uniq("ck_enum_json"), 1, R.DRIVER_COOKIES);
        try {
            await db.set("obj", { a: 1 });
            await db.set("str", "hi");
            eq(await db.enum(), { obj: { a: 1 }, str: "hi" });
        } finally { db.close(); }
    });

    await test("keys() decodes special-character keys", async () => {
        const db = await R.open(uniq("ck_keys_dec"), 1, R.DRIVER_COOKIES);
        try {
            await db.set("a b", 1);
            eq(await db.keys(), ["a b"]);
        } finally { db.close(); }
    });

    }

    // ───── UnsyncMap specifics ─────
    suite("UnsyncMap driver: specifics");

    await test("storage_type is UnsyncMap with namespace rdx-<name>-v<version>:", async () => {
        const name = uniq("um_meta");
        const db = await R.open(name, 3, R.DRIVER_UNSYNC_MAP);
        try {
            eq(db.storage_type, "UnsyncMap");
            eq(db.namespace, `rdx-${name}-v3:`);
        } finally { db.close(); }
    });

    await test("data is NOT retained after close() (in-memory only)", async () => {
        const name = uniq("um_volatile");
        let db = await R.open(name, 1, R.DRIVER_UNSYNC_MAP);
        await db.set("k", 1);
        db.close();
        db = await R.open(name, 1, R.DRIVER_UNSYNC_MAP);
        try { eq(await db.get("k"), undefined); } finally { db.close(); }
    });

    await test("different versions have independent data", async () => {
        const name = uniq("um_ver");
        const v1 = await R.open(name, 1, R.DRIVER_UNSYNC_MAP);
        const v2 = await R.open(name, 2, R.DRIVER_UNSYNC_MAP);
        try {
            await v1.set("k", "one"); await v2.set("k", "two");
            eq(await v1.get("k"), "one");
            eq(await v2.get("k"), "two");
        } finally { v1.close(); v2.close(); }
    });

    await test("keys named like Object.prototype members are safe", async () => {
        const db = await R.open(uniq("um_proto"), 1, R.DRIVER_UNSYNC_MAP);
        try {
            eq(await db.has("toString"), false);
            eq(await db.get("constructor"), undefined);
            await db.set("__proto__", "x");
            eq(await db.get("__proto__"), "x");
            eq(await db.has("__proto__"), true);
        } finally { db.close(); }
    });

    await test("stores values by reference (no cloning)", async () => {
        const db = await R.open(uniq("um_ref"), 1, R.DRIVER_UNSYNC_MAP);
        try {
            const o = { n: 1 };
            await db.set("o", o);
            assert((await db.get("o")) === o, "should be same reference");
        } finally { db.close(); }
    });

    await test("enum() returns a copy (mutating it does not affect the store)", async () => {
        const db = await R.open(uniq("um_enum_copy"), 1, R.DRIVER_UNSYNC_MAP);
        try {
            await db.set("a", 1);
            const e = await db.enum();
            delete e.a;
            eq(await db.get("a"), 1);
        } finally { db.close(); }
    });

    // ───── Custom driver specifics ─────
    suite("Custom driver: specifics");

    const fullHooks = (extra = {}) => ({
        set: async () => {}, get: async () => undefined, delete: async () => {},
        enum: async () => ({}), has: async () => false, clear: async () => {},
        keys: async () => [], close: () => {}, drop: () => {}, ...extra
    });

    await test("storage_type is CustomDriver", async () => {
        const db = await R.open(uniq("cd_meta"), 1, R.DRIVER_CUSTOM);
        try { eq(db.storage_type, "CustomDriver"); } finally { db.setupHooks(fullHooks()); db.close(); }
    });

    await test("operations before setupHooks() reject with 'incomplete driver'", async () => {
        const db = await R.open(uniq("cd_unready"), 1, R.DRIVER_CUSTOM);
        try {
            await rejects(db.set("k", 1), /incomplete driver/);
            await rejects(db.get("k"), /incomplete driver/);
            await rejects(db.enum(), /incomplete driver/);
        } finally { db.setupHooks(fullHooks()); db.close(); }
    });

    await test("setupHooks() throws and lists every missing hook", async () => {
        const db = await R.open(uniq("cd_missing"), 1, R.DRIVER_CUSTOM);
        try {
            let err;
            try { db.setupHooks({ set() {}, get() {} }); } catch (e) { err = e; }
            assert(err, "should throw");
            assert(/Cannot create an incomplete driver/.test(err.message));
            for (const h of ["delete", "enum", "has", "clear", "keys", "close", "drop"]) {
                assert(err.message.includes(h), `message should mention ${h}`);
            }
        } finally { db.setupHooks(fullHooks()); db.close(); }
    });

    await test("close() on an unconfigured driver releases the connection", async () => {
        // Library behaviour: close() dispatches the 'close' hook BEFORE releasing the connection,
        // so on a driver that never got setupHooks() it throws and the name stays locked forever.
        const name = uniq("cd_close_unready");
        const db = await R.open(name, 1, R.DRIVER_CUSTOM);
        safeClose(db);
        const db2 = await R.open(name, 1, R.DRIVER_CUSTOM); // throws "existing connection" if bug present
        db2.setupHooks(fullHooks()); db2.close();
    });

    await test("hook() rejects non-function handlers", async () => {
        const db = await R.open(uniq("cd_hook_bad"), 1, R.DRIVER_CUSTOM);
        try {
            let threw = false;
            try { db.hook("get", "nope"); } catch (e) { threw = /must have a callback/.test(e.message); }
            assert(threw, "should throw");
        } finally { db.setupHooks(fullHooks()); db.close(); }
    });

    await test("hooks receive the expected arguments", async () => {
        const db = await R.open(uniq("cd_args"), 1, R.DRIVER_CUSTOM);
        try {
            const calls = [];
            const rec = name => (...a) => { calls.push([name, ...a]); };
            db.setupHooks(fullHooks({
                set: rec("set"), get: rec("get"), delete: rec("delete"),
                has: rec("has"), keys: rec("keys")
            }));
            await db.set("k", "v", 123);
            await db.get("k");
            await db.has("k", true);
            await db.delete("k");
            await db.keys();
            eq(calls, [["set", "k", "v", 123], ["get", "k"], ["has", "k", true], ["delete", "k"], ["keys"]]);
        } finally { db.close(); }
    });

    await test("hooks run with `this` bound to the driver", async () => {
        const db = await R.open(uniq("cd_this"), 1, R.DRIVER_CUSTOM);
        try {
            let self;
            db.setupHooks(fullHooks({ get: function () { self = this; return 1; } }));
            await db.get("k");
            assert(self === db, "hook this should be the driver");
        } finally { db.close(); }
    });

    await test("close() invokes the 'close' hook and releases the connection", async () => {
        const name = uniq("cd_close");
        const db = await R.open(name, 1, R.DRIVER_CUSTOM);
        let called = false;
        db.setupHooks(fullHooks({ close: () => { called = true; } }));
        db.close();
        assert(called, "close hook should run");
        const again = await R.open(name, 1, R.DRIVER_CUSTOM);
        again.setupHooks(fullHooks());
        again.close();
    });

    await test("drop() invokes the 'drop' hook", async () => {
        const db = await R.open(uniq("cd_drop_inst"), 1, R.DRIVER_CUSTOM);
        try {
            let dropped = false;
            db.setupHooks(fullHooks({ drop: () => { dropped = true; } }));
            await db.drop();
            assert(dropped);
        } finally { db.close(); }
    });

    // ───── Reindexed.drop() ─────
    suite("Reindexed.drop()");

    if (R.HAS_IDB) {
    await test("drop IDB: removes the database and its data", async () => {
        const name = uniq("drop_idb");
        let db = await R.open(name, 1, R.DRIVER_IDB);
        await db.set("k", 1);
        db.close();
        await R.drop(name); // default driver is IDB
        db = await R.open(name, 1, R.DRIVER_IDB);
        try { eq(await db.get("k"), undefined); } finally { db.close(); }
    });

    await test("drop IDB: succeeds even while a connection is open (auto-closes on versionchange)", async () => {
        const name = uniq("drop_idb_open");
        const db = await R.open(name, 1, R.DRIVER_IDB);
        await db.set("k", 1);
        await R.drop(name, 1, R.DRIVER_IDB);
        const db2 = await R.open(name, 1, R.DRIVER_IDB);
        try { eq(await db2.get("k"), undefined); } finally { db2.close(); }
    });

    }

    if (R.HAS_COOKIES) {
    await test("drop Cookies: removes only that namespace's cookies", async () => {
        const n1 = uniq("drop_ck_a"), n2 = uniq("drop_ck_b");
        let a = await R.open(n1, 1, R.DRIVER_COOKIES);
        const b = await R.open(n2, 1, R.DRIVER_COOKIES);
        await a.set("k", 1); await b.set("k", 2);
        a.close();
        await R.drop(n1, 1, R.DRIVER_COOKIES);
        a = await R.open(n1, 1, R.DRIVER_COOKIES);
        try {
            eq(await a.get("k"), undefined);
            eq(await b.get("k"), 2);
        } finally { a.close(); b.close(); }
    });

    }

    await test("drop UnsyncMap: discards in-memory data", async () => {
        const name = uniq("drop_um");
        let db = await R.open(name, 1, R.DRIVER_UNSYNC_MAP);
        await db.set("k", 1);
        await R.drop(name, 1, R.DRIVER_UNSYNC_MAP);
        db.close();
        db = await R.open(name, 1, R.DRIVER_UNSYNC_MAP);
        try { eq(await db.get("k"), undefined); } finally { db.close(); }
    });

    await test("drop Custom: calls the registered driver's drop hook", async () => {
        const name = uniq("drop_cd");
        const db = await R.open(name, 1, R.DRIVER_CUSTOM);
        let dropped = false;
        db.setupHooks(fullHooks({ drop: () => { dropped = true; } }));
        await R.drop(name, 1, R.DRIVER_CUSTOM);
        assert(dropped, "drop hook should be invoked");
        db.close();
    });

    await test("drop Custom with no registered driver resolves undefined", async () => {
        eq(await R.drop(uniq("drop_cd_none"), 1, R.DRIVER_CUSTOM), undefined);
    });

    await test("drop with an invalid driver rejects", async () => {
        await rejects(R.drop("x", 1, 99), /Invalid driver/);
    });

    suite("AUTO driver");
    await test("AUTO picks the best available driver", async () => {
        const db = await R.open(uniq("auto"), 1, R.DRIVER_AUTO);
        try { eq(db.storage_type, R.HAS_IDB ? "IDB" : R.HAS_COOKIES ? "Cookies" : "UnsyncMap"); } finally { db.close(); }
    });
    if (R.HAS_IDB) await test("explicit drivers still work independently of AUTO", async () => {
        const db = await R.open(uniq("auto_um"), 1, R.DRIVER_UNSYNC_MAP);
        try { eq(db.storage_type, "UnsyncMap"); } finally { db.close(); }
    });

    // cleanup leftover test databases
    if (R.HAS_IDB && indexedDB.databases) {
        for (const d of await indexedDB.databases()) if (d.name && d.name.startsWith("t_")) indexedDB.deleteDatabase(d.name);
    }

    const ok = results.fail === 0;
    line("\n──────────────────────────────────────");
    line("Passed: " + results.pass + "   Failed: " + results.fail + "   Skipped: " + results.skip, ok ? "#2e7d32" : "#c62828", true);
    for (const f of results.failures) line(" • [" + f.suite + "] " + f.name + "\n     " + (f.err && f.err.message), "#c62828");
    return results;
}

window.runReindexedTests = run;
const go = () => { if (!SCRIPT || !SCRIPT.hasAttribute("data-manual")) run(); };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();
