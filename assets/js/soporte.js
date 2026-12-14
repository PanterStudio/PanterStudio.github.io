/**
 * soporte.js — Motor de Sistema de Tickets para panterstudio.lat
 * Usa Firebase Firestore como backend + Discord Webhook para notificaciones
 */

// ============================================================
// CONFIGURACIÓN
// ============================================================
const SOPORTE_COLLECTION = 'soporte_tickets';

// Mensajes de sistema del chat (icono vectorial + texto exacto).
// Lo ve el USUARIO: texto institucional, sin nombres del staff.
// Lo ve el STAFF: mismo evento pero con el nombre de quien actuó y la fecha.
const SYSTEM_ICON_HTML = '<i class="fa-solid fa-user-shield"></i>';
const SYSTEM_MSG_TOMADO = 'SOPORTE PANTER STUDIO HA TOMADO EL TICKET';
const SYSTEM_MSG_CERRADO = 'SOPORTE PANTER STUDIO HA CERRADO EL TICKET';
const SYSTEM_MSG_ELEVADO = 'SOPORTE PANTER STUDIO HA ELEVADO EL TICKET';
const SYSTEM_MSG_DESELEVADO = 'SOPORTE PANTER STUDIO HA DEVUELTO EL TICKET A SOPORTE';

const ICONOS_SISTEMA = {
    tomado:      '<i class="fa-solid fa-user-shield" aria-hidden="true"></i>',
    cerrado:     '<i class="fa-solid fa-lock" aria-hidden="true"></i>',
    asignado:    '<i class="fa-solid fa-user-plus" aria-hidden="true"></i>',
    desasignado: '<i class="fa-solid fa-user-minus" aria-hidden="true"></i>',
    aviso:       SYSTEM_ICON_HTML
};

// Destinos de escalado: sólo rangos oficiales (roles.js). Todos los tickets
// llegan a Soporte y cualquier rango del equipo puede verlos; al elevar se
// marca el área responsable sin ocultárselos a los demás.
const ESCALADO_LABELS = {
    soporte: 'Soporte',
    moderador: 'Moderador',
    administrador: 'Administrador',
    programador: 'Programador'
};
const ESCALADO_ROLES = new Set(Object.keys(ESCALADO_LABELS));

const CATEGORIAS = [
    { id: 'bug',        label: 'Bug / Error',      icon: '<i class="fa-solid fa-bug" aria-hidden="true"></i>',              faIcon: 'fa-solid fa-bug', color: '#ef4444' },
    { id: 'cuenta',     label: 'Mi Cuenta',        icon: '<i class="fa-solid fa-circle-user" aria-hidden="true"></i>',      faIcon: 'fa-solid fa-circle-user', color: '#00b0ff' },
    { id: 'tecnico',    label: 'Problema Técnico', icon: '<i class="fa-solid fa-gears" aria-hidden="true"></i>',            faIcon: 'fa-solid fa-gears', color: '#f59e0b' },
    { id: 'sugerencia', label: 'Sugerencia',       icon: '<i class="fa-solid fa-lightbulb" aria-hidden="true"></i>',        faIcon: 'fa-solid fa-lightbulb', color: '#a855f7' },
    { id: 'pago',       label: 'Pagos / Donación', icon: '<i class="fa-solid fa-credit-card" aria-hidden="true"></i>',      faIcon: 'fa-solid fa-credit-card', color: '#22c55e' },
    { id: 'minijuegos', label: 'Panter Core',      icon: '<i class="fa-solid fa-gamepad" aria-hidden="true"></i>',          faIcon: 'fa-solid fa-gamepad', color: '#0ea5e9' },
    { id: 'otro',       label: 'Otro',             icon: '<i class="fa-solid fa-clipboard-list" aria-hidden="true"></i>',   faIcon: 'fa-solid fa-clipboard-list', color: '#64748b' }
];

const PRIORIDADES = [
    { id: 'baja',    label: 'Baja',    color: '#64748b', bg: 'rgba(100,116,139,0.15)', faIcon: 'fa-solid fa-arrow-down' },
    { id: 'normal',  label: 'Normal',  color: '#00b0ff', bg: 'rgba(0,176,255,0.12)',   faIcon: 'fa-solid fa-minus' },
    { id: 'alta',    label: 'Alta',    color: '#f59e0b', bg: 'rgba(245,158,11,0.15)',  faIcon: 'fa-solid fa-arrow-up' },
    { id: 'urgente', label: 'Urgente', color: '#ef4444', bg: 'rgba(239,68,68,0.15)',   faIcon: 'fa-solid fa-triangle-exclamation' }
];

const ESTADOS = {
    'Abierto':    { label: 'Abierto',    color: '#22c55e', bg: 'rgba(34,197,94,0.12)',   faIcon: 'fa-solid fa-circle-dot' },
    'En Proceso': { label: 'En Proceso', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)',  faIcon: 'fa-solid fa-spinner' },
    'Resuelto':   { label: 'Resuelto',   color: '#00b0ff', bg: 'rgba(0,176,255,0.12)',   faIcon: 'fa-solid fa-circle-check' },
    'Cerrado':    { label: 'Cerrado',    color: '#64748b', bg: 'rgba(100,116,139,0.12)', faIcon: 'fa-solid fa-lock' }
};

// Respaldo si roles.js no cargó. La lista cerrada oficial vive allí.
const STAFF_ROLES = new Set(['soporte', 'programador', 'moderador', 'administrador', 'founder_ceo']);

// ============================================================
// PERSISTENCIA LOCAL — el soporte SIEMPRE funciona
// Si Firestore rechaza una escritura (reglas aún no publicadas, sin
// conexión, etc.), el cambio se guarda aquí, se refleja al instante
// en la UI y se fusiona con la nube en cuanto esté disponible.
// ============================================================
const LOCAL_TICKETS_KEY = 'ps_soporte_tickets_local';
const LOCAL_COMMENTS_KEY = 'ps_soporte_comentarios_local';
const LOCAL_EVENT = 'psSoporteLocal';

function readJson(key, fallback) {
    try {
        const value = JSON.parse(localStorage.getItem(key) || 'null');
        return value == null ? fallback : value;
    } catch (e) { return fallback; }
}
function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* noop */ }
}
function notifyLocalChange() {
    try {
        document.dispatchEvent(new CustomEvent(LOCAL_EVENT));
        window.dispatchEvent(new CustomEvent(LOCAL_EVENT));
    } catch (e) { /* noop */ }
}
function onLocalChange(callback) {
    if (typeof document === 'undefined') return () => {};
    document.addEventListener(LOCAL_EVENT, callback);
    return () => document.removeEventListener(LOCAL_EVENT, callback);
}

function localTickets() {
    const data = readJson(LOCAL_TICKETS_KEY, {});
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}
function saveLocalTicket(ticket) {
    if (!ticket || !ticket.id) return;
    const all = localTickets();
    all[ticket.id] = Object.assign({}, all[ticket.id] || {}, ticket);
    writeJson(LOCAL_TICKETS_KEY, all);
    notifyLocalChange();
}
function patchLocalTicket(id, patch) {
    if (!id) return null;
    const all = localTickets();
    const merged = Object.assign({}, all[id] || { id }, patch, { id });
    all[id] = merged;
    writeJson(LOCAL_TICKETS_KEY, all);
    notifyLocalChange();
    return merged;
}

/* Cambio local NO sincronizado: cuando Firestore rechaza la escritura
   (reglas aún no publicadas), el estado optimista debe permanecer en la
   UI en lugar de desaparecer a los 6 s y contradecir los avisos del chat.
   Se guarda junto al ticket y se descarta en cuanto la nube lo confirma. */
function marcarPendienteLocal(ticketId, campos) {
    patchLocalTicket(ticketId, {
        _psPendiente: { at: Date.now(), campos: Object.assign({}, campos) }
    });
}
function limpiarPendienteLocal(ticketId) {
    // localStorage es JSON plano: se reescribe el ticket sin el marcador.
    // Sin notifyLocalChange(): esta limpieza ocurre DENTRO de combinarTicket
    // y notificar aquí provocaría un bucle con los listeners en vivo.
    const all = localTickets();
    if (all[String(ticketId)]) {
        delete all[String(ticketId)]._psPendiente;
        writeJson(LOCAL_TICKETS_KEY, all);
    }
}
function limpiarPendienteLocalSiExiste(ticketId) {
    const t = localTickets()[String(ticketId)];
    if (t && t._psPendiente) limpiarPendienteLocal(ticketId);
}
/* ═════════════════════════════════════════════════════════════
   AUTORIDAD DE SINCRONIZACIÓN
   · Firestore es la fuente de verdad para TODOS los clientes.
   · La copia en localStorage es SÓLO un respaldo offline: nunca puede
     pisar el estado que llega de la nube (si no, un ticket cerrado por
     el staff seguiría «Abierto» en las demás cuentas).
   · El cambio optimista que hace quien pulsa el botón vive ÚNICAMENTE
     en memoria y expira en cuanto el snapshot de Firestore lo confirma.
     Así no parpadea la UI, pero jamás se propaga a otros navegadores.
   ═════════════════════════════════════════════════════════════ */
const PENDING_OVERRIDE_TTL = 6000;
const pendingTicketOverrides = new Map();

function setPendingTicketOverride(ticketId, fields) {
    pendingTicketOverrides.set(String(ticketId), { fields: Object.assign({}, fields), at: Date.now() });
}

function pendingOverrideFor(ticketId, remote) {
    const entry = pendingTicketOverrides.get(String(ticketId));
    if (!entry) return null;
    const remoteTs = new Date(remote && (remote.actualizadoEn || remote.updatedAt || 0)).getTime() || 0;
    // El snapshot ya confirma el cambio (o pasó el tiempo): se descarta.
    if (remoteTs >= entry.at || (Date.now() - entry.at) > PENDING_OVERRIDE_TTL) {
        pendingTicketOverrides.delete(String(ticketId));
        return null;
    }
    return entry.fields;
}

/**
 * Combina el documento remoto con la copia local.
 * @param {object|null} remote documento de Firestore (autoridad)
 * @param {object|null} local  copia localStorage (sólo respaldo)
 */
