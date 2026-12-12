/**
 * Reindexed
 * by Delve Delos Santos Jr.
 * 12-05-26 | under MIT license
 * https://github.com/0xdelv/reindexed
 */

(function (global, factory) {
    if(typeof module === "object" && typeof module.exports === "object") {
        // For Node.js or CommonJS
        module.exports = factory();
    } else if(typeof define === "function" && define.amd) {
        // For AMD (Asynchronous Module Definition) like RequireJS
        define(factory);
    } else {
        // For browser global environment
        global.Reindexed = factory();
    }
}(typeof window !== "undefined" ? window : this, function() {

class Database {
    constructor(factory, name, version) {
        this.storage_type = "IDB";
        this.namespace = N(name, "IDB");
        this.factory = factory;
        this.name = name;
        this.version = version;
        
        this._cached_exp = {};
    }
    
    async set(key, value, ttl_ms) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        if(ttl_ms != null && isNaN(ttl_ms)) throw new Error("Invalid expiration time");
        
        const factory = this.factory;
        return new Promise((resolve, reject) => {
            reject = createRejection(this, reject);
            const expires_at = ttl_ms ? Date.now() + ttl_ms : undefined;
            
            const transaction = factory.transaction(["main"], "readwrite");
            const store = transaction.objectStore("main");
            store.put({ key, value, ttl: expires_at });
            transaction.oncomplete = () => {
                this._cached_exp[key] = expires_at;
                this.triggerEvent("set", key, value);
                resolve(this);
            }
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
        });
    }
    
    async get(key, defval) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
            
        const factory = this.factory;
        return new Promise((resolve, reject) => {
            reject = createRejection(this, reject);
            
            const transaction = factory.transaction(["main"], "readonly");
            const store = transaction.objectStore("main");
            const request = store.get(key);
            request.onsuccess = async () => {
                try {
                    const ttl = request.result?.ttl;
                    let y = request.result ? request.result.value : undefined;
                    
                    if(ttl && Date.now() > ttl) {
                        await this.delete(key);
                        y = undefined;
                    }
                    
                    this.triggerEvent("get", key, y ?? defval);
                    resolve(y ?? defval);
                } catch(err) {
                    reject(err);
                }
            }
            request.onerror = () => reject(request.error);
        });
     }
     
     async delete(key) {
         if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
            
        const factory = this.factory;
        return new Promise((resolve, reject) => {
            reject = createRejection(this, reject);
            
            const transaction = factory.transaction(["main"], "readwrite");
            const store = transaction.objectStore("main");
            const request = store.delete(key);
            transaction.oncomplete = () => {
                delete this._cached_exp[key];
                this.triggerEvent("delete", key);
                resolve(this);
            }
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
        });
    }
    
    async enum() {
        const factory = this.factory;
        return new Promise((resolve, reject) => {
            reject = createRejection(this, reject);
            
            const transaction = factory.transaction(["main"], "readonly");
            const store = transaction.objectStore("main");
            const request = store.getAll();
            request.onsuccess = () => {
                const y = {};
                request.result.forEach(item => {
                    this._cached_exp[item.key] = item.ttl;
                    if(item.ttl && Date.now() > item.ttl) return;
                    y[item.key] = item.value
                });
                this.triggerEvent("enum", y);
                resolve(y);
            }
            request.onerror = () => reject(request.error);
        });
    }
    
    async has(key, get_expires) {
        const factory = this.factory;
        return new Promise((resolve, reject) => {
            reject = createRejection(this, reject);
            
            const transaction = factory.transaction(["main"], "readonly");
            const store = transaction.objectStore("main");
            const request = store.get(key);
            
            request.onsuccess = () => {
                const record = request.result;
                const expired = record ? record.ttl && Date.now() > record.ttl : false;
                let y = record != null && !expired;
                
                if(get_expires) {
                    y = new Boolean(y);
                    const expires_at = record ? record.ttl : undefined;
                    this._cached_exp[key] = expires_at;
                    y.expires_at = expires_at;
                }

                this.triggerEvent("has", key, y);
                resolve(y);
            }
            request.onerror = () => reject(request.error);
        });
    }
    
    async clear() {
        const factory = this.factory;
        return new Promise((resolve, reject) => {
            reject = createRejection(this, reject);
            
            const transaction = factory.transaction(["main"], "readwrite");
            const store = transaction.objectStore("main");
            store.clear();
            
            transaction.oncomplete = () => {
                this._cached_exp = {};
                this.triggerEvent("clear");
                resolve(this);
            }
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
        });
    }
    
    async keys() {
        const factory = this.factory;
        return new Promise((resolve, reject) => {
            reject = createRejection(this, reject);
            
            const transaction = factory.transaction(["main"], "readonly");
            const store = transaction.objectStore("main");
            const request = store.getAllKeys();
            request.onsuccess = async () => {
                try {
                    const exp = this._cached_exp;
                    const all = request.result;
                    if(all.some(k => !(k in exp))) await this.enum();
                    
                    const y = all.filter(k => !(exp[k] && Date.now() > exp[k]));
                    this.triggerEvent("keys", y);
                    resolve(y);
                } catch(err) {
                    reject(err);
                }
            }
            request.onerror = () => reject(request.error);
        });
    }
    
    close() {
        LIVE_CONNECTIONS.delete(this.namespace);
        this.factory.close();
        this.triggerEvent("close");
    }
}

class Cookies {
    constructor(name, version) {
        this.storage_type = "Cookies";
        this.namespace = N(name, version);
        this.name = name;
        this.version = version;
    }
    
    async set(key, value, ttl_ms) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        if(ttl_ms != null && isNaN(ttl_ms)) throw new Error("Invalid expiration time");
        
        const NO_EXPIRY = "Fri, 31 Dec 9999 23:59:59 GMT";
        const expires = ttl_ms ? cookieExpiresAt(ttl_ms) : NO_EXPIRY;
        
        document.cookie = `${encodeURIComponent(this.namespace + key)}=${encodeURIComponent(JSON.stringify(value))}; `
            + `expires=${expires}; path=/; SameSite=Lax`;
        this.triggerEvent("set", key, value);
        return this;
    }
    
    async get(key, defval) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        
        const prefix = encodeURIComponent(this.namespace + key) + "=";
        const cookie = document.cookie.split("; ").find(item => item.startsWith(prefix));
        const y = cookie
            ? JSON.parse(safeDecodeURI(cookie.slice(prefix.length)))
            : undefined;
        this.triggerEvent("get", key, y ?? defval);
        return y ?? defval;
    }
    
    async delete(key) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        
        const INSTANT_EXPIRY = "Thu, 01 Jan 1970 00:00:00 GMT";
        
        document.cookie = `${encodeURIComponent(this.namespace + key)}=; `
            + `expires=${INSTANT_EXPIRY}; path=/; SameSite=Lax`;
        this.triggerEvent("delete", key);
        return this;
    }
    
    async enum() {
        if(!document.cookie) {
            this.triggerEvent("enum", {});
            return {};
        }
        
        const y = Object.fromEntries(document.cookie.split("; ").filter(cookie => {
            const index = cookie.indexOf("=");
            return safeDecodeURI(cookie.slice(0, index))
                .startsWith(this.namespace);
        }).map(cookie => {
            const index = cookie.indexOf("=");
            const raw = safeDecodeURI(cookie.slice(index + 1));
            
            let value;
            try { value = JSON.parse(raw); }
            catch(_) { value = raw; }
            
            return [
                safeDecodeURI(cookie.slice(0, index))
                    .slice(this.namespace.length),
                value
            ];
        }));
        this.triggerEvent("enum", y);
        return y;
    }
    
    async has(key, get_expires=false) {
        const prefix = encodeURIComponent(this.namespace + key) + "=";
        let y = document.cookie.split("; ")
            .some(cookie => cookie.startsWith(prefix));
        
        if(get_expires) {
            y = new Boolean(y);
            y.expires_at = null;
        }
        
        this.triggerEvent("has", key, y);
        return y;
    }
    
    async clear() {
        const prefix = encodeURIComponent(this.namespace);
        document.cookie.split("; ").forEach(cookie => {
            const index = cookie.indexOf("=");
            const key = cookie.slice(0, index);
            if(key.startsWith(prefix)) {
                document.cookie = `${key}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
            }
        });
        this.triggerEvent("clear");
        return this;
    }
    
    async keys() {
        const prefix = encodeURIComponent(this.namespace);
        if(!document.cookie) {
            this.triggerEvent("keys", []);
            return [];
        }
        
        const y = document.cookie.split("; ").filter(cookie => {
            const index = cookie.indexOf("=");
            return cookie.slice(0, index).startsWith(prefix);
        }).map(cookie => {
            const index = cookie.indexOf("=");
            return decodeURIComponent(cookie.slice(0, index))
                .slice(this.namespace.length);
        });
        this.triggerEvent("keys", y);
        return y;
    }
    
    close() {
        LIVE_CONNECTIONS.delete(this.namespace);
        this.triggerEvent("close");
    }
}

class UnsyncMap {
    constructor(name, version) {
        this.storage_type = "UnsyncMap";
        this.namespace = N(name, version);
        this.name = name;
        this.version = version;
        
        if(!LIVE_UMAPS.has(this.namespace)) LIVE_UMAPS.set(this.namespace, Object.create(null));
        if(!LIVE_UMAPS_EXP.has(this.namespace)) LIVE_UMAPS_EXP.set(this.namespace, Object.create(null));
    }
    
    async set(key, value, ttl_ms) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        if(ttl_ms != null && isNaN(ttl_ms)) throw new Error("Invalid expiration time");
        
        const data = LIVE_UMAPS.get(this.namespace);
        data[key] = value;
        LIVE_UMAPS.set(this.namespace, data);
        
        const exp = LIVE_UMAPS_EXP.get(this.namespace);
        const expires_at = ttl_ms ? Date.now() + ttl_ms : undefined;
        if(expires_at == undefined) delete exp[key];
        else exp[key] = expires_at;
        LIVE_UMAPS_EXP.set(this.namespace, exp);
        
        this.triggerEvent("set", key, value);
        return this;
    }
    
    async get(key, defval) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        
        const data = LIVE_UMAPS.get(this.namespace);
        let y = data[key];
        
        const exp = LIVE_UMAPS_EXP.get(this.namespace)[key];
        if(exp && Date.now() > exp) {
            await this.delete(key);
            y = undefined;
        }
        
        this.triggerEvent("get", key, y ?? defval);
        return y ?? defval;
    }
    
    async delete(key) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        
        const data = LIVE_UMAPS.get(this.namespace);
        delete data[key];
        LIVE_UMAPS.set(this.namespace, data);
        delete LIVE_UMAPS_EXP.get(this.namespace)[key];
        this.triggerEvent("delete", key);
        
        return this;
    }
    
    async enum() {
        const exp = LIVE_UMAPS_EXP.get(this.namespace);
        const y = { ...LIVE_UMAPS.get(this.namespace) };
        
        for(const key in y) {
            if(exp[key] && Date.now() > exp[key]) delete y[key];
        }
        
        this.triggerEvent("enum", y);
        return y;
    }
    
    
    async has(key, get_expires=false) {
        const data = LIVE_UMAPS.get(this.namespace);
        const exp = LIVE_UMAPS_EXP.get(this.namespace)[key];
        let y = Object.hasOwn(data, key) && !(exp && Date.now() > exp);
        
        if(get_expires) {
            const exp = LIVE_UMAPS_EXP.get(this.namespace)[key];
            y = new Boolean(y);
            y.expires_at = exp;
        }
        
        this.triggerEvent("has", key, y);
        return y;
    }
    
    async clear() {
        LIVE_UMAPS.set(this.namespace, {});
        this.triggerEvent("clear");
        return this;
    }
    
    async keys() {
        const exp = LIVE_UMAPS_EXP.get(this.namespace);
        const y = Object.keys(LIVE_UMAPS.get(this.namespace))
            .filter(key => !(exp[key] && Date.now() > exp[key]));
        
        for(const key in y) {
            if(exp[key] && Date.now() > exp[key]) delete y[key];
        }
        
        this.triggerEvent("keys", y);
        return y;
    }
    
    close() {
        LIVE_CONNECTIONS.delete(this.namespace);
        LIVE_UMAPS.delete(this.namespace);
        LIVE_UMAPS_EXP.delete(this.namespace);
        this.triggerEvent("close");
    }
}

class CustomDriver {
    constructor(name, version) {
        this.storage_type = "CustomDriver";
        this.namespace = N(name, version);
        this.name = name;
        this.version = version;
        
        this._driverHooks = {};
        this._driver_ready = false;
        LIVE_CUSTOM_DRIVERS.set(this.namespace, this);
    }
    
    setupHooks(hooks) {
        const REQ_HOOKS = ["set", "get", "delete", "enum", "has", "clear", "keys", "close", "drop"];
        const hooks_k = Object.keys(hooks);
        const missing = REQ_HOOKS.filter(h => !hooks_k.includes(h));
        
        if(missing.length > 0) {
            throw new Error("Cannot create an incomplete driver. "
                + "Missing hooks found: " + missing.join(", "));
        }
        
        hooks_k.forEach(h => {
            this.hook(h, (...args) => {
                if(!this._driver_ready) throw new Error("Unable to use an incomplete driver");
                return hooks[h].apply(this, args);
            });
        });
        this._driver_ready = true;
    }
    
    hook(name, handler) {
        if(typeof handler != "function") throw new Error("A hook must have a callback");
        this._driverHooks[name] = handler;
    }
    
    dispatchHook(name, ...args) {
        const hook = this._driverHooks[name];
        if(typeof hook != "function") throw new Error("Cannot dispatch an invalid hook");
        return hook.apply(this, args);
    }
    
    async set(key, value, ttl_ms) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        if(ttl_ms != null && isNaN(ttl_ms)) throw new Error("Invalid expiration time");
        await this.dispatchHook("set", key, value, ttl_ms);
        this.triggerEvent("set", key, value);
        return this;
    }
    
    async get(key, defval) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        const y = await this.dispatchHook("get", key, defval);
        this.triggerEvent("get", key, y ?? defval);
        return y ?? defval;
    }
    
    async delete(key) {
        if(key == null || key == ""
            || typeof key != "string") throw new Error("Key is required");
        await this.dispatchHook("delete", key);
        this.triggerEvent("delete", key);
        return this;
    }
    
    async enum() {
        const y = await this.dispatchHook("enum");
        this.triggerEvent("enum", y);
        return y;
    }
    
    async has(key, get_expires=false) {
        const y = await this.dispatchHook("has", key, get_expires);
        this.triggerEvent("has", key, y);
        return y;
    }
    
    async clear() {
        await this.dispatchHook("clear");
        this.triggerEvent("clear");
        return this;
    }
    
    async keys() {
        const y = await this.dispatchHook("keys");
        this.triggerEvent("keys", y);
        return y;
    }
    
    close() {
        LIVE_CONNECTIONS.delete(this.namespace);
        const result = this._driver_ready ? this.dispatchHook("close") : undefined;
        this.triggerEvent("close");
        return result;
    }
    
    drop() {
        return this.dispatchHook("drop");
    }
}

class StorageWrapper {
    constructor(storage, name, version) {
        this.storage = storage;
        this.namespace = storage.namespace;
        this.storage_type = storage.storage_type;
        this.name = name;
        this.version = version;
        
        this.eventListeners = {};
    }
    
    on(event, handler) {
        this.eventListeners[event] = handler;
    }
    
    triggerEvent(event, ...args) {
        const handler = this.eventListeners[event];
        if(handler == null || typeof handler !== "function") return;
        return handler.apply(this.storage, args);
    }
}

function checkIDB() {
    try {
        return typeof globalThis !== "undefined"
            && "indexedDB" in globalThis
            && globalThis.indexedDB != null;
    } catch {
        return false;
    }
}

function checkCookies() {
    try {
        const key = "__ctest__";
        document.cookie = `${key}=1; path=/; SameSite=Lax`;
        const is_allowed = document.cookie
            .split("; ").some(cookie => cookie == `${key}=1`);
        document.cookie = `${key}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
        return is_allowed;
    } catch {
        return false;
    }
}

function cookieExpiresAt(ttl_ms) {
    return new Date(Date.now() + ttl_ms).toUTCString();
}

function createRejection(wrapped_self, reject_handler) {
    return err => {
        wrapped_self.triggerEvent("error", err);
        reject_handler(err);
    }
}

function safeDecodeURI(transformed) {
    try {
        return decodeURIComponent(transformed);
    } catch(_) {
        return transformed;
    }
}

function N(name, version) {
    return `rdx-${name}-v${version}:`;
}

const LIVE_CONNECTIONS = new Set();
const LIVE_UMAPS = new Map();
const LIVE_UMAPS_EXP = new Map();
const LIVE_CUSTOM_DRIVERS = new Map();

return class {
    static version = "1.0.0";
    static HAS_IDB = checkIDB();
    static HAS_COOKIES = checkCookies();
    
    static DRIVER_AUTO = 0;
    static DRIVER_IDB = 1;
    static DRIVER_COOKIES = 2;
    static DRIVER_UNSYNC_MAP = 3;
    static DRIVER_CUSTOM = 4;
    
    static EXPIRES_1M = 1000 * 60;
    static EXPIRES_1H = 1000 * 60 * 60;
    static EXPIRES_1D = 1000 * 60 * 60 * 24;
    
    static async open(name, version=1, driver=Reindexed.DRIVER_AUTO) {
        if(name == null || name == ""
            || typeof name != "string") throw new Error("Name is required");
        if(version === Infinity
            || typeof version != "number"
            || parseInt(version) != version
            || version < 1) throw new Error("Invalid version");
        
        if(!Number.isInteger(driver)
            || driver < Reindexed.DRIVER_AUTO
            || driver > Reindexed.DRIVER_CUSTOM) throw new Error("Invalid driver type");
            
        if(LIVE_CONNECTIONS.has(N(name, version))
            || LIVE_CONNECTIONS.has(N(name, "IDB"))) {
            throw new Error("An existing connection is already established");
        }
        
        async function createStorage(name, version) {
            if((driver == Reindexed.DRIVER_AUTO
                || driver == Reindexed.DRIVER_IDB)
                && Reindexed.HAS_IDB) {
                return new Promise((resolve, reject) => {
                    const request = globalThis.indexedDB.open(name, version);
                    request.onupgradeneeded = evt => {
                        const db = evt.target.result;
                        if(!db.objectStoreNames.contains("main")) {
                            const main = db.createObjectStore("main", { keyPath: "key" });
                            main.createIndex("value", "value", { unique: false });
                        }
                    }
                    request.onsuccess = evt => {
                        const db = evt.target.result;
                        const database = new Database(db, name, version);
                        db.onversionchange = () => database.close();
                        resolve(database);
                    }
                    request.onerror = evt => reject(evt.target.error);
                });
            }
            
            if(driver == Reindexed.DRIVER_IDB) throw new Error("Unable to use the IDB driver");
            if(driver == Reindexed.DRIVER_AUTO || driver == Reindexed.DRIVER_COOKIES) {
                if(Reindexed.HAS_COOKIES) return new Cookies(name, version);
                if(driver == Reindexed.DRIVER_COOKIES) throw new Error("Unable to use the Cookies driver");
                return new UnsyncMap(name, version);
            }
            if(driver == Reindexed.DRIVER_UNSYNC_MAP) {
                return new UnsyncMap(name, version);
            }
            return new CustomDriver(name, version);
        }
        
        const storage = await createStorage(name, version);
        LIVE_CONNECTIONS.add(storage.namespace);
        const wrapper = new StorageWrapper(storage, name, version);
        
        Object.getOwnPropertyNames(StorageWrapper.prototype).forEach(method => {
            if(method === "constructor") return;
            if(typeof wrapper[method] !== "function") return;
            storage[method] = wrapper[method].bind(wrapper);
        });
        
        return storage;
    }
    
    static async drop(name, version=1, driver=Reindexed.DRIVER_IDB) {
        if(driver == Reindexed.DRIVER_IDB) {
            return new Promise((resolve, reject) => {
                const request = globalThis.indexedDB.deleteDatabase(name);
                request.onsuccess = () => {
                    LIVE_CONNECTIONS.delete(N(name, "IDB"));
                    resolve();
                }
                request.onerror = evt => reject(evt.target.error);
                request.onblocked = () => reject(new Error(
                    "Unable to drop: the database is in use by an open connection"));
            });
        }
        
        if(driver == Reindexed.DRIVER_COOKIES) {
            const prefix = encodeURIComponent(N(name, version));
            document.cookie.split("; ").forEach(cookie => {
                const index = cookie.indexOf("=");
                const key = cookie.slice(0, index);
                if(key.startsWith(prefix)) {
                    document.cookie = `${key}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
                }
            });
            return;
        }
        
        if(driver == Reindexed.DRIVER_UNSYNC_MAP) {
            LIVE_UMAPS.delete(N(name, version));
            LIVE_UMAPS_EXP.delete(N(name, version));
            return;
        }
        
        if(driver == Reindexed.DRIVER_CUSTOM) {
            const cd = LIVE_CUSTOM_DRIVERS.get(N(name, version));
            return cd ? cd.drop() : undefined;
        }
        
        throw new Error("Invalid driver");
    }
}

}));
