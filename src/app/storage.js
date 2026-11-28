/* ================================================================
   ScenoPlan — Offline IndexedDB Auto-Save & Unload Guard
   ================================================================ */

const DB_NAME = 'scenoplan-offline-db';
const STORE_NAME = 'projects';
const AUTOSAVE_KEY = 'current-autosave';
const FALLBACK_LS_KEY = 'scenoplan_autosave_v1';

function openDB() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB unavailable'));
            return;
        }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB open error'));
    });
}

export async function saveAutosaveProject(serializedJson, projectName = 'Projet') {
    const record = {
        id: AUTOSAVE_KEY,
        projectName,
        json: serializedJson,
        updatedAt: Date.now()
    };

    try {
        const db = await openDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
        return record;
    } catch {
        if (typeof localStorage !== 'undefined') {
            try {
                localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(record));
                return record;
            } catch {
                return null;
            }
        }
        return null;
    }
}

export async function loadAutosaveProject() {
    try {
        const db = await openDB();
        const record = await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(AUTOSAVE_KEY);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
        db.close();
        if (record && record.json) return record;
    } catch {
        // Fallback to localStorage below
    }

    if (typeof localStorage !== 'undefined') {
        try {
            const raw = localStorage.getItem(FALLBACK_LS_KEY);
            if (raw) return JSON.parse(raw);
        } catch {
            return null;
        }
    }
    return null;
}

export async function clearAutosaveProject() {
    try {
        const db = await openDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(AUTOSAVE_KEY);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch {
        // ignore
    }
    if (typeof localStorage !== 'undefined') {
        try {
            localStorage.removeItem(FALLBACK_LS_KEY);
        } catch {
            // ignore
        }
    }
}