function combinarTicket(remote, local) {
    let base;
    if (remote) {
        base = Object.assign({}, remote);
        if (local) {
            // Sólo rellenar huecos; NUNCA sobrescribir estado, fechas ni
            // campos de elevación/asignación que ya trae la nube.
            Object.keys(local).forEach(key => {
                const value = base[key];
                if (value === undefined || value === null || value === '') base[key] = local[key];
            });
        }
    } else {
        base = local ? Object.assign({}, local) : null;
    }
    if (!base) return null;

    // Cambio local NO sincronizado: manda mientras la nube no lo confirme.
    // Así el estado de la lista no contradice los avisos del chat cuando
    // Firestore rechazó la escritura (reglas aún no publicadas).
    const pendiente = local && local._psPendiente;
    if (pendiente && pendiente.campos && typeof pendiente.campos === 'object') {
        // La nube recupera autoridad en cuanto escribe DESPUÉS del cambio
        // local (o cuando otro cliente lo actualiza). Mientras el documento
        // remoto siga siendo más viejo, manda el cambio no sincronizado.
        const remoteTs = new Date(remote && (remote.actualizadoEn || remote.updatedAt || 0)).getTime() || 0;
        const confirmado = Boolean(remote) && remoteTs >= Number(pendiente.at || 0);
        if (confirmado) {
            limpiarPendienteLocal(base.id);
        } else {
            base = Object.assign({}, base, pendiente.campos);
        }
    }

    const override = pendingOverrideFor(base.id, remote);
    return override ? Object.assign({}, base, override) : base;
}

function marcaTiempoTicket(t) {
    return new Date(t && (t.actualizadoEn || t.updatedAt || t.creadoEn || 0)).getTime() || 0;
}

function mergeTickets(remote) {
    const map = new Map();
    (Array.isArray(remote) ? remote : []).forEach(t => { if (t && t.id) map.set(t.id, t); });
    const locales = localTickets();
    Object.keys(locales).forEach(id => {
        const local = locales[id];
        if (!local || !local.id) return;
        if (map.has(id)) {
            map.set(id, combinarTicket(map.get(id), local));
        } else {
            // Sin contrapartida en la nube (creado offline o nube caída):
            // se conserva como respaldo, pero nunca pisa a un doc remoto.
            map.set(id, combinarTicket(null, local));
        }
    });
    return Array.from(map.values())
        .filter(ticketVisible)
        .map(t => normalizarTicket(t))
        .sort((a, b) => String(b.creadoEn || '').localeCompare(String(a.creadoEn || '')));
}

function localComments() {
    const data = readJson(LOCAL_COMMENTS_KEY, {});
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}
function appendLocalComment(ticketId, comment) {
    if (!ticketId || !comment) return;
    const all = localComments();
    const list = Array.isArray(all[ticketId]) ? all[ticketId] : [];
    list.push(comment);
    all[ticketId] = list;
    writeJson(LOCAL_COMMENTS_KEY, all);
    notifyLocalChange();
}

/* Cuando el mensaje optimista sube, se sustituye su id temporal por el id real
   de Supabase SIN emitir otro evento: la nube manda y mergeComments() evita
   duplicados cuando llegue el snapshot con ese mismo id. */
function confirmarComentarioLocal(ticketId, idAnterior, idNube) {
    if (!ticketId || !idNube || idAnterior === idNube) return;
    const all = localComments();
    const list = Array.isArray(all[ticketId]) ? all[ticketId] : [];
    const index = list.findIndex(c => c && c.id === idAnterior);
    if (index < 0) return;
    const confirmado = Object.assign({}, list[index], { id: idNube });
    delete confirmado._psOptimistic;
    list[index] = confirmado;
    all[ticketId] = list;
    writeJson(LOCAL_COMMENTS_KEY, all);
}
function commentContentKey(c) {
    return [String(c && c.texto || ''), String(c && c.autorId || ''), String(c && c.creadoEn || '')].join('|');
}
function mergeComments(ticketId, remote) {
    const stored = localComments()[ticketId];
    const local = Array.isArray(stored) ? stored : [];
    const map = new Map();
    const remoteList = Array.isArray(remote) ? remote : [];
    const remoteKeys = new Set(remoteList.map(commentContentKey));
    // La nube manda; la copia local sólo aporta mensajes que aún no subieron.
    remoteList.forEach(c => { if (c && c.id) map.set(c.id, c); });
    local.forEach(c => {
        // Si el snapshot remoto llegó antes de confirmar el id temporal, el
        // mensaje optimista ya está en la nube: no debe pintarse dos veces.
        if (c && c._psOptimistic && remoteKeys.has(commentContentKey(c))) return;
        if (c && c.id && !map.has(c.id)) map.set(c.id, c);
    });
    return Array.from(map.values())
        .sort((a, b) => String(a.creadoEn || '').localeCompare(String(b.creadoEn || '')));
}


// ============================================================
// HELPERS
// ============================================================

/**
 * Wait for Firebase Firestore globals to be ready.
 * Only checks for Firestore (db, collection, addDoc, etc.), NOT for auth user.
 * Auth user is a separate concern handled by DiscordAuth.
 */
function waitForFirebase(timeout = 12000) {
    return new Promise(resolve => {
        const isReady = () => window.db && window.collection && window.addDoc && window.getDocs && window.getDoc && window.fsDoc && window.setDoc && window.query && window.where && window.orderBy;
        if (isReady()) return resolve(true);

        // Also listen for the firebaseReady event dispatched by firebase-config.js
        let resolved = false;
        const onReady = () => {
            if (resolved) return;
            if (isReady()) {
                resolved = true;
                clearInterval(t);
                document.removeEventListener('firebaseReady', onReady);
                resolve(true);
            }
        };
        document.addEventListener('firebaseReady', onReady);

        const start = Date.now();
        const t = setInterval(() => {
            if (isReady()) {
                resolved = true;
                clearInterval(t);
                document.removeEventListener('firebaseReady', onReady);
                resolve(true);
            } else if (Date.now() - start > timeout) {
                resolved = true;
                clearInterval(t);
                document.removeEventListener('firebaseReady', onReady);
                console.error('[SoporteJS] Firebase no se inicializó en', timeout, 'ms');
                resolve(false);
            }
        }, 150);
    });
}

/* ── Código de ticket ───────────────────────────────────────────
   Formato: # + 12 caracteres aleatorios A-Z / 0-9 (ej. #NZ4ZNLC70PAE).
   Se usa crypto.getRandomValues para que sea imprevisible y se comprueba
   la unicidad contra Firestore antes de darlo por bueno. */
const TICKET_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const TICKET_CODE_LENGTH = 12;

function generateTicketCode() {
    const bytes = new Uint32Array(TICKET_CODE_LENGTH);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        window.crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i += 1) {
            bytes[i] = Math.floor(Math.random() * 0xffffffff);
        }
    }
    let code = '#';
    for (let i = 0; i < TICKET_CODE_LENGTH; i += 1) {
        code += TICKET_CODE_ALPHABET[bytes[i] % TICKET_CODE_ALPHABET.length];
    }
    return code;
}

