const DB_NAME = "tsiptv-cache";
const STORE_NAME = "catalogs";
const DB_VERSION = 1;

function openDb() {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    return new Promise((resolve) => {
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: "profileId" });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

export async function getCachedCatalog(profileId) {
    if (!profileId) return null;
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, "readonly");
            const req = tx.objectStore(STORE_NAME).get(profileId);
            req.onsuccess = () => {
                db.close();
                resolve(req.result ? req.result.data : null);
            };
            req.onerror = () => {
                db.close();
                resolve(null);
            };
        } catch {
            db.close();
            resolve(null);
        }
    });
}

export async function setCachedCatalog(profileId, data) {
    if (!profileId || !data) return;
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).put({
                profileId,
                data,
                cachedAt: Date.now()
            });
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                resolve();
            };
        } catch {
            db.close();
            resolve();
        }
    });
}

export async function getCachedEpg(profileId) {
    if (!profileId) return null;
    return getCachedCatalog(`epg:${profileId}`);
}

export async function setCachedEpg(profileId, payload, cachedAt = Date.now()) {
    if (!profileId || !payload) return;
    return setCachedCatalog(`epg:${profileId}`, {
        profileId,
        urlHash: payload.urlHash || "",
        entries: payload.entries || [],
        nameIndex: payload.nameIndex || [],
        cachedAt
    });
}

export async function deleteCachedCatalog(profileId) {
    if (!profileId) return;
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).delete(profileId);
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                resolve();
            };
        } catch {
            db.close();
            resolve();
        }
    });
}
