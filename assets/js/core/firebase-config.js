/**
 * firebase-config.js — Capa de compatibilidad Firestore → Supabase
 * ─────────────────────────────────────────────────────────────────────────────
 * Todas las páginas cargan este archivo. Expone, de forma SINCRÓNICA y sin
 * dependencias externas (ni CDN, ni import dinámico), la misma API que usaban
 * los módulos construidos sobre Firestore:
 *
 *   db, collection, fsDoc, query, where, orderBy, limit,
 *   getDocs, getDoc, setDoc, updateDoc, addDoc, deleteDoc, onSnapshot,
 *   deleteField, increment, serverTimestamp, arrayUnion, arrayRemove,
 *   writeBatch, PanterRules, firebaseAuth y helpers de Auth.
 *
 * Datos: `public.web_colecciones` (tickets, foro, equipo, presencia, ...)
 *        `public.perfiles` (conductores de Nuestra Tierra, espejo del juego).
 *
 * La sincronización en vivo se hace por polling ligero (4 s) en onSnapshot,
 * de modo que no depende de la publication de Realtime ni de WebSockets.
 */
(function () {
    'use strict';

    if (window.__psDataLayerReady) return;
    window.__psDataLayerReady = true;

    const SUPABASE_URL = 'https://hndlwmvezampajbmpqae.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_Cw95N8YDQNhc4zDGTE__Yg_C_Xj0IP4';
    const REST = SUPABASE_URL + '/rest/v1';
    const AUTH = SUPABASE_URL + '/auth/v1';
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const AUTH_SESSION_KEY = 'ps_supabase_auth_session';
    const REMEMBER_KEY = 'ps_auth_remember';

    window.SUPABASE_URL = SUPABASE_URL;
    window.SUPABASE_KEY = SUPABASE_KEY;

    /* ── Utilidades ────────────────────────────────────────────────────────── */

    function genId() {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        }
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }

    function baseHeaders(extra) {
        const h = {
            'apikey': SUPABASE_KEY,
            'Authorization': 'Bearer ' + SUPABASE_KEY,
            'Content-Type': 'application/json'
        };
        return Object.assign(h, extra || {});
    }

    /* ── Sesión persistente (Recordarme) ─────────────────────────────────────
       Supabase guarda el refresh token en localStorage, igual que el SDK
       oficial. Así el móvil no vuelve a pedir correo/contraseña al cerrar
       el navegador o al perder la pestaña. El checkbox «Mantener la sesión
       iniciada» permite desactivarlo; por defecto está activo.
       ───────────────────────────────────────────────────────────────────────── */
    function readRememberFlag() {
        const box = document.querySelector('[data-auth-remember]');
        if (box && typeof box.checked === 'boolean') return box.checked;
        try { return localStorage.getItem(REMEMBER_KEY) !== '0'; } catch (e) { return true; }
    }

    function setRememberFlag(value) {
        try { localStorage.setItem(REMEMBER_KEY, value ? '1' : '0'); } catch (e) { /* ignore */ }
    }

    function getAuthSession() {
        try {
            const raw = localStorage.getItem(AUTH_SESSION_KEY);
            if (!raw) return null;
            const session = JSON.parse(raw);
            return session && session.access_token ? session : null;
        } catch (e) { return null; }
    }

    function saveAuthSession(session) {
        setRememberFlag(true);
        try {
            if (session && session.access_token) {
                localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
            }
        } catch (e) { /* ignore */ }
    }

    function clearAuthSession() {
        try { localStorage.removeItem(AUTH_SESSION_KEY); } catch (e) { /* ignore */ }
    }

    /** Llamada autenticada directa (usuario, no clave publishable). */
    async function authFetch(path, options) {
        const opts = options || {};
        const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
        const headers = {
            'apikey': SUPABASE_KEY,
            'Authorization': 'Bearer ' + (opts.accessToken || SUPABASE_KEY),
            'Content-Type': 'application/json'
        };
        const init = {
            method: opts.method || 'GET',
            headers: headers,
            mode: 'cors',
            cache: 'no-store',
            signal: controller ? controller.signal : undefined
        };
        if (opts.body !== undefined && opts.method !== 'GET') init.body = JSON.stringify(opts.body);
        try {
            const res = await fetch(path, init);
            if (!res.ok) {
                let detail = '';
                try { detail = await res.text(); } catch (e) { /* ignore */ }
                const err = new Error(detail || ('Auth HTTP ' + res.status));
                err.status = res.status;
                throw err;
            }
            if (res.status === 204) return null;
            const text = await res.text();
            return text ? JSON.parse(text) : null;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function refreshAuthSession(session) {
        if (!session || !session.refresh_token) return null;
        try {
            const next = await authFetch(AUTH + '/token?grant_type=refresh_token', {
                method: 'POST',
                body: { refresh_token: session.refresh_token }
            });
            return next && next.access_token ? next : null;
        } catch (e) { return null; }
    }

    /** Restaura la sesión al cargar la web: valida y renueva el token si hace falta. */
    async function restorePersistentSession() {
        let session = getAuthSession();
        if (!session) return null;
        const exp = Number(session.expires_at || 0);
        const needsRefresh = !exp || Date.now() >= (exp - 60) * 1000;
        if (needsRefresh) {
            session = await refreshAuthSession(session);
            if (!session) { clearAuthSession(); return null; }
            saveAuthSession(session);
        }
        let user = null;
        try {
            user = await authFetch(AUTH + '/user', { accessToken: session.access_token });
        } catch (e) {
            user = null;
        }
        if (!user || !user.id) {
            session = await refreshAuthSession(session);
            if (!session) { clearAuthSession(); return null; }
            saveAuthSession(session);
            try { user = await authFetch(AUTH + '/user', { accessToken: session.access_token }); }
            catch (e) { clearAuthSession(); return null; }
        }
        if (user && user.id && window.DiscordAuth && typeof window.DiscordAuth.adoptFirebaseUser === 'function') {
            window.DiscordAuth.adoptFirebaseUser(Object.assign({}, user, { uid: user.id }));
        }
        return user;
    }

    /* Control de concurrencia: varias suscripciones en vivo pueden pedir el
       mismo documento en el mismo tick. Se deduplican peticiones idénticas
       en vuelo y se limita el número de fetches simultáneos para evitar
       ERR_INSUFFICIENT_RESOURCES y la cascada de reintentos. */
    const MAX_REST_CONCURRENCY = 6;
    let restActive = 0;
    const restQueue = [];
    const inflightRest = new Map();

    /* Caché corta de lecturas: evita que varios módulos lancen el MISMO GET en
       el mismo ciclo, pero caduca antes del intervalo de los canales activos
       (1,5 s) para que el polling en vivo traiga datos nuevos de verdad. Las
       escrituras la invalidan de inmediato y las peticiones en vuelo se
       deduplican, así que no hay picos de red. */
    const GET_CACHE_TTL = 1200;
    const getCache = new Map();

    /* Configuración y roster cambian muy poco: sondearlos cada 4 s no aporta
       fluidez y mantiene la red ocupada. Tickets, foro y presencia siguen a
       4 s para que la conversación se sienta en vivo. */
    const SLOW_POLL_MS = 12000;
    const SLOW_POLL_COLLECTIONS = new Set([
        'roles_config', 'discord_role_mappings', 'equipo',
        'settings', 'sponsors', 'donations'
    ]);

    /* Conversación y presencia: son lo único que el usuario percibe como
       «en vivo». Se sondean más rápido que el resto (el ticker de 1 s redondea
       el intervalo efectivo a ~2 s) sin tocar las colecciones lentas. */
    const HOT_POLL_MS = 1500;
    const HOT_POLL_COLLECTIONS = new Set([
        'soporte_tickets', 'foro_temas', 'presencia'
    ]);

    function acquireRestSlot() {
        if (restActive < MAX_REST_CONCURRENCY) {
            restActive++;
            return Promise.resolve();
        }
        return new Promise(resolve => { restQueue.push(resolve); });
    }
    function releaseRestSlot() {
        if (restQueue.length) {
            const next = restQueue.shift();
            next();
            return;
        }
        restActive = Math.max(0, restActive - 1);
    }

    async function restRequestRaw(method, url, body, prefer) {
        const headers = baseHeaders(prefer ? { 'Prefer': prefer } : null);
        const payload = (body !== undefined && body !== null && method !== 'GET')
            ? JSON.stringify(body)
            : undefined;

        let lastError = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            const timeoutId = controller ? setTimeout(() => controller.abort(), 8000) : null;
            const init = {
                method: method,
                headers: headers,
                mode: 'cors',
                cache: 'no-store',
                signal: controller ? controller.signal : undefined
            };
            if (payload !== undefined) init.body = payload;
            try {
                try {
                    const res = await fetch(url, init);
                    if (!res.ok) {
                        let detail = '';
                        try { detail = await res.text(); } catch (e) { /* ignore */ }
                        try {
                            const j = JSON.parse(detail);
                            detail = j.message || j.msg || j.error_description || j.error || detail;
                        } catch (e) { /* ignore */ }
                        const err = new Error(detail || ('Supabase HTTP ' + res.status));
                        err.status = res.status;
                        // Los errores 4xx (RLS, validación) no se reintentan.
                        if (res.status >= 400 && res.status < 500) throw err;
                        lastError = err;
                        await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
                        continue;
                    }
                    if (res.status === 204) return null;
                    const text = await res.text();
                    if (!text) return null;
                    try { return JSON.parse(text); } catch (e) { return text; }
                } catch (e) {
                    if (e && e.status >= 400 && e.status < 500) throw e;
                    lastError = e;
                    if (attempt < 2) await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
                }
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }
        }
        const err = new Error('Supabase no disponible: ' + (lastError && lastError.message ? lastError.message : 'sin conexión'));
        err.offline = true;
        throw err;
    }

    async function restRequest(method, url, body, prefer) {
        if (method === 'GET') {
            const hit = getCache.get(url);
            if (hit && Date.now() - hit.at < GET_CACHE_TTL) return hit.data;
        }
        const key = [method, url, body === undefined ? '' : JSON.stringify(body), prefer || ''].join('|');
        if (inflightRest.has(key)) return inflightRest.get(key);
        const promise = (async () => {
            await acquireRestSlot();
            try {
                const result = await restRequestRaw(method, url, body, prefer);
                if (method === 'GET') {
                    getCache.set(url, { at: Date.now(), data: result });
                    if (getCache.size > 200) {
                        const now = Date.now();
                        getCache.forEach((v, k) => { if (now - v.at > GET_CACHE_TTL) getCache.delete(k); });
                    }
                } else {
                    getCache.clear();
                }
                return result;
            } finally {
                releaseRestSlot();
            }
        })().finally(() => { inflightRest.delete(key); });
        inflightRest.set(key, promise);
        return promise;
    }

    /* ── Mini cliente Supabase (REST + polling) ────────────────────────────── */

    class RestQuery {
        constructor(table, method) {
            this.table = table;
            this.method = method || 'GET';
            this.params = [];
            this.body = undefined;
            this.prefer = 'return=representation';
            this.single = false;
            this._promise = null;
        }
        select(cols) { this.method = 'GET'; this.params.push('select=' + encodeURIComponent(cols || '*')); return this; }
        eq(field, value) { this.params.push(field + '=eq.' + encodeURIComponent(String(value))); return this; }
        neq(field, value) { this.params.push(field + '=neq.' + encodeURIComponent(String(value))); return this; }
        gt(field, value) { this.params.push(field + '=gt.' + encodeURIComponent(String(value))); return this; }
        gte(field, value) { this.params.push(field + '=gte.' + encodeURIComponent(String(value))); return this; }
        lt(field, value) { this.params.push(field + '=lt.' + encodeURIComponent(String(value))); return this; }
        lte(field, value) { this.params.push(field + '=lte.' + encodeURIComponent(String(value))); return this; }
        or(expr) { this.params.push('or=' + encodeURIComponent('(' + expr + ')')); return this; }
        in(field, values) { this.params.push(field + '=in.(' + (values || []).map(v => encodeURIComponent(String(v))).join(',') + ')'); return this; }
        order(field, opts) {
            const dir = opts && opts.ascending === false ? 'desc' : 'asc';
            this.params.push('order=' + encodeURIComponent(field + '.' + dir));
            return this;
        }
        limit(n) { this.params.push('limit=' + Number(n)); return this; }
        maybeSingle() { this.single = true; return this; }
        single() { this.single = true; return this; }
        update(body) { this.method = 'PATCH'; this.body = body; return this; }
        insert(body) { this.method = 'POST'; this.body = body; return this; }
        upsert(body, opts) {
            this.method = 'POST';
            this.body = body;
            if (opts && opts.onConflict) this.params.push('on_conflict=' + encodeURIComponent(opts.onConflict));
            this.prefer = 'resolution=merge-duplicates,return=representation';
            return this;
        }
        delete() { this.method = 'DELETE'; this.prefer = 'return=minimal'; return this; }
        then(resolve, reject) { return this.execute().then(resolve, reject); }
        catch(fn) { return this.execute().catch(fn); }
        finally(fn) { return this.execute().finally(fn); }
        execute() {
            if (this._promise) return this._promise;
            const qs = this.params.length ? '?' + this.params.join('&') : '';
            const url = REST + '/' + encodeURIComponent(this.table) + qs;
            this._promise = restRequest(this.method, url, this.body, this.prefer)
                .then((data) => {
                    if (this.single) {
                        const row = Array.isArray(data) ? (data[0] || null) : (data || null);
                        return { data: row, error: null };
                    }
                    return { data: data === null ? [] : data, error: null };
                })
                .catch((err) => ({ data: null, error: err }));
            return this._promise;
        }
    }

    // Un único ticker para todos los canales: una sola fuente de sondeo.
    // Las emisiones se escalonan para que todas las suscripciones NO consulten
    // Supabase en el mismo instante (eso era lo que saturaba la web y hacía
    // que los tickets tardaran en crearse o que la pestaña se colgara).
    const channels = new Set();
    const lastChannelEmit = new WeakMap();
    let channelTimer = null;
    let resumeBoostTicks = 0;
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') resumeBoostTicks = 1;
        });
    }
    function startChannelTicker() {
        if (channelTimer) return;
        channelTimer = setInterval(() => {
            const now = Date.now();
            // Cada canal respeta su propio intervalo (1,5 s en conversación,
            // 12 s en configuración). Si la pestaña está oculta no se consulta
            // ni se repinta nada, como antes.
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            const due = Array.from(channels).filter((ch) =>
                ch.active && now - (lastChannelEmit.get(ch) || 0) >= (ch.intervalMs || 4000));
            if (!due.length) return;
            // Al volver del segundo plano se ponen al día TODOS los canales en
            // un solo tick. En régimen se reparten en dos ticks (con 6 slots
            // REST y dedup de peticiones no saturaba, pero sí retrasaba 4 s).
            const boost = resumeBoostTicks > 0;
            if (boost) resumeBoostTicks = 0;
            const batch = boost ? due.length : Math.max(1, Math.ceil(due.length / 2));
            const payload = { eventType: '*', new: {}, old: {} };
            for (let i = 0; i < batch; i++) {
                const ch = due[i];
                lastChannelEmit.set(ch, now);
                ch.callbacks.forEach((cb) => { try { cb(payload); } catch (e) { /* ignore */ } });
            }
        }, 1000);
    }

    class RestChannel {
        constructor(name) {
            this.name = name;
            this.callbacks = [];
            this.active = false;
        }
        on(type, filter, cb) {
            if (typeof filter === 'function') { cb = filter; }
            if (typeof cb === 'function') this.callbacks.push(cb);
            return this;
        }
        subscribe() {
            this.active = true;
            channels.add(this);
            startChannelTicker();
            return this;
        }
        unsubscribe() {
            this.active = false;
            channels.delete(this);
            return this;
        }
    }

    const authClient = {
        async signOut() {
            try {
                const session = getAuthSession();
                await authFetch(AUTH + '/logout', {
                    method: 'POST',
                    body: {},
                    accessToken: session ? session.access_token : null
                });
            } catch (e) { /* ignore */ }
            clearAuthSession();
            return { error: null };
        },
        async signInWithOAuth(options) {
            const provider = options && options.provider ? options.provider : 'discord';
            if (provider === 'discord' && window.DiscordAuth && window.DiscordAuth.login) {
                return window.DiscordAuth.login();
            }
            return { error: new Error('Proveedor no disponible') };
        },
        async signInWithPassword(credentials) {
            return restRequest('POST', AUTH + '/token?grant_type=password', credentials, null)
                .then((data) => {
                    const remember = readRememberFlag();
                    setRememberFlag(remember);
                    if (data && data.access_token && remember) saveAuthSession(data);
                    else clearAuthSession();
                    return { data: { user: data && data.user ? data.user : null, session: data }, error: null };
                })
                .catch((error) => ({ data: null, error }));
        },
        async signUp(credentials) {
            return restRequest('POST', AUTH + '/signup', credentials, null)
                .then((data) => {
                    const remember = readRememberFlag();
                    setRememberFlag(remember);
                    const session = data && data.session ? data.session : data;
                    if (session && session.access_token && remember) saveAuthSession(session);
                    return { data: { user: data && data.user ? data.user : null }, error: null };
                })
                .catch((error) => ({ data: null, error }));
        },
        async resetPasswordForEmail(email) {
            return restRequest('POST', AUTH + '/recover', { email: email }, null)
                .then(() => ({ error: null }))
                .catch((error) => ({ error }));
        },
        async updateUser(options) {
            return restRequest('PUT', AUTH + '/user', (options && options.data) || {}, null)
                .then((data) => ({ data: { user: data }, error: null }))
                .catch((error) => ({ data: null, error }));
        },
        async getUser() {
            const session = getAuthSession();
            if (session && session.access_token) {
                try {
                    const user = await authFetch(AUTH + '/user', { accessToken: session.access_token });
                    return { data: { user }, error: null };
                } catch (e) { /* se renueva en restorePersistentSession */ }
            }
            return restRequest('GET', AUTH + '/user', null, null)
                .then((data) => ({ data: { user: data }, error: null }))
                .catch((error) => ({ data: null, error }));
        },
        onAuthStateChange() {
            return { data: { subscription: { unsubscribe() {} } } };
        }
    };

    const supabase = {
        from(table) { return new RestQuery(table, 'GET'); },
        channel(name) { return new RestChannel(name || genId()); },
        removeChannel(channel) { if (channel && typeof channel.unsubscribe === 'function') channel.unsubscribe(); },
        auth: authClient
    };

    window.supabaseClient = supabase;

    /* ── Mapeo perfiles (juego) ↔ conductores (web) ───────────────────────── */

    function getNestedValue(obj, path) {
        if (!obj || !path) return undefined;
        const parts = String(path).split('.');
        let cur = obj;
        for (const p of parts) {
            if (cur == null || typeof cur !== 'object') return undefined;
            cur = cur[p];
        }
        return cur;
    }

    function applyDotUpdates(base, updates) {
        const out = { ...(base || {}) };
        for (const [k, v] of Object.entries(updates || {})) {
            if (k.includes('.')) {
                const parts = k.split('.');
                let cur = out;
                for (let i = 0; i < parts.length - 1; i++) {
                    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
                    else cur[parts[i]] = { ...cur[parts[i]] };
                    cur = cur[parts[i]];
                }
                cur[parts[parts.length - 1]] = v;
            } else {
                out[k] = v;
            }
        }
        return out;
    }

    // Resuelve marcadores compatibles con Firestore antes de escribir en JSON.
    function resolveValue(value, current) {
        if (value && value.__sentinel === 'deleteField') return DELETE_FIELD;
        if (value && value.__sentinel === 'increment') {
            const prev = Number(current);
            return (Number.isFinite(prev) ? prev : 0) + Number(value.amount || 0);
        }
        if (value && value.__sentinel === 'serverTimestamp') return new Date().toISOString();
        if (value && value.__sentinel === 'arrayUnion') {
            const arr = Array.isArray(current) ? current.slice() : [];
            (value.values || []).forEach(v => { if (!arr.some(x => JSON.stringify(x) === JSON.stringify(v))) arr.push(v); });
            return arr;
        }
        if (value && value.__sentinel === 'arrayRemove') {
            const arr = Array.isArray(current) ? current.slice() : [];
            return arr.filter(x => !(value.values || []).some(v => JSON.stringify(x) === JSON.stringify(v)));
        }
        return value;
    }

    // Devuelve un objeto sin las claves marcadas para borrado.
    function cleanForWrite(data, existing) {
        const out = {};
        for (const [k, v] of Object.entries(data || {})) {
            if (v && v.__sentinel === 'deleteField') continue;
            out[k] = resolveValue(v, existing ? existing[k] : undefined);
        }
        return out;
    }

    function mapPerfilRowToWeb(row) {
        if (!row) return null;
        const webData = (row.web_data && typeof row.web_data === 'object') ? row.web_data : {};
        const id = row.web_uid || row.id;
        const nombre = row.nombre || webData.nombre_usuario || webData.username || webData.displayName || row.discord_usuario || '';
        const avatarUrl = row.avatar_url || webData.avatarUrl || webData.avatarImg || webData.photoURL || '';
        return {
            ...webData,
            id,
            uid: id,
            supabaseId: row.id,
            numero_id: Number(row.numero_id || 0),
            nombre_usuario: nombre,
            username: webData.username || row.discord_usuario || nombre,
            displayName: webData.displayName || nombre,
            email: row.correo || webData.email || '',
            correo: row.correo || webData.email || '',
            discord_usuario: row.discord_usuario || webData.discord_usuario || '',
            discordUsername: row.discord_usuario || webData.discordUsername || '',
            discordId: row.discord_id || webData.discordId || null,
            proveedor: row.proveedor || webData.proveedor || '',
            coins: Number(row.monedas ?? webData.coins ?? 0),
            saldo: Number(row.monedas ?? webData.saldo ?? 0),
            dinero: Number(row.monedas ?? webData.dinero ?? 0),
            esmeraldas: Number(row.esmeraldas ?? webData.esmeraldas ?? 0),
            emeralds: Number(row.esmeraldas ?? webData.emeralds ?? 0),
            nivel: Number(row.nivel ?? webData.nivel ?? 0),
            experiencia: Number(row.experiencia ?? webData.experiencia ?? 0),
            pase_elite_activo: Boolean(row.pase_elite_activo ?? webData.pase_elite_activo),
            pase_elite_desde: row.pase_elite_desde || webData.pase_elite_desde || '',
            pase_elite_ultimo_reclamo: row.pase_elite_ultimo_reclamo || webData.pase_elite_ultimo_reclamo || '',
            pase_elite_dias_reclamados: Number(row.pase_elite_dias_reclamados ?? webData.pase_elite_dias_reclamados ?? 0),
            vehiculos_comprados: row.vehiculos_comprados || webData.vehiculos_comprados || {},
            vehiculos_personalizados: row.vehiculos_personalizados || webData.vehiculos_personalizados || {},
            licencias: row.licencias || webData.licencias || {},
            role: row.role || webData.role || 'usuario',
            avatar: webData.avatar || '😊',
            avatarUrl,
            avatarImg: avatarUrl,
            photoURL: avatarUrl,
            betaTesterStatus: row.beta_tester_status || webData.betaTesterStatus || '',
            updatedAt: row.actualizado_en || webData.updatedAt || '',
            _source: 'perfiles'
        };
    }

    function splitWebPayloadForPerfil(payload, existingRow) {
        const prevWeb = (existingRow && existingRow.web_data && typeof existingRow.web_data === 'object') ? existingRow.web_data : {};
        const webData = { ...prevWeb, ...payload };
        delete webData.uid;
        delete webData.discordId;
        delete webData.avatarUrl;
        delete webData.avatarImg;
        delete webData.photoURL;
        const patch = {
        actualizado_en: new Date().toISOString(),
        web_data: webData
    };

        if (payload.uid && !UUID_RE.test(payload.uid)) patch.web_uid = String(payload.uid);
        if (payload.discordId != null) patch.discord_id = String(payload.discordId);
        if (payload.email != null || payload.correo != null) patch.correo = String(payload.email || payload.correo);
        if (payload.discord_usuario != null || payload.discordUsername != null || payload.username != null) {
            const du = payload.discord_usuario ?? payload.discordUsername ?? payload.username;
            if (du) patch.discord_usuario = String(du);
        }
        if (!existingRow || !existingRow.nombre) {
            const n = payload.displayName || payload.nombre_usuario || payload.username;
            if (n) patch.nombre = String(n);
        }
        if (payload.role != null) patch.role = String(payload.role);
        if (payload.avatarUrl != null || payload.avatarImg != null || payload.photoURL != null) {
            patch.avatar_url = String(payload.avatarUrl || payload.avatarImg || payload.photoURL);
        }
        if (payload.betaTesterStatus != null) patch.beta_tester_status = String(payload.betaTesterStatus);
        if (payload.coins !== undefined || payload.monedas !== undefined || payload.saldo !== undefined) {
            const val = Number(payload.monedas ?? payload.coins ?? payload.saldo);
            if (Number.isFinite(val)) patch.monedas = Math.trunc(val);
        }
        if (payload.esmeraldas !== undefined || payload.emeralds !== undefined) {
            const val = Number(payload.esmeraldas ?? payload.emeralds);
            if (Number.isFinite(val)) patch.esmeraldas = Math.trunc(val);
        }
        return patch;
    }

    async function findPerfilRow(id, hints) {
        hints = hints || {};
        const filters = [];
        if (id && UUID_RE.test(id)) filters.push(`id.eq.${id}`);
        if (id) filters.push(`web_uid.eq.${id}`);
        const dId = hints.discordId || (String(id || '').startsWith('discord_') ? String(id).slice(8) : null);
        if (dId) filters.push(`discord_id.eq.${dId}`);
        const email = hints.email || hints.correo;
        if (email) filters.push(`correo.ilike.${email}`);
        const dUser = hints.discord_usuario || hints.discordUsername || hints.username;
        if (dUser) filters.push(`discord_usuario.ilike.${dUser}`);

        if (filters.length === 0) return null;
        const { data, error } = await supabase.from('perfiles').select('*').or(filters.join(',')).limit(1);
        if (error || !Array.isArray(data) || data.length === 0) return null;
        return data[0];
    }

    /* ── Referencias y snapshots compatibles ───────────────────────────────── */

    function makeDocRef(collectionName, id) {
        return {
            __type: 'doc',
            collection: collectionName,
            id: id || genId(),
            path: `${collectionName}/${id || ''}`
        };
    }

    function makeSnapshot(docRef, data) {
        const exists = data !== null && data !== undefined;
        return {
            id: docRef.id,
            ref: docRef,
            exists: () => exists,
            data: () => (exists ? { ...data } : undefined)
        };
    }

    function makeQuerySnapshot(items, collectionName) {
        const docs = items.map((item) => {
            const ref = makeDocRef(collectionName, item.id);
            const payload = { ...item };
            return {
                id: item.id,
                ref,
                exists: () => true,
                data: () => ({ ...payload })
            };
        });
        return {
            docs,
            empty: docs.length === 0,
            size: docs.length,
            forEach: (cb) => docs.forEach((d) => cb(d))
        };
    }

    function matchesConstraint(item, c) {
        if (!c || c.__type !== 'where') return true;
        const val = getNestedValue(item, c.field);
        switch (c.op) {
            case '==': return val === c.value;
            case '!=': return val !== c.value;
            case '<': return val < c.value;
            case '<=': return val <= c.value;
            case '>': return val > c.value;
            case '>=': return val >= c.value;
            case 'in': return Array.isArray(c.value) && c.value.includes(val);
            case 'array-contains': return Array.isArray(val) && val.includes(c.value);
            case 'array-contains-any': return Array.isArray(val) && Array.isArray(c.value) && c.value.some((v) => val.includes(v));
            default: return true;
        }
    }

    function applyConstraints(items, constraints) {
        let result = items.slice();
        const wheres = constraints.filter((c) => c && c.__type === 'where');
        if (wheres.length) result = result.filter((item) => wheres.every((w) => matchesConstraint(item, w)));
        const orders = constraints.filter((c) => c && c.__type === 'orderBy');
        if (orders.length) {
            result.sort((a, b) => {
                for (const o of orders) {
                    const va = getNestedValue(a, o.field);
                    const vb = getNestedValue(b, o.field);
                    if (va === vb) continue;
                    if (va == null) return o.dir === 'desc' ? 1 : -1;
                    if (vb == null) return o.dir === 'desc' ? -1 : 1;
                    const cmp = va < vb ? -1 : 1;
                    return o.dir === 'desc' ? -cmp : cmp;
                }
                return 0;
            });
        }
        const lim = constraints.find((c) => c && c.__type === 'limit');
        if (lim && Number.isFinite(lim.n)) result = result.slice(0, lim.n);
        return result;
    }

    async function fetchCollectionItems(collectionName) {
        const byKey = new Map();

        if (collectionName === 'conductores') {
            const [perfilesRes, webRes] = await Promise.all([
                supabase.from('perfiles').select('*'),
                supabase.from('web_colecciones').select('*').eq('coleccion', 'conductores')
            ]);

            if (!webRes.error && Array.isArray(webRes.data)) {
                for (const r of webRes.data) {
                    byKey.set(r.id, { ...(r.datos || {}), id: r.id, uid: r.id });
                }
            }
            if (!perfilesRes.error && Array.isArray(perfilesRes.data)) {
                for (const row of perfilesRes.data) {
                    const mapped = mapPerfilRowToWeb(row);
                    const existing = byKey.get(mapped.id) || {};
                    byKey.set(mapped.id, { ...existing, ...mapped });
                }
            }
            if (webRes.error && perfilesRes.error) {
                console.warn('[Supabase] No se pudo leer conductores:', webRes.error.message || perfilesRes.error.message);
            }
            return [...byKey.values()];
        }

        const { data, error } = await supabase.from('web_colecciones').select('*').eq('coleccion', collectionName);
        if (error) {
            console.warn(`[Supabase] Error leyendo colección "${collectionName}":`, error.message);
            return [];
        }
        return (data || []).map((r) => ({ ...(r.datos || {}), id: r.id }));
    }

    async function getDocImpl(docRef) {
        if (!docRef || docRef.__type !== 'doc') return makeSnapshot({ id: '' }, null);
        const col = docRef.collection;
        const id = docRef.id;

        if (col === 'conductores') {
            const perfil = await findPerfilRow(id);
            const { data: webRow } = await supabase.from('web_colecciones').select('*')
                .eq('coleccion', 'conductores').eq('id', id).maybeSingle();
            if (perfil) {
                const merged = { ...((webRow && webRow.datos) || {}), ...mapPerfilRowToWeb(perfil) };
                return makeSnapshot(docRef, merged);
            }
            if (webRow) return makeSnapshot(docRef, { ...(webRow.datos || {}), id: webRow.id, uid: webRow.id });
            return makeSnapshot(docRef, null);
        }

        const { data, error } = await supabase.from('web_colecciones').select('*')
            .eq('coleccion', col).eq('id', id).maybeSingle();
        if (error || !data) return makeSnapshot(docRef, null);
        return makeSnapshot(docRef, { ...(data.datos || {}), id: data.id });
    }

    async function setDocImpl(docRef, data, options) {
        if (!docRef || docRef.__type !== 'doc') throw new Error('Referencia de documento inválida');
        const col = docRef.collection;
        const id = docRef.id;
        const merge = Boolean(options && options.merge);
        let nextData = cleanForWrite(data || {}, null);

        if (col === 'conductores') {
            const perfil = await findPerfilRow(id, nextData);
            if (perfil) {
                const patch = splitWebPayloadForPerfil(nextData, perfil);
                const { error } = await supabase.from('perfiles').update(patch).eq('id', perfil.id);
                if (!error) return;
            }
        }

        if (merge) {
            const { data: existing } = await supabase.from('web_colecciones').select('datos')
                .eq('coleccion', col).eq('id', id).maybeSingle();
            if (existing && existing.datos) {
                const base = { ...existing.datos };
                Object.keys(data || {}).forEach((k) => {
                    if (data[k] && data[k].__sentinel === 'deleteField') delete base[k];
                });
                nextData = cleanForWrite({ ...base, ...nextData }, existing.datos);
            }
        }

        const { error } = await supabase.from('web_colecciones').upsert({
            coleccion: col,
            id: id,
            datos: nextData,
            actualizado_en: new Date().toISOString()
        }, { onConflict: 'coleccion,id' });

        if (error) throw new Error(error.message);
    }

    async function updateDocImpl(docRef, updates) {
        if (!docRef || docRef.__type !== 'doc') throw new Error('Referencia de documento inválida');
        const col = docRef.collection;
        const id = docRef.id;

        let base = {};
        if (col === 'conductores') {
            const perfil = await findPerfilRow(id, updates);
            if (perfil) {
                const resolved = cleanForWrite(updates || {}, perfil.web_data || {});
                const merged = applyDotUpdates(perfil.web_data || {}, resolved);
                const patch = splitWebPayloadForPerfil(merged, perfil);
                const { error } = await supabase.from('perfiles').update(patch).eq('id', perfil.id);
                if (!error) return;
            }
        }

        const { data: existingRow } = await supabase.from('web_colecciones').select('datos')
            .eq('coleccion', col).eq('id', id).maybeSingle();
        base = (existingRow && existingRow.datos) || {};
        Object.keys(updates || {}).forEach((k) => {
            if (updates[k] && updates[k].__sentinel === 'deleteField') delete base[k];
        });
        const resolved = cleanForWrite(updates || {}, base);
        const merged = applyDotUpdates(base, resolved);

        const { error } = await supabase.from('web_colecciones').upsert({
            coleccion: col,
            id: id,
            datos: merged,
            actualizado_en: new Date().toISOString()
        }, { onConflict: 'coleccion,id' });
        if (error) throw new Error(error.message);
    }

    async function addDocImpl(colRef, data) {
        const id = genId();
        const ref = makeDocRef(colRef.name, id);
        await setDocImpl(ref, { ...(data || {}), id }, { merge: false });
        return ref;
    }

    async function deleteDocImpl(docRef) {
        const { error } = await supabase.from('web_colecciones').delete()
            .eq('coleccion', docRef.collection).eq('id', docRef.id);
        if (error) throw new Error(error.message);
    }

    async function getDocsImpl(target) {
        const isQuery = target && target.__type === 'query';
        const colName = isQuery ? target.collection : (target && target.name);
        if (!colName) return makeQuerySnapshot([], '');
        const constraints = isQuery ? target.constraints : [];
        const items = await fetchCollectionItems(colName);
        return makeQuerySnapshot(applyConstraints(items, constraints), colName);
    }

    /* Varios módulos observan el mismo dato (equipo, roles_config, perfil…).
       Crear un canal por suscripción hacía que el ticker sondeara el mismo
       documento varias veces con desfase. Agrupamos suscriptores por objetivo
       para que un único sondeo sirva a todos. */
    const sharedSnapshotChannels = new Map();

    /* El polling devuelve el MISMO documento cada 4/12 s. Sin comparar antes
       de emitir, todos los módulos repintaban su lista completa y la web
       "parpadeaba" aunque no hubiera cambios reales. Serialización estable
       (claves ordenadas) para que el orden de las propiedades no cuente como
       cambio. */
    function stableSerialize(value) {
        if (value === null || typeof value !== 'object') {
            const json = JSON.stringify(value);
            return json === undefined ? 'null' : json;
        }
        if (Array.isArray(value)) {
            return '[' + value.map(stableSerialize).join(',') + ']';
        }
        return '{' + Object.keys(value).sort().map(key =>
            JSON.stringify(key) + ':' + stableSerialize(value[key])
        ).join(',') + '}';
    }

    function snapshotFingerprint(snap) {
        if (!snap) return 'null';
        if (Array.isArray(snap.docs)) {
            return 'col|' + snap.docs.map(docSnap => {
                let data = null;
                try { data = docSnap.data(); } catch (e) { data = null; }
                return stableSerialize([docSnap.id, data]);
            }).join('|');
        }
        let data = null;
        try {
            data = (typeof snap.exists === 'function' && snap.exists()) ? snap.data() : null;
        } catch (e) { data = null; }
        return 'doc|' + String(snap.id || '') + '|' + stableSerialize(data);
    }

    function snapshotTargetKey(target) {
        if (!target) return 'none';
        if (target.__type === 'doc') return 'doc|' + target.collection + '|' + target.id;
        if (target.__type === 'query') {
            const parts = (target.constraints || []).map(c => {
                if (!c) return '';
                if (c.__type === 'where') return [c.field, c.op, String(c.value)].join(':');
                if (c.__type === 'limit') return 'limit:' + c.n;
                if (c.__type === 'orderBy') return 'order:' + c.field + ':' + c.dir;
                return '';
            });
            return 'query|' + target.collection + '|' + parts.join('&');
        }
        return 'col|' + (target.name || '');
    }

    function getSharedSnapshotChannel(target, key) {
        let entry = sharedSnapshotChannels.get(key);
        if (entry) return entry;

        const listeners = new Set();
        let lastSnapshot = null;
        let lastFingerprint = null;
        let hasSnapshot = false;
        let emitTimer = null;

        const broadcast = (snap, err) => {
            listeners.forEach(sub => {
                try {
                    if (err) {
                        if (typeof sub.onError === 'function') sub.onError(err);
                    } else if (typeof sub.onNext === 'function') {
                        sub.onNext(snap);
                    }
                } catch (e) { /* ignore */ }
            });
        };

        const emit = async () => {
            if (!listeners.size) return;
            emitTimer = null;
            try {
                const snap = (target && target.__type === 'doc')
                    ? await getDocImpl(target)
                    : await getDocsImpl(target);
                if (!listeners.size) return;
                const fingerprint = snapshotFingerprint(snap);
                // Sólo repintar cuando el dato cambió de verdad.
                if (hasSnapshot && fingerprint === lastFingerprint) return;
                lastFingerprint = fingerprint;
                lastSnapshot = snap;
                hasSnapshot = true;
                broadcast(snap, null);
            } catch (err) {
                if (listeners.size) broadcast(null, err);
            }
        };

        const scheduleEmit = () => {
            clearTimeout(emitTimer);
            emitTimer = setTimeout(emit, 180);
        };

        const colName = target && target.__type === 'doc'
            ? target.collection
            : (target && target.__type === 'query' ? target.collection : target && target.name);
        const channel = supabase.channel('rt_' + key.replace(/[^a-z0-9]/gi, '_').slice(0, 40));
        channel.on('postgres_changes', { event: '*', schema: 'public', table: 'web_colecciones' }, scheduleEmit);
        if (colName === 'conductores') {
            channel.on('postgres_changes', { event: '*', schema: 'public', table: 'perfiles' }, scheduleEmit);
        }
        const isHotCollection = Array.from(HOT_POLL_COLLECTIONS).some(name =>
            colName === name || colName.startsWith(name + '/'));
        channel.intervalMs = isHotCollection
            ? HOT_POLL_MS
            : (SLOW_POLL_COLLECTIONS.has(colName) ? SLOW_POLL_MS : 4000);
        channel.subscribe();
        lastChannelEmit.set(channel, Date.now());

        entry = {
            listeners,
            collection: colName,
            add(sub) {
                listeners.add(sub);
                if (hasSnapshot) {
                    try { if (typeof sub.onNext === 'function') sub.onNext(lastSnapshot); } catch (e) { /* ignore */ }
                }
            },
            remove(sub) {
                listeners.delete(sub);
                clearTimeout(emitTimer);
                if (!listeners.size) {
                    channel.unsubscribe();
                    sharedSnapshotChannels.delete(key);
                }
            },
            start() { emit(); },
            /* Fuerza un sondeo inmediato de este canal compartido. Se usa tras
               escribir para que quien pulsa vea el dato confirmado sin esperar
               al siguiente tick; el fingerprint sigue evitando repintados. */
            poll() {
                lastChannelEmit.set(channel, Date.now());
                if (!emitTimer) emit();
            }
        };
        sharedSnapshotChannels.set(key, entry);
        return entry;
    }

    /* Sondeo bajo demanda. Acepta una colección («soporte_tickets» también
       cubre sus subcolecciones) o una clave completa de canal compartido. */
    window.__psPollCollection = function (name) {
        if (!name) return 0;
        let count = 0;
        sharedSnapshotChannels.forEach((entry) => {
            const col = entry.collection || '';
            if (col !== name && !col.startsWith(name + '/')) return;
            count++;
            try { entry.poll(); } catch (e) { /* noop */ }
        });
        return count;
    };

    function onSnapshotImpl(target, onNext, onError) {
        const key = snapshotTargetKey(target);
        const entry = getSharedSnapshotChannel(target, key);
        const sub = { onNext, onError };
        const first = entry.listeners.size === 0;
        entry.add(sub);
        if (first) entry.start();
        return () => entry.remove(sub);
    }

    /* ── Marcadores compatibles con Firestore ──────────────────────────────── */

    const DELETE_FIELD = { __sentinel: 'deleteField' };
    const deleteField = () => ({ __sentinel: 'deleteField' });
    const increment = (n) => ({ __sentinel: 'increment', amount: Number(n || 0) });
    const serverTimestamp = () => ({ __sentinel: 'serverTimestamp' });
    const arrayUnion = (...values) => ({ __sentinel: 'arrayUnion', values });
    const arrayRemove = (...values) => ({ __sentinel: 'arrayRemove', values });

    function writeBatch() {
        const ops = [];
        return {
            set(ref, data, opts) { ops.push(() => setDocImpl(ref, data, opts)); return this; },
            update(ref, data) { ops.push(() => updateDocImpl(ref, data)); return this; },
            delete(ref) { ops.push(() => deleteDocImpl(ref)); return this; },
            async commit() {
                const results = [];
                for (const op of ops) {
                    try { results.push(await op()); }
                    catch (e) { results.push(e); }
                }
                return results;
            }
        };
    }

    /* ── API global (API compatible con Firestore) ─────────────────────────── */

    window.db = { __isSupabase: true, __isRest: true, client: supabase, url: SUPABASE_URL };
    window.collection = (_db, ...segments) => ({ __type: 'collection', name: segments.join('/') });
    window.fsDoc = (dbOrCol, ...segments) => {
        if (dbOrCol && dbOrCol.__type === 'collection') {
            return makeDocRef(dbOrCol.name, segments[0] || genId());
        }
        const col = segments.slice(0, -1).join('/');
        const id = segments[segments.length - 1] || genId();
        return makeDocRef(col, id);
    };
    window.where = (field, op, value) => ({ __type: 'where', field, op, value });
    window.orderBy = (field, dir) => ({ __type: 'orderBy', field, dir: dir || 'asc' });
    window.limit = (n) => ({ __type: 'limit', n });
    window.query = (colRef, ...constraints) => ({
        __type: 'query',
        collection: colRef && colRef.name,
        constraints
    });

    window.getDocs = getDocsImpl;
    window.getDoc = getDocImpl;
    window.setDoc = setDocImpl;
    window.updateDoc = updateDocImpl;
    window.addDoc = addDocImpl;
    window.deleteDoc = deleteDocImpl;
    window.onSnapshot = onSnapshotImpl;

    window.deleteField = deleteField;
    window.increment = increment;
    window.serverTimestamp = serverTimestamp;
    window.arrayUnion = arrayUnion;
    window.arrayRemove = arrayRemove;
    window.writeBatch = writeBatch;

    window.PanterRules = {
        async check(options) {
            const result = { ok: false, colecciones: {}, perfiles: false, error: null, modo: 'rest' };
            try {
                const [web, perf] = await Promise.all([
                    supabase.from('web_colecciones').select('id').limit(1),
                    supabase.from('perfiles').select('id').limit(1)
                ]);
                result.colecciones = { ok: !web.error, error: web.error ? web.error.message : null };
                result.perfiles = !perf.error;
                result.ok = !web.error && !perf.error;
                if (options && options.write) {
                    const testId = '__diag_' + genId();
                    const { error } = await supabase.from('web_colecciones').upsert({
                        coleccion: '__diag__', id: testId, datos: { ok: true }
                    }, { onConflict: 'coleccion,id' });
                    result.escritura = !error;
                    if (!error) await supabase.from('web_colecciones').delete().eq('coleccion', '__diag__').eq('id', testId);
                    result.ok = result.ok && result.escritura;
                }
            } catch (e) {
                result.error = e && e.message ? e.message : String(e);
            }
            return result;
        },
        describe() {
            return {
                backend: 'Supabase REST',
                url: SUPABASE_URL,
                colecciones: 'web_colecciones',
                conductores: 'perfiles',
                realtime: 'polling 4s'
            };
        }
    };

    /* ── Compatibilidad de Auth (Discord es la fuente principal) ───────────── */

    if (!Object.getOwnPropertyDescriptor(window, 'auth')) {
        Object.defineProperty(window, 'auth', {
            get: () => (window.DiscordAuth ? window.DiscordAuth.getUser() : null),
            configurable: true
        });
    }

    window.signOut = async (...args) => {
        try {
            if (window.DiscordAuth && window.DiscordAuth.logout) await window.DiscordAuth.logout();
            else await authClient.signOut(...args);
        } finally {
            clearAuthSession();
        }
    };

    // Cualquier salida (nav, perfil, panel) invalida también el token guardado.
    if (window.DiscordAuth && typeof window.DiscordAuth.logout === 'function') {
        const discordLogout = window.DiscordAuth.logout.bind(window.DiscordAuth);
        window.DiscordAuth.logout = async (...args) => {
            const result = await discordLogout(...args);
            clearAuthSession();
            return result;
        };
    }
    window.onAuthStateChanged = (_authObj, callback) => {
        const cb = typeof _authObj === 'function' ? _authObj : callback;
        if (window.DiscordAuth && typeof window.DiscordAuth.onAuthStateChanged === 'function') {
            return window.DiscordAuth.onAuthStateChanged(cb);
        }
        return () => {};
    };

    window.SupabaseAuthHelper = {
        signInWithOAuth: (provider) => authClient.signInWithOAuth({ provider }),
        restore: () => restorePersistentSession()
    };

    window.firebaseAuth = {
        get currentUser() {
            return (window.DiscordAuth && window.DiscordAuth.getUser && window.DiscordAuth.getUser()) || null;
        }
    };

    window.signInWithEmailAndPassword = async (_auth, email, password) => {
        const { data, error } = await authClient.signInWithPassword({ email, password });
        if (error) throw error;
        const rawUser = data && data.user ? data.user : null;
        const user = rawUser ? { ...rawUser, uid: rawUser.id } : null;
        // La sesión unificada de la web debe adoptarse aquí: sin esto el
        // modal parecía iniciar sesión pero al recargar volvía a pedir cla-
        // ves. adoptFirebaseUser persiste el usuario y emite el cambio.
        if (user && window.DiscordAuth && typeof window.DiscordAuth.adoptFirebaseUser === 'function') {
            window.DiscordAuth.adoptFirebaseUser(user);
        }
        return { user };
    };
    window.createUserWithEmailAndPassword = async (_auth, email, password) => {
        const { data, error } = await authClient.signUp({ email, password });
        if (error) throw error;
        return { user: data && data.user ? { ...data.user, uid: data.user.id } : null };
    };
    window.sendPasswordResetEmail = async (_auth, email) => {
        const { error } = await authClient.resetPasswordForEmail(email);
        if (error) throw error;
    };
    window.updateProfile = async (_user, updates) => {
        const { error } = await authClient.updateUser({ data: updates || {} });
        if (error) throw error;
    };
    window.GoogleAuthProvider = class { constructor() { this.provider = 'google'; } setCustomParameters() {} };
    window.OAuthProvider = class { constructor(id) { this.provider = String(id || 'discord').replace('.com', ''); } };
    window.signInWithPopup = async (_auth, providerObj) => {
        const prov = providerObj && providerObj.provider ? providerObj.provider : 'google';
        return authClient.signInWithOAuth({ provider: prov });
    };

    // Los globals ya están disponibles de forma síncrona para quien los
    // consulte directamente. Los eventos se difieren a DOMContentLoaded para
    // que los módulos cargados en <body> puedan registrar sus listeners
    // (varios sistemas dependen de `firebaseReady` para arrancar).
    function fireReady() {
        document.dispatchEvent(new Event('supabaseReady'));
        document.dispatchEvent(new Event('firebaseReady'));
        // Solo hay algo que restaurar si el usuario marcó «Recordarme».
        // Se ejecuta en silencio: si falla, la sesión local Discord sigue
        // vigente y no se muestra ningún error al visitante.
        restorePersistentSession().catch(() => {});
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fireReady, { once: true });
    } else {
        setTimeout(fireReady, 0);
    }

    // =========================================================================
    // SISTEMA DE NOTIFICACIONES GLOBALES (Automotive Glassmorphism)
    // =========================================================================
    (function initGlobalNotifications() {
        var DISMISSED_KEY = 'nt_dismissed_notifications_v1';

        function getDismissed() {
            try {
                return JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]');
            } catch (e) {
                return [];
            }
        }

        function markDismissed(id) {
            try {
                var list = getDismissed();
                if (list.indexOf(id) === -1) list.push(id);
                if (list.length > 50) list = list.slice(-50);
                localStorage.setItem(DISMISSED_KEY, JSON.stringify(list));
            } catch (e) {}
        }

        function playChime() {
            try {
                var AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (!AudioCtx) return;
                var ctx = new AudioCtx();
                var notes = [523.25, 659.25, 783.99];
                notes.forEach(function (freq, idx) {
                    var osc = ctx.createOscillator();
                    var gain = ctx.createGain();
                    osc.type = 'sine';
                    osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.11);
                    gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.11);
                    gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + idx * 0.11 + 0.03);
                    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.11 + 0.38);
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.start(ctx.currentTime + idx * 0.11);
                    osc.stop(ctx.currentTime + idx * 0.11 + 0.42);
                });
            } catch (e) {}
        }

        function escHtml(str) {
            return String(str || '').replace(/[&<>"']/g, function (c) {
                return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
            });
        }

        function showNotificationModal(notif) {
            if (document.getElementById('nt-global-notif-overlay')) return;

            var overlay = document.createElement('div');
            overlay.id = 'nt-global-notif-overlay';
            overlay.style.cssText = [
                'position:fixed', 'inset:0', 'z-index:999999',
                'display:flex', 'align-items:center', 'justify-content:center', 'padding:20px',
                'background:rgba(8,10,12,0.82)', 'backdrop-filter:blur(12px)',
                '-webkit-backdrop-filter:blur(12px)', 'opacity:0',
                'transition:opacity 0.28s ease'
            ].join(';');

            var card = document.createElement('div');
            card.style.cssText = [
                'width:100%', 'max-width:680px', 'max-height:90vh', 'overflow-y:auto',
                'background:rgba(15,18,21,0.95)',
                'border:1px solid rgba(199,207,217,0.24)',
                'border-radius:16px',
                'box-shadow:0 24px 64px rgba(0,0,0,0.75), 0 0 36px rgba(224,173,71,0.14)',
                'color:#e8edf2', 'font-family:inherit',
                'transform:scale(0.92)', 'transition:transform 0.3s cubic-bezier(0.22,1,0.36,1)'
            ].join(';');

            var badgeText = escHtml(notif.badge || 'COMUNICADO OFICIAL');
            var titleText = escHtml(notif.title || 'Anuncio de Panter Studio');
            var msgText = (window.PSBBCode && typeof window.PSBBCode.render === 'function')
                ? window.PSBBCode.render(notif.message || '')
                : escHtml(notif.message || '').replace(/\n/g, '<br>');
            var imgHtml = '';
            if (notif.image_url && /^https?:\/\//i.test(notif.image_url)) {
                imgHtml = '<div style="width:100%;max-height:320px;overflow:hidden;border-bottom:1px solid rgba(199,207,217,0.18);background:#090b0d;">' +
                    '<img src="' + escHtml(notif.image_url) + '" alt="Evento" style="width:100%;max-height:320px;object-fit:cover;display:block;">' +
                    '</div>';
            }

            card.innerHTML =
                '<div style="display:flex;align-items:center;justify-content:space-between;padding:16px 22px;border-bottom:1px solid rgba(199,207,217,0.16);background:rgba(23,26,31,0.85);border-radius:16px 16px 0 0;">' +
                    '<span style="display:inline-flex;align-items:center;gap:8px;padding:5px 12px;border-radius:999px;background:rgba(224,173,71,0.16);border:1px solid rgba(224,173,71,0.55);color:#e0ad47;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">' +
                        '<span style="width:8px;height:8px;border-radius:50%;background:#e0ad47;display:inline-block;"></span>' +
                        badgeText +
                    '</span>' +
                    '<button id="nt-notif-x" aria-label="Cerrar notificación" style="width:36px;height:36px;border-radius:10px;border:1px solid rgba(199,71,66,0.5);background:rgba(199,71,66,0.16);color:#ff8a85;font-size:18px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;">✕</button>' +
                '</div>' +
                imgHtml +
                '<div style="padding:26px 26px 24px;">' +
                    '<h2 style="margin:0 0 12px;font-size:26px;line-height:1.25;font-weight:800;color:#ffffff;letter-spacing:0.01em;">' + titleText + '</h2>' +
                    '<p style="margin:0 0 24px;font-size:16px;line-height:1.6;color:#c7cfd9;">' + msgText + '</p>' +
                    '<div style="display:flex;justify-content:flex-end;gap:12px;">' +
                        '<button id="nt-notif-close" style="padding:12px 26px;border-radius:10px;border:1px solid rgba(224,173,71,0.85);background:rgba(224,173,71,0.92);color:#0f1215;font-size:15px;font-weight:800;cursor:pointer;letter-spacing:0.03em;">Entendido / Cerrar</button>' +
                    '</div>' +
                '</div>';

            overlay.appendChild(card);
            document.body.appendChild(overlay);

            requestAnimationFrame(function () {
                overlay.style.opacity = '1';
                card.style.transform = 'scale(1)';
            });

            if (notif.play_sound) {
                playChime();
                var soundOnClick = function () {
                    playChime();
                    document.removeEventListener('pointerdown', soundOnClick);
                };
                document.addEventListener('pointerdown', soundOnClick, { once: true });
            }

            function closeModal() {
                markDismissed(notif.id);
                overlay.style.opacity = '0';
                card.style.transform = 'scale(0.92)';
                setTimeout(function () {
                    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                }, 260);
            }

            document.getElementById('nt-notif-x').addEventListener('click', closeModal);
            document.getElementById('nt-notif-close').addEventListener('click', closeModal);
            overlay.addEventListener('click', function (ev) {
                if (ev.target === overlay) closeModal();
            });
        }

        function checkNotifications() {
            if (!document.body) return;
            var url = SUPABASE_URL + '/rest/v1/web_colecciones?coleccion=eq.notificaciones_globales&select=*';
            fetch(url, {
                headers: {
                    'apikey': SUPABASE_KEY,
                    'Authorization': 'Bearer ' + SUPABASE_KEY
                }
            }).then(function (r) {
                return r.ok ? r.json() : [];
            }).then(function (rows) {
                if (!Array.isArray(rows) || !rows.length) return;
                rows.sort(function (a, b) {
                    var da = (a && a.datos && a.datos.created_at) || a.actualizado_en || '';
                    var db = (b && b.datos && b.datos.created_at) || b.actualizado_en || '';
                    return String(db).localeCompare(String(da));
                });
                var dismissed = getDismissed();
                for (var i = 0; i < rows.length; i++) {
                    var row = rows[i];
                    var d = row.datos || {};
                    var id = d.id || row.id || row.documento_id || row.doc_id || '';
                    if (d.active === true && d.show_on_web !== false && dismissed.indexOf(id) === -1) {
                        showNotificationModal({
                            id: id,
                            title: d.title,
                            message: d.message,
                            image_url: d.image_url,
                            badge: d.badge,
                            play_sound: d.play_sound !== false
                        });
                        break;
                    }
                }
            }).catch(function () {});
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function () { setTimeout(checkNotifications, 650); }, { once: true });
        } else {
            setTimeout(checkNotifications, 650);
        }
    })();

    console.log('[Supabase] Capa de datos lista (REST, sin dependencias):', SUPABASE_URL);
})();