function normalizarCodigoTicket(valor) {
    const limpio = String(valor || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
    return limpio ? '#' + limpio : '';
}

async function codigoTicketExiste(codigo) {
    try {
        await ensureFirestore();
        const q = window.query(
            window.collection(window.db, SOPORTE_COLLECTION),
            window.where('codigo', '==', codigo)
        );
        const snap = await window.getDocs(q);
        return !snap.empty;
    } catch (e) {
        return false; // sin nube: se acepta el código generado
    }
}

async function generateUniqueTicketCode() {
    for (let intento = 0; intento < 10; intento += 1) {
        const code = generateTicketCode();
        if (!(await codigoTicketExiste(code))) return code;
    }
    return generateTicketCode();
}

/** Códigos del formato anterior (TKT-#####): tickets de prueba viejos. */
function esCodigoTicketAntiguo(t) {
    return /^TKT-/i.test(String(t && t.codigo || '').trim());
}

/**
 * No se muestran: documentos marcados `eliminado`, ni los tickets del
 * formato anterior. Así la web queda limpia para probar en TODOS los
 * clientes incluso si las reglas de Firestore aún no permiten borrar.
 * Cuando se publiquen las reglas, «Limpiar todo» los elimina de verdad.
 */
function ticketVisible(t) {
    return Boolean(t) && t.eliminado !== true
        && t.probe !== true && !esCodigoTicketAntiguo(t);
}

function formatDate(isoStr) {
    if (!isoStr) return '—';
    let d;
    if (typeof isoStr === 'object') {
        if (typeof isoStr.toDate === 'function') d = isoStr.toDate();
        else if (typeof isoStr.seconds === 'number') d = new Date(isoStr.seconds * 1000);
        else d = new Date(isoStr);
    } else {
        d = new Date(isoStr);
    }
    if (isNaN(d.getTime())) return '—';
    // Hora global del sitio: UTC+0 (igual para usuarios y staff).
    return d.toLocaleString('es-CO', {
        timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
    }) + ' UTC';
}

/** Bitácora: 13/1/2025, 17:20:16 UTC (siempre UTC+0). */
function formatoFechaSistema(value) {
    const d = value instanceof Date ? value : new Date(value || Date.now());
    if (isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}, `
        + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
}

/**
 * Normaliza el estado de un ticket. Los tickets antiguos pueden guardar
 * `status` (open/closed/...) en vez de `estado` ("Abierto"/"Cerrado").
 */
function normalizarEstado(valor) {
    const raw = String(valor || '').trim();
    if (ESTADOS[raw]) return raw;
    const clave = raw.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    const mapa = {
        'abierto': 'Abierto', 'open': 'Abierto', 'pendiente': 'Abierto', 'nuevo': 'Abierto', 'new': 'Abierto', 'activo': 'Abierto',
        'en proceso': 'En Proceso', 'en progreso': 'En Proceso', 'proceso': 'En Proceso', 'in progress': 'En Proceso', 'progress': 'En Proceso', 'pending': 'En Proceso',
        'resuelto': 'Resuelto', 'resolved': 'Resuelto', 'solucionado': 'Resuelto', 'done': 'Resuelto',
        'cerrado': 'Cerrado', 'closed': 'Cerrado', 'finalizado': 'Cerrado', 'cancelado': 'Cerrado'
    };
    return mapa[clave] || 'Abierto';
}

/**
 * Unifica el esquema de un ticket leído de Firestore:
 * - estado (preferente) o status
 * - actualizadoEn (preferente) o updatedAt
 */
function normalizarTicket(data) {
    if (!data) return null;
    return {
        ...data,
        estado: normalizarEstado(data.estado || data.status),
        actualizadoEn: data.actualizadoEn || data.updatedAt || data.creadoEn || null
    };
}

/**
 * Traduce errores de Firestore a mensajes entendibles para el usuario.
 */
function traducirErrorFirestore(err) {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || err || '');
    if (code.includes('permission-denied') || /permission|insufficient/i.test(msg)) {
        return 'Permiso denegado por Firestore. Publica las reglas actualizadas del proyecto para permitir actualizar tickets.';
    }
    if (code.includes('unavailable') || /offline|network|failed to get/i.test(msg)) {
        return 'Sin conexión con Firestore. Revisa tu red e inténtalo de nuevo.';
    }
    if (code.includes('unauthenticated')) {
        return 'La sesión no es válida. Vuelve a iniciar sesión.';
    }
    if (code.includes('not-found')) {
        return 'El ticket ya no existe.';
    }
    return msg || 'Error desconocido al contactar Firestore.';
}

function getCategoria(id) {
    return CATEGORIAS.find(c => c.id === id) || CATEGORIAS[CATEGORIAS.length - 1];
}

function getPrioridad(id) {
    return PRIORIDADES.find(p => p.id === id) || PRIORIDADES[1];
}

function getEstado(name) {
    return ESTADOS[name] || ESTADOS['Abierto'];
}

function estadoBadge(estado) {
    const e = getEstado(estado);
    return `<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:7px;font-size:0.72rem;font-weight:700;background:${e.bg};color:${e.color};border:1px solid ${e.color}40;"><i class="${e.faIcon}" aria-hidden="true"></i>${e.label}</span>`;
}

function prioridadBadge(prio) {
    const p = getPrioridad(prio);
    return `<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:7px;font-size:0.72rem;font-weight:700;background:${p.bg};color:${p.color};"><i class="${p.faIcon}" aria-hidden="true"></i>${p.label}</span>`;
}

/** Insignia visible cuando Soporte elevó el ticket a otra área.
 *  No incluye el nombre de quien elevó: ese dato sólo se muestra al staff
 *  dentro de su panel de gestión. */
function escaladoBadgeHtml(ticket) {
    const destino = String(ticket && ticket.escaladoA || '').trim().toLowerCase();
    if (!destino || !ESCALADO_LABELS[destino]) return '';
    const def = obtenerRolBadge(destino);
    const label = ESCALADO_LABELS[destino];
    return `<span class="sp-escalado-badge" style="--sp-escalado-color:${def.color};" title="Ticket elevado a ${escapeHtmlSoporte(label)}">`
        + `<i class="fa-solid fa-arrow-up" aria-hidden="true"></i> ${escapeHtmlSoporte(label)}`
        + `</span>`;
}

function isStaff(role) {
    if (window.PanterRoles) {
        return window.PanterRoles.isTicketStaff(role);
    }
    return STAFF_ROLES.has(String(role || '').toLowerCase());
}

function puedeVerTicket(ticket, user, role) {
    if (!ticket) return false;
    if (isStaff(role)) return true;
    if (!user) return false;
    return String(ticket.usuarioId || '') === String(user.uid || '');
}

// ============================================================
// ROLES GLOBALES EN COMENTARIOS (badges dinámicos)
// ============================================================

/**
 * Espejo de la paleta oficial de roles.js.
 * `obtenerRolBadge()` consulta PanterRoles en vivo; este mapa sólo actúa
 * como respaldo si el módulo central no está disponible.
 */
const ROLE_BADGE_FALLBACK = {
    founder_ceo:       { label: 'Fundador',             color: '#f1c40f', icon: 'fa-solid fa-crown' },
    administrador:     { label: 'Administrador',        color: '#ff0000', icon: 'fa-solid fa-shield-halved' },
    programador:       { label: 'Programador',          color: '#ffbc00', icon: 'fa-solid fa-code' },
    modelador:         { label: 'Modelador',            color: '#6f5cff', icon: 'fa-solid fa-cube' },
    moderador:         { label: 'Moderador',            color: '#e67e22', icon: 'fa-solid fa-gavel' },
    soporte:           { label: 'Soporte',              color: '#00a715', icon: 'fa-solid fa-headset' },
    creador_contenido: { label: 'Creador de Contenido', color: '#9d00ff', icon: 'fa-solid fa-photo-film' },
    vip:               { label: 'VIP',                  color: '#ff7ddf', icon: 'fa-solid fa-star' },
    usuario:           { label: 'Usuario',              color: '#0055ff', icon: 'fa-solid fa-user' }
};

function buildRoleBadgeDefs() {
    const R = window.PanterRoles || null;
    if (!R || !R.ROLE_DEFS) return Object.assign({}, ROLE_BADGE_FALLBACK);
    const out = {};
    Object.values(R.ROLE_DEFS).forEach(def => {
        if (!def || !def.id) return;
        out[def.id] = {
            label: def.label || def.id,
            color: def.color || '#94a3b8',
            icon: def.icon || 'fa-solid fa-user'
        };
    });
    return out;
}

const ROLE_BADGE_DEFS = buildRoleBadgeDefs();

function refreshRoleBadgeDefs() {
    const live = buildRoleBadgeDefs();
    Object.keys(ROLE_BADGE_DEFS).forEach(key => { delete ROLE_BADGE_DEFS[key]; });
    Object.assign(ROLE_BADGE_DEFS, live);
}

const ROLES_USUARIO_TTL = 3 * 60 * 1000;
const EQUIPO_ROLES_TTL = 5 * 60 * 1000;
const rolesUsuarioCache = new Map();
let equipoRolesPromise = null;
let equipoRolesAt = 0;

function escapeHtmlSoporte(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/** Convierte una URL de Imgur (página individual) en enlace directo de imagen. */
function normalizarUrlImagen(raw) {
    let url = String(raw || '').trim();
    if (!/^https?:\/\//i.test(url)) return null;
    const pagina = url.match(/^https?:\/\/(?:www\.)?imgur\.com\/([A-Za-z0-9]{5,12})\/?(?:[?#].*)?$/i);
    if (pagina) return `https://i.imgur.com/${pagina[1]}.jpg`;
    if (/^https?:\/\/(?:www\.)?imgur\.com\/(?:a|gallery|t)\//i.test(url)) return null;
    // URL directa de imagen (con o sin extensión / query).
    if (/^https?:\/\/\S+\.(?:jpe?g|png|gif|webp|bmp|avif)(?:\?[^\s]*)?$/i.test(url)) return url;
    if (/^https?:\/\/i\.imgur\.com\//i.test(url)) return url;
    return null;
}

/**
 * Construye el HTML del cuerpo de un comentario.
 *  · Mensaje de sistema: línea centrada estilo bitácora. El USUARIO ve el
 *    texto institucional exacto; el STAFF ve además quién actuó y la fecha.
 *  · Mensaje normal: texto escapado + previsualización de imágenes Imgur/URL
 *    directa pegadas en el mensaje.
 * @param {object} comentario
 * @param {boolean} esStaffViewer si quien está mirando pertenece al equipo
 */
/**
 * Color del aviso de sistema: SIEMPRE el del RANGO DEL STAFF QUE ACTUÓ.
 * El cierre conserva su rojo fijo. En elevaciones se guarda también el rango
 * destino (`sistemaDestinoRol`) para la insignia del ticket, pero el color de
 * la línea de bitácora lo manda quien elevó, no el área receptora.
 * Se guarda ya resuelto en el mensaje para que viaje igual a Firestore y no
 * dependa de que roles.js esté cargado en el momento de pintar.
 */
function colorSistemaDe(comentario, tipo) {
    if (tipo === 'cerrado') return '';
    const C = window.PanterRoleColors;
    const actor = normalizarRol((comentario && (comentario.sistemaRol || comentario.autorRol)) || '');
    const destino = normalizarRol((comentario && comentario.sistemaDestinoRol) || '');
    const rol = actor && actor !== 'usuario' ? actor : destino;
    if (C && typeof C.colorFor === 'function' && rol && rol !== 'usuario') {
        const vivo = String(C.colorFor(rol) || '');
        if (/^#[0-9a-f]{6}$/i.test(vivo)) return vivo;
    }
    if (rol && rol !== 'usuario') {
        const color = String(obtenerRolBadge(rol).color || '');
        if (/^#[0-9a-f]{6}$/i.test(color)) return color;
    }
    // Sólo si no se puede resolver el rango actor se usa el color guardado.
    const guardado = String(comentario.sistemaRolColor || '');
    return /^#[0-9a-f]{6}$/i.test(guardado) ? guardado : '';
}

/** Icono del aviso de sistema: el del rango de quien actuó. El cierre
 *  conserva el candado rojo institucional. */
function iconoSistemaDe(comentario, tipo) {
    if (tipo === 'cerrado') return ICONOS_SISTEMA.cerrado;
    const actor = normalizarRol((comentario && (comentario.sistemaRol || comentario.autorRol)) || '');
    const destino = normalizarRol((comentario && comentario.sistemaDestinoRol) || '');
    const rol = actor && actor !== 'usuario' ? actor : destino;
    if (rol && rol !== 'usuario') {
        const def = obtenerRolBadge(rol);
        if (def && def.icon) return `<i class="${def.icon}" aria-hidden="true"></i>`;
    }
    return ICONOS_SISTEMA[tipo] || ICONOS_SISTEMA.aviso;
}

function renderTextoComentario(comentario, esStaffViewer = false) {
    if (!comentario) return '';
    if (comentario.esSistema) {
        const tipo = String(comentario.tipoSistema || 'aviso');
        const icono = iconoSistemaDe(comentario, tipo);
        const fecha = formatoFechaSistema(comentario.sistemaFecha || comentario.creadoEn);
        const estilo = (() => {
            const color = colorSistemaDe(comentario, tipo);
            return color ? ` style="color:${color}"` : '';
        })();
        let texto;
        if (esStaffViewer && comentario.textoStaff) {
            texto = comentario.textoStaff;
        } else if (comentario.textoUsuario) {
            texto = comentario.textoUsuario;
        } else {
            // Compatibilidad con avisos antiguos que guardaban el icono HTML.
            texto = String(comentario.texto || '').replace(/<[^>]*>/g, '').trim();
        }
        const fechaHtml = esStaffViewer && fecha
            ? `<span class="sp-system-fecha">${escapeHtmlSoporte(fecha)}</span>`
            : '';
        return `<div class="sp-system-line sp-system-${escapeHtmlSoporte(tipo)}"${estilo}>`
            + `${icono}<span class="sp-system-texto">${escapeHtmlSoporte(texto)}</span>${fechaHtml}`
            + `</div>`;
    }

    const texto = String(comentario.texto || '');

    // Si el mensaje trae BBCode (por ejemplo, texto con formato copiado y
    // pegado con colores), se pinta con el renderizador seguro compartido:
    // conserva colores, negritas, listas, encabezados, citas e imágenes.
    // El renderizador escapa TODO antes de aplicar etiquetas, así que no
    // abre ningún hueco de XSS.
    const tieneBBCode = /\[(?:b|i|u|s|color|size|font|h2|h3|list|quote|code|url|img|center|left|right|hr)\b/i.test(texto);
    const BB = window.PanterBBCode;
    if (tieneBBCode && BB && typeof BB.render === 'function') {
        let htmlBB = '';
        try { htmlBB = BB.render(texto); } catch (e) { htmlBB = ''; }
        if (htmlBB) return `<div class="sp-chat-texto sp-chat-bb">${htmlBB}</div>`;
    }

    const partes = texto.split(/(\bhttps?:\/\/[^\s<>"']+)/gi);
    let html = '';
    let imagenes = '';

    partes.forEach(parte => {
        if (!parte) return;
        const imagen = /^https?:\/\//i.test(parte) ? normalizarUrlImagen(parte.replace(/[.,;:!?)]+$/, '')) : null;
        if (imagen) {
            imagenes += `<a href="${escapeHtmlSoporte(parte)}" target="_blank" rel="noopener" class="sp-chat-img-link">`
                + `<img src="${escapeHtmlSoporte(imagen)}" alt="Imagen adjunta" class="sp-chat-img" loading="lazy" decoding="async"></a>`;
            html += `<a href="${escapeHtmlSoporte(parte)}" target="_blank" rel="noopener" class="sp-chat-link">${escapeHtmlSoporte(parte)}</a>`;
        } else {
            html += escapeHtmlSoporte(parte);
        }
    });

    return `<div class="sp-chat-texto">${html}</div>${imagenes ? `<div class="sp-chat-imagenes">${imagenes}</div>` : ''}`;
}

function normalizarRol(valor) {
    if (window.PanterRoles && typeof window.PanterRoles.normalize === 'function') {
        return window.PanterRoles.normalize(valor);
    }
    const clave = String(valor || '').trim().toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[_\s-]+/g, '_');
    const mapa = {
        admin_owner: 'founder_ceo', owner: 'founder_ceo', administrator_owner: 'founder_ceo',
        founder_ceo: 'founder_ceo', founder: 'founder_ceo', ceo: 'founder_ceo', fundador: 'founder_ceo',
        // «Director» se eliminó: los datos antiguos se equiparan a Administrador.
        director: 'administrador', directora: 'administrador', project_director: 'administrador',
        administrador: 'administrador', admin: 'administrador', administrator: 'administrador',
        programador: 'programador', developer: 'programador', dev: 'programador',
        modelador: 'modelador', moderador: 'moderador', mod: 'moderador',
        soporte: 'soporte', support: 'soporte',
        creador_contenido: 'creador_contenido', creador: 'creador_contenido', creator: 'creador_contenido',
        vip: 'vip', usuario: 'usuario', user: 'usuario', member: 'usuario'
    };
    return mapa[clave] || 'usuario';
}

function obtenerRolBadge(rol) {
    const id = normalizarRol(rol);
    if (window.PanterRoles && typeof window.PanterRoles.get === 'function') {
        const def = window.PanterRoles.get(id);
        if (def && def.id) {
            return {
                id: def.id,
                label: def.label || def.id,
                color: def.color || '#94a3b8',
                icon: def.icon || 'fa-solid fa-user'
            };
        }
    }
    const def = ROLE_BADGE_DEFS[id] || ROLE_BADGE_DEFS.usuario;
    return { id, ...def };
}

function colorTextoContraste(hex) {
    const limpio = String(hex || '').replace('#', '');
    if (limpio.length !== 6) return '#ffffff';
    const r = parseInt(limpio.slice(0, 2), 16);
    const g = parseInt(limpio.slice(2, 4), 16);
    const b = parseInt(limpio.slice(4, 6), 16);
    const luz = 0.299 * r + 0.587 * g + 0.114 * b;
    return luz > 165 ? '#0b0f17' : '#ffffff';
}

/**
 * Devuelve el HTML de la insignia de rol con la paleta oficial.
 * @param {string} rol id o alias del rol (soporte, moderador, founder_ceo...)
 */
function rolBadgeHtml(rol) {
    const def = obtenerRolBadge(rol);
    const texto = colorTextoContraste(def.color);
    return `<span class="ps-ticket-role-badge" data-role="${def.id}" title="Rol: ${escapeHtmlSoporte(def.label)}" style="display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:7px;font-size:0.62rem;font-weight:800;letter-spacing:.35px;text-transform:uppercase;line-height:1.5;color:${texto};background:${def.color};border:1px solid ${def.color};"><i class="${def.icon}" aria-hidden="true"></i><span>${escapeHtmlSoporte(def.label)}</span></span>`;
}

/* ── Identidad de los mensajes del chat ────────────────────────
   El USUARIO nunca ve el nombre ni el rango del staff: ve siempre
   «SOPORTE PANTER STUDIO». Lo que SÍ cambia es el color y el icono:
   salen del rango DEL STAFF QUE ESCRIBIÓ CADA MENSAJE. Así, si un
   soporte verde tomó el ticket y un administrador rojo responde o
   eleva, ese mensaje se pinta rojo; si responde otro soporte, verde.
   El STAFF sí ve quién responde y su insignia. El nombre real sigue
   guardado en Firestore; el velado es sólo de presentación. */
const STAFF_PUBLIC_NAME = 'SOPORTE PANTER STUDIO';
const STAFF_PUBLIC_ICON = '<i class="fa-solid fa-user-shield" aria-hidden="true"></i>';

/**
 * @param {object} comentario
 * @param {boolean} esStaffViewer  quien está mirando el chat
 * @param {string} rol             rol resuelto del autor (en vivo)
 * @param {string} [areaElevada]   legado: sólo se usa si el mensaje no trae rol
 * @returns {{esStaffMsg:boolean, anonimo:boolean, nombre:string,
 *            badgeHtml:string, avatarHtml:string, color:string, rolId:string}}
 */
function identidadComentario(comentario, esStaffViewer, rol, areaElevada) {
    const c = comentario || {};
    const esStaffMsg = Boolean(c.esStaff)
        || Boolean(c.autorRol && normalizarRol(c.autorRol) !== 'usuario');

    let rolId = 'usuario';
    if (esStaffMsg) {
        // Primero el rango guardado AL RESPONDER: es el actor real de este
        // mensaje, aunque el ticket estuviera elevado a otra área o el
        // permiso global del autor haya cambiado después.
        const guardado = normalizarRol(c.autorRol || '');
        const resuelto = normalizarRol(rol || '');
        if (guardado && guardado !== 'usuario') rolId = guardado;
        else if (resuelto && resuelto !== 'usuario') rolId = resuelto;
        else {
            const heredado = normalizarRol(areaElevada || '');
            rolId = heredado && heredado !== 'usuario' ? heredado : 'soporte';
        }
    }

    const def = obtenerRolBadge(rolId);
    const color = def.color || '#94a3b8';
    const icono = def.icon || 'fa-solid fa-user-shield';

    if (!esStaffMsg || esStaffViewer) {
        return {
            esStaffMsg,
            anonimo: false,
            nombre: String(c.autor || 'Usuario'),
            badgeHtml: rolBadgeHtml(rolId),
            avatarHtml: escapeHtmlSoporte(String(c.autor || 'U')[0].toUpperCase()),
            color,
            rolId
        };
    }

    return {
        esStaffMsg,
        anonimo: true,
        nombre: STAFF_PUBLIC_NAME,
        badgeHtml: '',                        // sin rango escrito para el usuario
        avatarHtml: `<i class="${icono}" aria-hidden="true"></i>`, // icono del rango actor
        color,
        rolId
    };
}

function claveAutorComentario(comentario) {
    if (!comentario) return 'anonimo';
    return String(comentario.autorId || comentario.autor || 'anonimo');
}

function clavesUsuario(autorId) {
    const claves = new Set();
    const raw = String(autorId || '').trim();
    if (!raw) return [];
    claves.add(raw);
    if (raw.startsWith('discord_')) {
        const numeric = raw.slice('discord_'.length);
        if (numeric) claves.add(numeric);
    } else if (/^\d{5,25}$/.test(raw)) {
        claves.add(`discord_${raw}`);
    }
    return Array.from(claves);
}

function normalizarNombreClave(valor) {
    return String(valor || '').trim().toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');
}

function extraerRolDocumento(data) {
    if (!data) return null;
    const candidatos = [data.role, data.rol, data.roleEquipo, data.rango, data.roleName];
    for (const valor of candidatos) {
        if (typeof valor === 'string' && valor.trim()) return valor;
    }
    return null;
}

/** Copia local que escribe el Panel Admin → Personal cuando la nube
 *  aún no está disponible. Es la MISMA fuente que usa Personal y el foro. */
function leerEquipoLocal() {
    try {
        const lista = JSON.parse(localStorage.getItem('ps_staff_local') || '[]');
        return Array.isArray(lista)
            ? lista.filter(m => m && (m.uid || m.id) && m.archivado !== true)
                   .map(m => Object.assign({ id: String(m.uid || m.id) }, m))
            : [];
    } catch (e) { return []; }
}

function mezclarEquipo(remotos, locales) {
    const mapa = new Map();
    (Array.isArray(remotos) ? remotos : []).forEach(m => {
        if (m) mapa.set(String(m.id || m.uid), m);
    });
    (Array.isArray(locales) ? locales : []).forEach(m => {
        const k = String(m.id || m.uid);
        mapa.set(k, Object.assign({}, mapa.get(k) || {}, m, { id: k }));
    });
    return Array.from(mapa.values());
}

async function cargarEquipoRoles() {
    const ahora = Date.now();
    if (equipoRolesPromise && (ahora - equipoRolesAt) < EQUIPO_ROLES_TTL) return equipoRolesPromise;
    equipoRolesAt = ahora;
    const locales = (window.PanterStaff && typeof window.PanterStaff.allMembers === 'function')
        ? window.PanterStaff.allMembers()
        : leerEquipoLocal();
    if (!window.db || !window.collection || !window.getDocs) {
        equipoRolesPromise = Promise.resolve(locales);
        return equipoRolesPromise;
    }
    equipoRolesPromise = window.getDocs(window.collection(window.db, 'equipo'))
        .then(snap => mezclarEquipo(snap.docs.map(d => ({ id: d.id, ...d.data() })), locales))
        .catch(err => {
            console.warn('[SoporteJS] No se pudo leer la colección equipo:', err?.message || err);
            return locales;
        });
    return equipoRolesPromise;
}

function buscarMiembroEquipo(equipo, claves, autorNombre, autorEmail) {
    if (!Array.isArray(equipo) || !equipo.length) return null;
    const ids = new Set((claves || []).map(String));
    const email = String(autorEmail || '').trim().toLowerCase();

    for (const doc of equipo) {
        if (!doc || doc.archivado === true) continue;
        const docIds = [doc.id, doc.uid, doc.discordId, doc.discord_id]
            .filter(Boolean).map(String);
        if (docIds.some(id => ids.has(id))) return doc;
        if (email && String(doc.email || '').trim().toLowerCase() === email) return doc;
    }

    // Respaldo para documentos de equipo creados manualmente sin UID de Discord.
    const claveNombre = normalizarNombreClave(autorNombre);
    if (!claveNombre || claveNombre.length < 3) return null;
    for (const doc of equipo) {
        if (!doc || doc.archivado === true) continue;
        const nombres = [doc.nombre, doc.displayName, doc.username, doc.nombre_usuario, doc.discordUsername]
            .filter(Boolean).map(normalizarNombreClave);
        if (nombres.includes(claveNombre)) return doc;
    }
    return null;
}

/**
 * Resuelve el rol global de un autor de comentario con la MISMA política
 * que `PanterRoles.resolveRole`:
 *   1. Rango manual asignado en Panel Admin → Personal (`equipo`).
 *   2. Cualquier otra cuenta → `usuario`.
 *
 * No hay rango automático por correo. `conductores.role`, `esStaff` y
 * los datos de Discord NO otorgan rango.
 */
async function resolverRolUsuario(autorId, autorNombre, autorEmail) {
    const emailInicial = String(autorEmail || '').trim().toLowerCase();
    const clave = String(autorId || autorNombre || emailInicial || 'anonimo').trim();

    // Fuente compartida (equipo + ps_staff_local + sesión): siempre fresca,
    // de modo que un cambio de rango en Personal se vea en el chat al
    // instante, incluso en mensajes ya publicados.
    if (window.PanterStaff && typeof window.PanterStaff.roleForAuthor === 'function') {
        const directo = window.PanterStaff.roleForAuthor({
            uid: autorId, email: autorEmail, nombre: autorNombre
        });
        if (directo) return normalizarRol(directo);
    }

    const cache = rolesUsuarioCache.get(clave);
    if (cache && (Date.now() - cache.at) < ROLES_USUARIO_TTL) return cache.role;

    const ids = clavesUsuario(autorId);
    const R = window.PanterRoles;
    let rol = null;
    let definitivo = false;

    // Única fuente: rango manual en `equipo` (por uid o por correo).
    // No hay rango automático por correo ni por Discord.
    try {
        const equipo = await cargarEquipoRoles();
        const miembro = buscarMiembroEquipo(equipo, ids, autorNombre, emailInicial);
        if (miembro) {
            rol = extraerRolDocumento(miembro);
            if (rol) definitivo = true;
        }
    } catch (e) { /* lectura opcional */ }

    if (!rol) rol = 'usuario';

    const normalizado = normalizarRol(rol);
    if (definitivo) rolesUsuarioCache.set(clave, { role: normalizado, at: Date.now() });
    return normalizado;
}

/**
 * Resuelve en lote los roles de todos los comentarios.
 * @returns {Promise<Map<string,string>>} claveAutorComentario → rol
 */
async function resolverRolesComentarios(comentarios) {
    const mapa = new Map();
    const lista = Array.isArray(comentarios) ? comentarios : [];
    const unicos = new Map();
    lista.forEach(c => {
        if (!c) return;
        const clave = claveAutorComentario(c);
        if (!unicos.has(clave)) unicos.set(clave, c);
    });

    await Promise.all(Array.from(unicos.values()).map(async c => {
        const rol = await resolverRolUsuario(c.autorId, c.autor, c.autorEmail);
        mapa.set(claveAutorComentario(c), rol);
    }));
    return mapa;
}

function limpiarCacheRoles() {
    refreshRoleBadgeDefs();
    rolesUsuarioCache.clear();
    equipoRolesPromise = null;
    equipoRolesAt = 0;
}

/**
 * Observa `equipo` y la configuración de roles para repintar las insignias
 * del chat en vivo. No necesita la lista de comentarios: la caché de roles
 * se invalida globalmente y el render vuelve a resolver cada autor.
 */
async function suscribirCambiosRoles(onChange, onError) {
    await ensureFirestore();
    if (!window.onSnapshot) throw new Error('Firestore no expone onSnapshot.');

    let active = true;
    let equipoActual = [];
    let equipoUnsub = null;

    const notificarCambio = () => {
        if (!active) return;
        rolesUsuarioCache.clear();
        equipoRolesPromise = Promise.resolve(equipoActual);
        equipoRolesAt = Date.now();
        if (typeof onChange === 'function') onChange();
    };

    equipoUnsub = window.onSnapshot(
        window.collection(window.db, 'equipo'),
        snap => {
            const locales = (window.PanterStaff && typeof window.PanterStaff.allMembers === 'function')
                ? window.PanterStaff.allMembers() : leerEquipoLocal();
            equipoActual = mezclarEquipo(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })), locales);
            notificarCambio();
        },
        error => {
            console.error('[SoporteJS] Error observando roles del equipo:', error);
            if (typeof onError === 'function') onError(error);
        }
    );
    document.addEventListener('panter:roles-config', notificarCambio);
    document.addEventListener('panter:staff-changed', notificarCambio);

    return () => {
        active = false;
        if (equipoUnsub) equipoUnsub();
        equipoUnsub = null;
        document.removeEventListener('panter:roles-config', notificarCambio);
        document.removeEventListener('panter:staff-changed', notificarCambio);
    };
}

if (typeof document !== 'undefined') {
    document.addEventListener('panter:roles-config', limpiarCacheRoles);
    document.addEventListener('panter:staff-changed', limpiarCacheRoles);
}

/**
 * Mensaje de sistema reutilizable.
 * @param {string} mensaje  Texto EXACTO que ve el usuario (sin nombres).
 * @param {object} meta     { tipo, nombre, destino, textoStaff, fecha }
 *                          `textoStaff` es lo que ve el equipo; en toma,
 *                          asignación y desasignación incluye el nombre,
 *                          pero en el CIERRE es el texto institucional
 *                          exacto (igual que para el usuario).
 */
async function agregarMensajeSistema(ticketId, mensaje, meta = {}) {
    const data = meta && typeof meta === 'object' ? meta : {};
    const now = data.fecha || new Date().toISOString();
    return agregarComentario(
        ticketId,
        `${SYSTEM_ICON_HTML} ${mensaje}`,
        'Sistema', 'sistema', false, null, null, true,
        {
            textoUsuario: mensaje,
            textoStaff: data.textoStaff || mensaje,
            tipoSistema: data.tipo || 'aviso',
            sistemaNombre: data.nombre || '',
            sistemaDestino: data.destino || '',
            sistemaFecha: now,
            sistemaRol: data.rol || '',
            sistemaRolColor: data.color || '',
            sistemaDestinoRol: data.destinoRol || ''
        }
    );
}

function colorRangoSistema(rol) {
    const color = String(obtenerRolBadge(rol).color || '');
    return /^#[0-9a-f]{6}$/i.test(color) ? color : '';
}

/** Rol del staff que actúa: se usa el resuelto en vivo o el que mande la UI. */
async function resolverRolStaff(staffUid, staffName, staffRol) {
    if (staffRol) return normalizarRol(staffRol);
    try {
        return normalizarRol(await resolverRolUsuario(staffUid || '', staffName || '', null));
    } catch (e) {
        return 'soporte';
    }
}

/** Una acción sólo está sincronizada si TANTO el ticket COMO su aviso
 *  llegaron a Firestore; así el aviso nunca finge éxito a medias. */
function resultadoSincronizado(ticketResult, messageResult) {
    return Object.assign({}, ticketResult, {
        cloudOk: Boolean(ticketResult && ticketResult.cloudOk && messageResult && messageResult.cloudOk)
    });
}

/** El staff toma el ticket: pasa a En Proceso e inyecta el aviso en el chat. */
async function tomarTicket(ticketId, staffName, staffUid, staffRol) {
    const now = new Date().toISOString();
    const nombre = staffName || 'Staff';
    const rol = await resolverRolStaff(staffUid, nombre, staffRol);
    const actualizado = await actualizarTicket(ticketId, {
        estado: 'En Proceso',
        staffAsignadoId: staffUid || null,
        staffNombre: nombre,
        tomadoPor: nombre,
        tomadoPorUid: staffUid || null,
        tomadoEn: now
    });
    const aviso = await agregarMensajeSistema(ticketId, SYSTEM_MSG_TOMADO, {
        tipo: 'tomado', nombre, fecha: now,
        rol, color: colorRangoSistema(rol),
        textoStaff: `${nombre} ha tomado el ticket`
    });
    return resultadoSincronizado(actualizado, aviso);
}

async function cerrarTicket(ticketId, staffName, staffUid) {
    const now = new Date().toISOString();
    const nombre = staffName || 'Staff';
    const actualizado = await actualizarTicket(ticketId, {
        estado: 'Cerrado',
        cerradoPor: nombre,
        cerradoPorUid: staffUid || null,
        cerradoEn: now
    });
    // Al CERRAR el aviso es institucional para TODOS (usuarios y staff),
    // igual que el de toma: mismo tipo de línea de sistema, texto exacto
    // y color rojo. No se revela el nombre de quien cerró.
    const aviso = await agregarMensajeSistema(ticketId, SYSTEM_MSG_CERRADO, {
        tipo: 'cerrado', nombre, fecha: now,
        textoStaff: SYSTEM_MSG_CERRADO
    });
    return resultadoSincronizado(actualizado, aviso);
}

async function reabrirTicket(ticketId) {
    return actualizarTicket(ticketId, {
        estado: 'Abierto',
        cerradoPor: null,
        cerradoPorUid: null,
        cerradoEn: null
    });
}

/**
 * ELEVAR TICKET: Soporte atiende y deriva a Moderador / Administrador /
 * Programador según el motivo. El ticket sigue siendo visible para TODOS
 * los rangos del equipo; sólo se marca el área responsable y se deja
 * constancia en la bitácora del chat.
 */
async function elevarTicket(ticketId, destino, staffName, staffUid, staffRol) {
    const key = String(destino || '').trim().toLowerCase();
    if (!ESCALADO_ROLES.has(key)) {
        throw new Error('Selecciona un área válida para elevar el ticket.');
    }
    const now = new Date().toISOString();
    const nombre = staffName || 'Staff';
    const rol = await resolverRolStaff(staffUid, nombre, staffRol);
    const label = ESCALADO_LABELS[key];
    // Elevar es una ASIGNACIÓN de área, no un cambio de estado: un ticket
    // cerrado o resuelto no se reabre por derivarlo a otro rango.
    const actualizado = await actualizarTicket(ticketId, {
        escaladoA: key,
        escaladoLabel: label,
        escaladoPor: nombre,
        escaladoPorUid: staffUid || null,
        escaladoEn: now
    });
    const aviso = await agregarMensajeSistema(ticketId, SYSTEM_MSG_ELEVADO, {
        tipo: 'asignado', nombre, destino: label, fecha: now,
        rol, destinoRol: key,
        // El color/icono lo manda QUIÉN ELEVA. El texto de staff nombra el
        // área destino («Administrador ha sido asignado por ...»); la insignia
        // del ticket sigue mostrando también ese destino.
        color: colorRangoSistema(rol),
        textoStaff: `${label} ha sido asignado por ${nombre}`
    });
    return resultadoSincronizado(actualizado, aviso);
}

/** Quita la asignación de área y devuelve el ticket a la cola de Soporte. */
async function desasignarTicket(ticketId, staffName, staffUid, staffRol) {
    const now = new Date().toISOString();
    const nombre = staffName || 'Staff';
    const rol = await resolverRolStaff(staffUid, nombre, staffRol);
    const actualizado = await actualizarTicket(ticketId, {
        escaladoA: null,
        escaladoLabel: null,
        escaladoPor: null,
        escaladoPorUid: null,
        escaladoEn: null
    });
    const aviso = await agregarMensajeSistema(ticketId, SYSTEM_MSG_DESELEVADO, {
        tipo: 'desasignado', nombre, fecha: now,
        rol, color: colorRangoSistema(rol),
        textoStaff: `ha sido desasignado por ${nombre}`
    });
    return resultadoSincronizado(actualizado, aviso);
}


// ============================================================
// DISCORD WEBHOOK — Notificación profesional de nuevo ticket
// ============================================================
// SEGURIDAD: la URL del webhook es un SECRETO y ya NO vive en el cliente.
// Un webhook expuesto en el JS público puede ser leído y spameado por
// cualquiera. La notificación se envía únicamente si el despliegue define
// un PROXY del mismo origen (backend / Cloud Function) que guarde el secreto:
//   window.PANTER_SUPPORT_WEBHOOK_PROXY = '/api/support/notify'
// Hasta entonces la creación del ticket funciona igual y este envío se omite.
async function enviarNotificacionDiscordWebhook(ticket) {
    const WEBHOOK_PROXY = String(window.PANTER_SUPPORT_WEBHOOK_PROXY || '').trim();
    if (!WEBHOOK_PROXY) return;

    const prioColor = {
        'baja': 0x64748b,
        'normal': 0x00b0ff,
        'alta': 0xf59e0b,
        'urgente': 0xef4444
    };

    const catEmoji = {
        'bug': '🐛 Bug / Error',
        'cuenta': '👤 Mi Cuenta',
        'tecnico': '⚙️ Técnico',
        'sugerencia': '💡 Sugerencia',
        'pago': '💳 Pago',
        'minijuegos': '🎮 Minijuegos',
        'otro': '📋 Consulta General'
    };

    const userName = ticket.usuarioNombre || 'Usuario Discord';
    const userEmail = ticket.usuarioEmail ? `\`${ticket.usuarioEmail}\`` : 'No especificado';
    const isDiscordUid = String(ticket.usuarioId || '').startsWith('discord_');
    const discordMention = isDiscordUid ? `<@${String(ticket.usuarioId).replace('discord_', '')}>` : userName;

    const payload = {
        username: 'Panter Studio Support Bot',
        avatar_url: 'https://panterstudio.lat/recursos/PSGD.png',
        content: `🚨 **Nuevo Ticket de Soporte Registrado** — ${discordMention}`,
        embeds: [
            {
                title: `🎟️ Ticket ${ticket.codigo}: ${ticket.titulo}`,
                description: `**Descripción del Caso:**\n\`\`\`text\n${ticket.descripcion}\n\`\`\``,
                color: prioColor[ticket.prioridad] || 0x00b0ff,
                fields: [
                    { name: '👤 Usuario / Autor', value: `${userName}\n(${userEmail})`, inline: true },
                    { name: '🏷️ Categoría', value: catEmoji[ticket.categoria] || ticket.categoria.toUpperCase(), inline: true },
                    { name: '⚡ Prioridad', value: String(ticket.prioridad).toUpperCase(), inline: true },
                    { name: '🆔 ID de Referencia', value: `\`${ticket.codigo}\``, inline: true },
                    { name: '📌 Estado Inicial', value: '🟢 Abierto / Pendiente', inline: true },
                    { name: '🌐 Origen', value: 'Plataforma Web Official', inline: true }
                ],
                footer: {
                    text: 'Panter Studio Game Dev · Sistema de Atención al Cliente',
                    icon_url: 'https://panterstudio.lat/recursos/PSGD.png'
                },
                timestamp: new Date().toISOString()
            }
        ]
    };

    try {
        const response = await fetch(WEBHOOK_PROXY, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!response.ok) {
            console.warn('[SoporteJS] Webhook response status:', response.status);
        } else {
            console.log('[SoporteJS] Notificación Discord enviada correctamente');
        }
    } catch(err) {
        console.warn('[SoporteJS] Webhook notification warning:', err);
    }
}

// ============================================================
// FIRESTORE CRUD
// ============================================================

/**
 * Ensures Firestore is ready before performing any CRUD operation.
 * Throws a clear error if Firebase isn't available.
 */
async function ensureFirestore() {
    if (window.db && window.collection && window.addDoc) return true;
    const ready = await waitForFirebase();
    if (!ready) {
        throw new Error('No se pudo conectar con el servidor de soporte. Firebase Firestore no está disponible. Recarga la página e intenta de nuevo.');
    }
    return true;
}

async function crearTicket(data) {
    await ensureFirestore();

    const codigo = await generateUniqueTicketCode();
    const now = new Date().toISOString();
    const docData = {
        codigo,
        titulo: data.titulo,
        descripcion: data.descripcion,
        categoria: data.categoria,
        prioridad: data.prioridad || 'normal',
        estado: 'Abierto',
        status: 'Abierto',
        usuarioId: data.usuarioId,
        usuarioNombre: data.usuarioNombre,
        usuarioEmail: data.usuarioEmail,
        creadoEn: now,
        actualizadoEn: now,
        updatedAt: now,
        staffAsignadoId: null,
        staffNombre: null,
        rolMinimoRequerido: 'Soporte',
        comentariosCount: 0
    };

    // Campos opcionales del «Rastreador de errores del juego». Se guardan
    // en el MISMO documento del ticket, por lo que viajan con la misma
    // sincronización y no requieren colecciones ni reglas nuevas.
    if (data.extra && typeof data.extra === 'object') {
        Object.keys(data.extra).forEach(k => {
            if (k.charAt(0) !== '_' && data.extra[k] !== undefined) docData[k] = data.extra[k];
        });
    }

    try {
        const ref = await window.addDoc(window.collection(window.db, SOPORTE_COLLECTION), docData);
        const createdTicket = { id: ref.id, ...docData };
        console.log('[SoporteJS] Ticket creado en Firestore:', createdTicket.codigo);

        // Send Discord webhook (non-blocking)
        enviarNotificacionDiscordWebhook(createdTicket).catch(e => {
            console.warn('[SoporteJS] Error enviando webhook (no bloqueante):', e);
        });

        return createdTicket;
    } catch (err) {
        console.warn('[SoporteJS] Firestore rechazó el alta; se guarda en copia local:', err);

        // El ticket se crea IGUAL: aparece al instante para el usuario y para
        // el staff, y se sincronizará cuando la base de datos lo permita.
        const fallbackTicket = { id: 'local-' + Date.now(), ...docData };
        saveLocalTicket(fallbackTicket);

        enviarNotificacionDiscordWebhook(fallbackTicket).catch(e => {
            console.warn('[SoporteJS] Error enviando webhook fallback:', e);
        });

        return fallbackTicket;
    }
}

function variantesUsuario(userId) {
    const raw = String(userId || '').trim();
    if (!raw) return [];
    const ids = new Set([raw]);
    if (raw.startsWith('discord_')) {
        const numeric = raw.slice('discord_'.length);
        if (numeric) ids.add(numeric);
    } else if (/^\d{5,25}$/.test(raw)) {
        ids.add(`discord_${raw}`);
    }
    return Array.from(ids);
}

async function getMisTickets(userId, userEmail = '') {
    await ensureFirestore();

    const encontrados = new Map();
    const ids = variantesUsuario(userId);
    const email = String(userEmail || '').trim().toLowerCase();

    for (const id of ids) {
        const q = window.query(
            window.collection(window.db, SOPORTE_COLLECTION),
            window.where('usuarioId', '==', id)
        );
        const snap = await window.getDocs(q);
        snap.docs.forEach(d => encontrados.set(d.id, normalizarTicket({ id: d.id, ...d.data() })));
    }

    if (email) {
        const q = window.query(
            window.collection(window.db, SOPORTE_COLLECTION),
            window.where('usuarioEmail', '==', email)
        );
        const snap = await window.getDocs(q);
        snap.docs.forEach(d => encontrados.set(d.id, normalizarTicket({ id: d.id, ...d.data() })));
    }

    // Copia local del propio usuario (tickets creados o actualizados sin nube).
    Object.values(localTickets()).forEach(t => {
        if (!t || !t.id) return;
        const matchesId = ids.some(id => String(t.usuarioId || '') === id);
        const matchesEmail = Boolean(email && String(t.usuarioEmail || '').trim().toLowerCase() === email);
        if (matchesId || matchesEmail) {
            encontrados.set(t.id, combinarTicket(encontrados.get(t.id) || null, t));
        }
    });

    return Array.from(encontrados.values())
        .filter(ticketVisible)
        .map(t => normalizarTicket(t))
        .sort((a, b) => String(b.creadoEn || '').localeCompare(String(a.creadoEn || '')));
}

async function getTicketById(ticketId) {
    const local = localTickets()[ticketId];
    let remote = null;
    try {
        await ensureFirestore();
        const snap = await window.getDoc(window.fsDoc(window.db, SOPORTE_COLLECTION, ticketId));
        if (snap.exists()) remote = normalizarTicket({ id: snap.id, ...snap.data() });
    } catch (e) { /* nube no disponible */ }
    const combinado = combinarTicket(remote, local);
    return combinado && ticketVisible(combinado) ? normalizarTicket(combinado) : null;
}

async function buscarPorCodigo(codigo) {
    const code = normalizarCodigoTicket(codigo);
    if (!code) return null;
    // Se acepta con o sin '#', y también códigos antiguos sin el prefijo.
    const variantes = [code, code.slice(1)];
    const coincide = valor => variantes.includes(String(valor || '').toUpperCase().trim())
        || normalizarCodigoTicket(valor) === code;
    const localMatch = Object.values(localTickets()).find(t => coincide(t.codigo));

    try {
        await ensureFirestore();
        for (const variante of variantes) {
            const q = window.query(
                window.collection(window.db, SOPORTE_COLLECTION),
                window.where('codigo', '==', variante)
            );
            const snap = await window.getDocs(q);
            if (!snap.empty) {
                const d = snap.docs[0];
                const combinado = combinarTicket(
                    { id: d.id, ...d.data() },
                    localTickets()[d.id] || null
                );
                if (combinado && ticketVisible(combinado)) return normalizarTicket(combinado);
            }
        }
    } catch (e) { /* nube no disponible */ }
    return localMatch && ticketVisible(localMatch) ? normalizarTicket(localMatch) : null;
}

/**
 * LIMPIEZA GLOBAL: deja el sistema de tickets listo para probar desde cero.
 * Intenta borrar de verdad en Firestore (ticket + comentarios). Si las reglas
 * aún no permiten `deleteDoc`, marca `eliminado: true`, que el motor ya filtra
 * en TODAS las vistas. Siempre vacía los respaldos locales de este navegador.
 */
async function limpiarTickets() {
    const resultado = {
        total: 0, borrados: 0, ocultos: 0, comentarios: 0,
        sinPermisos: 0, legacyOcultos: 0, errores: []
    };
    try {
        await ensureFirestore();
        const snap = await window.getDocs(window.collection(window.db, SOPORTE_COLLECTION));
        resultado.total = snap.docs.length;

        for (const d of snap.docs) {
            const id = d.id;
            if (esCodigoTicketAntiguo(d.data())) resultado.legacyOcultos += 1;
            let borrado = false;
            // 1) Intentar el borrado real del documento padre.
            try {
                await window.deleteDoc(window.fsDoc(window.db, SOPORTE_COLLECTION, id));
                resultado.borrados += 1;
                borrado = true;
            } catch (e) { /* las reglas aún no permiten deleteDoc */ }

            if (borrado) {
                // 2) Sólo si el borrado funciona tiene sentido limpiar la
                //    subcolección (en paralelo, para no encadenar timeouts).
                try {
                    const cs = await window.getDocs(
                        window.collection(window.db, SOPORTE_COLLECTION, id, 'comentarios')
                    );
                    await Promise.all(cs.docs.map(c => window.deleteDoc(
                        window.fsDoc(window.db, SOPORTE_COLLECTION, id, 'comentarios', c.id)
                    ).catch(() => {})));
                    resultado.comentarios += cs.docs.length;
                } catch (e) { /* sin permisos sobre la subcolección */ }
            } else {
                // 3) Sin permisos de borrado: ocultar de inmediato en TODAS
                //    las vistas. Operación rápida y reversible.
                try {
                    await window.setDoc(
                        window.fsDoc(window.db, SOPORTE_COLLECTION, id),
                        { eliminado: true, actualizadoEn: new Date().toISOString() },
                        { merge: true }
                    );
                    resultado.ocultos += 1;
                } catch (e2) {
                    resultado.sinPermisos += 1;
                    resultado.errores.push(id + ': ' + String(e2 && e2.message || e2));
                }
            }
        }
    } catch (e) {
        resultado.errores.push(String(e && e.message || e));
    }

    writeJson(LOCAL_TICKETS_KEY, {});
    writeJson(LOCAL_COMMENTS_KEY, {});
    notifyLocalChange();
    return resultado;
}

async function getTodosLosTickets() {
    let remote = [];
    try {
        await ensureFirestore();
        // Sin orderBy: no se pierden tickets antiguos sin `creadoEn` y no
        // se exige un índice compuesto. El orden se aplica en cliente.
        const snap = await window.getDocs(window.collection(window.db, SOPORTE_COLLECTION));
        remote = snap.docs.map(d => normalizarTicket({ id: d.id, ...d.data() }));
    } catch (e) {
        console.warn('[SoporteJS] No se pudo leer la nube; se usa la copia local.', e);
    }
    return mergeTickets(remote);
}

/**
 * Actualiza un ticket. El cambio SIEMPRE se aplica: primero en la copia
 * local (respuesta inmediata en la UI) y después en Firestore. Si la nube
 * rechaza la escritura, no se lanza error: el ticket queda actualizado
 * localmente y se sincronizará cuando sea posible.
 */
async function actualizarTicket(ticketId, updates = {}) {
    const now = new Date().toISOString();
    const payload = { ...updates };

    let estado = null;
    if (payload.estado != null) estado = normalizarEstado(payload.estado);
    else if (payload.status != null) estado = normalizarEstado(payload.status);
    if (estado) {
        payload.estado = estado;
        payload.status = estado;
    }

    payload.actualizadoEn = now;
    payload.updatedAt = now;

    // 1) Respuesta inmediata SÓLO en este navegador (memoria + respaldo local).
    setPendingTicketOverride(ticketId, payload);
    const merged = patchLocalTicket(ticketId, payload);

    // 2) Escritura real en la nube: es la que ven TODOS los demás clientes.
    let cloudOk = false;
    try {
        await ensureFirestore();
        await window.setDoc(
            window.fsDoc(window.db, SOPORTE_COLLECTION, ticketId),
            payload,
            { merge: true }
        );
        cloudOk = true;
        // La nube confirmó: cualquier cambio pendiente anterior ya no aplica.
        limpiarPendienteLocalSiExiste(ticketId);
    } catch (err) {
        // Sin permisos: el cambio queda persistente en este navegador hasta
        // que la nube lo confirme. Evita que un snapshot viejo lo revierta.
        marcarPendienteLocal(ticketId, payload);
        console.warn('[SoporteJS] Firestore rechazó la escritura; sólo copia local:', err);
    }

    if (typeof window.__psPollCollection === 'function') window.__psPollCollection('soporte_tickets');
    return { id: ticketId, ...(merged || payload), cloudOk };
}

async function agregarComentario(ticketId, texto, autor, autorId, esStaff = false, autorRol = null, autorEmail = null, esSistema = false, meta = {}) {
    const now = new Date().toISOString();
    const comentario = {
        texto, autor, autorId,
        esStaff: Boolean(esStaff),
        esSistema: Boolean(esSistema),
        creadoEn: now
    };
    if (autorRol) comentario.autorRol = normalizarRol(autorRol);
    if (autorEmail) comentario.autorEmail = String(autorEmail).trim().toLowerCase();
    // Metadatos de los avisos de sistema (texto staff/usuario, tipo, fecha...).
    // Se guardan planos para que viajen igual a Firestore y a la copia local.
    if (meta && typeof meta === 'object') {
        ['textoUsuario', 'textoStaff', 'tipoSistema', 'sistemaNombre', 'sistemaDestino',
         'sistemaFecha', 'sistemaRol', 'sistemaRolColor', 'sistemaDestinoRol']
            .forEach(key => { if (meta[key] !== undefined) comentario[key] = meta[key]; });
    }

    // Local PRIMERO: quien escribe ve su mensaje al instante, sin esperar a la
    // red. Supabase sigue siendo la autoridad: al confirmarse, el id temporal
    // se cambia por el real y el snapshot remoto gana por id.
    const optimisticId = `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    appendLocalComment(ticketId, Object.assign({ id: optimisticId, _psOptimistic: true }, comentario));

    let savedId = optimisticId;
    let cloudOk = false;
    try {
        await ensureFirestore();
        const ref = await window.addDoc(
            window.collection(window.db, SOPORTE_COLLECTION, ticketId, 'comentarios'),
            comentario
        );
        savedId = ref.id;
        cloudOk = true;
        confirmarComentarioLocal(ticketId, optimisticId, savedId);
    } catch (err) {
        console.warn('[SoporteJS] Comentario guardado en copia local:', err);
    }

    // El contador es informativo: se lanza en segundo plano para que el botón
    // de enviar y el chat no esperen una segunda escritura en la nube.
    if (window.db && window.fsDoc && window.setDoc) {
        (async () => {
            try {
                let contador = null;
                if (window.increment) {
                    contador = window.increment(1);
                } else {
                    const snap = await window.getDoc(window.fsDoc(window.db, SOPORTE_COLLECTION, ticketId));
                    contador = Number(snap.data()?.comentariosCount || 0) + 1;
                }
                await window.setDoc(
                    window.fsDoc(window.db, SOPORTE_COLLECTION, ticketId),
                    { actualizadoEn: now, comentariosCount: contador },
                    { merge: true }
                );
            } catch (counterErr) {
                console.warn('[SoporteJS] El comentario se guardó, pero no se pudo actualizar el contador:', counterErr);
            }
        })();
    }

    // Refresco inmediato de los canales de tickets: la escritura ya invalidó
    // la caché REST, así que el snapshot siguiente trae el dato confirmado.
    if (typeof window.__psPollCollection === 'function') window.__psPollCollection('soporte_tickets');
    return { id: savedId, ...comentario, cloudOk };
}

async function getComentarios(ticketId) {
    let remote = [];
    try {
        await ensureFirestore();
        const q = window.query(
            window.collection(window.db, SOPORTE_COLLECTION, ticketId, 'comentarios'),
            window.orderBy('creadoEn', 'asc')
        );
        const snap = await window.getDocs(q);
        remote = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) { /* nube no disponible */ }
    return mergeComments(ticketId, remote);
}

// ============================================================
// SUSCRIPCIONES EN TIEMPO REAL (onSnapshot + copia local)
// Cada suscripción emite la mezcla de la nube y lo guardado en este
// navegador, y se refresca sola cuando cambia la copia local.
// ============================================================

async function suscribirTickets(onData, onError) {
    let remote = [];
    let remoteResolved = false;
    let cloudAttached = false;
    let unsub = null;
    const emit = () => {
        if (typeof onData !== 'function') return;
        // Se espera al primer snapshot de la nube antes de pintar: así la
        // lista nunca arranca con estados de una copia local desactualizada.
        if (cloudAttached && !remoteResolved) return;
        onData(mergeTickets(remote));
    };

    try {
        await ensureFirestore();
        if (typeof window.onSnapshot === 'function') {
            cloudAttached = true;
            unsub = window.onSnapshot(
                window.collection(window.db, SOPORTE_COLLECTION),
                snap => {
                    remoteResolved = true;
                    remote = snap.docs.map(d => normalizarTicket({ id: d.id, ...d.data() }));
                    emit();
                },
                err => {
                    console.warn('[SoporteJS] onSnapshot tickets:', err);
                    cloudAttached = false;
                    remoteResolved = true;
                    emit(); // sin nube: respaldo local
                    if (typeof onError === 'function') onError(new Error(traducirErrorFirestore(err)));
                }
            );
        }
    } catch (e) {
        console.warn('[SoporteJS] Suscripción de tickets no disponible; se usa copia local.', e);
        cloudAttached = false;
    }

    emit();
    const stopLocal = onLocalChange(emit);
    return () => {
        stopLocal();
        if (unsub) { try { unsub(); } catch (e) { /* noop */ } }
    };
}

async function suscribirTicket(ticketId, onData, onError) {
    let remote = null;
    let remoteResolved = false;
    let cloudAttached = false;
    let unsub = null;
    const emit = () => {
        if (typeof onData !== 'function') return;
        // Con listener de nube activo, se espera al PRIMER snapshot antes de
        // emitir: el modal ya fue pintado al abrirlo y así se evita un
        // parpadeo hacia atrás con una copia local desactualizada.
        if (cloudAttached && !remoteResolved) return;
        const local = localTickets()[ticketId];
        // La nube manda: un cierre hecho por otro cliente llega aquí y ya
        // no puede ser tapado por la copia local de este navegador.
        const combinado = combinarTicket(remote, local);
        if (!combinado || !ticketVisible(combinado)) {
            // Firestore confirmó que no existe (o fue eliminado): no se
            // cierra el modal, simplemente no hay datos frescos que pintar.
            if (remoteResolved) onData(null);
            return;
        }
        onData(normalizarTicket(combinado));
    };

    try {
        await ensureFirestore();
        if (typeof window.onSnapshot === 'function') {
            cloudAttached = true;
            unsub = window.onSnapshot(
                window.fsDoc(window.db, SOPORTE_COLLECTION, ticketId),
                snap => {
                    remoteResolved = true;
                    remote = snap.exists() ? normalizarTicket({ id: snap.id, ...snap.data() }) : null;
                    emit();
                },
                err => {
                    console.warn('[SoporteJS] onSnapshot ticket:', err);
                    cloudAttached = false;
                    remoteResolved = true;
                    emit(); // sin nube: se usa el respaldo local
                    if (typeof onError === 'function') onError(new Error(traducirErrorFirestore(err)));
                }
            );
        }
    } catch (e) {
        console.warn('[SoporteJS] Suscripción del ticket no disponible.', e);
        cloudAttached = false;
    }

    emit();
    const stopLocal = onLocalChange(emit);
    return () => {
        stopLocal();
        if (unsub) { try { unsub(); } catch (e) { /* noop */ } }
    };
}

async function suscribirMisTickets(userId, userEmail, onData, onError) {
    const ids = variantesUsuario(userId);
    const email = String(userEmail || '').trim().toLowerCase();
    const buckets = new Map();
    const unsubs = [];
    let cloudAttached = false;
    let esperadas = 0;
    let respondidas = 0;

    const emit = () => {
        if (typeof onData !== 'function') return;
        // Esperar a que TODAS las queries den su primer snapshot: evita
        // pintar una lista a medias o con estados locales antiguos.
        if (cloudAttached && respondidas < esperadas) return;
        const encontrados = new Map();
        // El mismo ticket puede venir por DOS queries (uid y correo). Si uno
        // de los snapshots aún no llegó, no debe pisar al más reciente.
        buckets.forEach(list => list.forEach(t => {
            if (!t || !t.id) return;
            const previo = encontrados.get(t.id);
            if (!previo || marcaTiempoTicket(t) >= marcaTiempoTicket(previo)) {
                encontrados.set(t.id, t);
            }
        }));
        Object.values(localTickets()).forEach(t => {
            if (!t || !t.id) return;
            const matchesId = ids.some(id => String(t.usuarioId || '') === id);
            const matchesEmail = Boolean(email && String(t.usuarioEmail || '').trim().toLowerCase() === email);
            if (matchesId || matchesEmail) {
                encontrados.set(t.id, combinarTicket(encontrados.get(t.id) || null, t));
            }
        });
        onData(Array.from(encontrados.values()).filter(ticketVisible)
            .map(t => normalizarTicket(t))
            .sort((a, b) => String(b.creadoEn || '').localeCompare(String(a.creadoEn || ''))));
    };

    try {
        await ensureFirestore();
        if (typeof window.onSnapshot === 'function') {
            cloudAttached = true;
            const attach = (key, q) => {
                esperadas += 1;
                unsubs.push(window.onSnapshot(q, snap => {
                    buckets.set(key, snap.docs.map(d => normalizarTicket({ id: d.id, ...d.data() })));
                    respondidas += 1;
                    emit();
                }, err => {
                    console.warn('[SoporteJS] onSnapshot mis tickets:', err);
                    buckets.set(key, []);
                    respondidas += 1;
                    emit(); // sin nube: respaldo local
                    if (typeof onError === 'function') onError(new Error(traducirErrorFirestore(err)));
                }));
            };
            if (ids.length) attach('ids', window.query(
                window.collection(window.db, SOPORTE_COLLECTION),
                window.where('usuarioId', 'in', ids)
            ));
            if (email) attach('email', window.query(
                window.collection(window.db, SOPORTE_COLLECTION),
                window.where('usuarioEmail', '==', email)
            ));
            if (!esperadas) cloudAttached = false;
        }
    } catch (e) {
        console.warn('[SoporteJS] Suscripción de mis tickets no disponible.', e);
        cloudAttached = false;
    }

    emit();
    const stopLocal = onLocalChange(emit);
    return () => {
        stopLocal();
        unsubs.forEach(unsubscribe => { try { unsubscribe(); } catch (e) { /* noop */ } });
    };
}

async function suscribirComentarios(ticketId, onData, onError) {
    let remote = [];
    let unsub = null;
    const emit = () => {
        if (typeof onData === 'function') onData(mergeComments(ticketId, remote));
    };

    try {
        await ensureFirestore();
        if (typeof window.onSnapshot === 'function') {
            const q = window.query(
                window.collection(window.db, SOPORTE_COLLECTION, ticketId, 'comentarios'),
                window.orderBy('creadoEn', 'asc')
            );
            unsub = window.onSnapshot(q, snap => {
                remote = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                emit();
            }, err => {
                console.warn('[SoporteJS] onSnapshot comentarios:', err);
                if (typeof onError === 'function') onError(new Error(traducirErrorFirestore(err)));
            });
        }
    } catch (e) {
        console.warn('[SoporteJS] Suscripción de comentarios no disponible.', e);
    }

    emit();
    const stopLocal = onLocalChange(emit);
    return () => {
        stopLocal();
        if (unsub) { try { unsub(); } catch (e) { /* noop */ } }
    };
}

// ============================================================
// EXPORTAR API PÚBLICA
// ============================================================
window.SoporteJS = {
    CATEGORIAS,
    PRIORIDADES,
    ESTADOS,
    waitForFirebase,
    ensureFirestore,
    crearTicket,
    getMisTickets,
    getTicketById,
    buscarPorCodigo,
    getTodosLosTickets,
    actualizarTicket,
    agregarComentario,
    getComentarios,
    suscribirTickets,
    suscribirTicket,
    suscribirMisTickets,
    suscribirComentarios,
    formatDate,
    formatoFechaSistema,
    normalizarEstado,
    normalizarTicket,
    traducirErrorFirestore,
    getCategoria,
    getPrioridad,
    getEstado,
    estadoBadge,
    prioridadBadge,
    escaladoBadgeHtml,
    isStaff,
    puedeVerTicket,
    cerrarTicket,
    reabrirTicket,
    tomarTicket,
    elevarTicket,
    desasignarTicket,
    agregarMensajeSistema,
    renderTextoComentario,
    ESCALADO_LABELS,
    SYSTEM_MSG_TOMADO,
    SYSTEM_MSG_CERRADO,
    SYSTEM_MSG_ELEVADO,
    SYSTEM_MSG_DESELEVADO,
    generateTicketCode,
    generateUniqueTicketCode,
    normalizarCodigoTicket,
    limpiarTickets,
    ticketVisible,
    // Roles globales / insignias dinámicas
    ROLE_BADGE_DEFS,
    normalizarRol,
    obtenerRolBadge,
    refreshRoleBadgeDefs,
    rolBadgeHtml,
    identidadComentario,
    STAFF_PUBLIC_NAME,
    STAFF_PUBLIC_ICON,
    resolverRolUsuario,
    resolverRolesComentarios,
    claveAutorComentario,
    limpiarCacheRoles,
    suscribirCambiosRoles
};

console.log('[SoporteJS] Motor de tickets de soporte inicializado');
