(function () {
    'use strict';

    const listEl = document.getElementById('actualizacionesList');
    if (!listEl) return;

    const SUPABASE_URL = 'https://hndlwmvezampajbmpqae.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_Cw95N8YDQNhc4zDGTE__Yg_C_Xj0IP4';

    let allUpdates = [];
    let currentCat = 'todas';
    let currentQuery = '';

    function esc(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatDate(val) {
        if (!val) return '';
        const d = new Date(val);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleDateString('es-ES', {
            timeZone: 'UTC',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });
    }

    function renderList() {
        const filtered = allUpdates.filter((u) => {
            if (currentCat !== 'todas' && String(u.category || '').toLowerCase() !== currentCat.toLowerCase()) {
                return false;
            }
            if (currentQuery) {
                const hay = `${u.title || ''} ${u.summary || ''} ${u.body || ''} ${u.version || ''}`.toLowerCase();
                if (!hay.includes(currentQuery)) return false;
            }
            return true;
        });

        if (!filtered.length) {
            listEl.innerHTML = `
                <article class="card" style="padding:2rem;text-align:center;">
                    <h3 style="margin:0 0 8px;color:#00d2ff;">Sin actualizaciones en esta categoría</h3>
                    <p style="margin:0;color:#94a3b8;">Las notas publicadas desde el Panel Unificado de Panter Studio aparecerán aquí al instante.</p>
                </article>`;
            return;
        }

        listEl.innerHTML = filtered.map((u) => {
            const bodyHtml = (window.PSBBCode && typeof window.PSBBCode.render === 'function')
                ? window.PSBBCode.render(u.body || u.content || '')
                : esc(u.body || u.content || '').replace(/\n/g, '<br>');
            const img = String(u.image_url || '').trim();
            const dateStr = formatDate(u.created_iso || u.created_at || u.fecha);
            return `
                <article class="card" style="margin-bottom:20px;overflow:hidden;padding:0;">
                    ${img && /^https?:\/\//i.test(img) ? `
                        <div style="width:100%;max-height:320px;overflow:hidden;border-bottom:1px solid rgba(0,210,255,0.16);background:#04070d;">
                            <img src="${esc(img)}" alt="${esc(u.title)}" loading="lazy" style="width:100%;max-height:320px;object-fit:cover;display:block;">
                        </div>` : ''}
                    <div style="padding:24px 26px;">
                        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:10px;">
                            <span style="padding:4px 12px;border-radius:999px;background:rgba(0,210,255,0.14);border:1px solid rgba(0,210,255,0.45);color:#00d2ff;font-size:0.74rem;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;">${esc(u.category || 'Actualización')}</span>
                            ${u.version ? `<span style="padding:4px 10px;border-radius:999px;background:rgba(255,255,255,0.06);color:#e2e8f0;font-size:0.74rem;font-weight:700;">${esc(u.version)}</span>` : ''}
                            ${dateStr ? `<span style="font-size:0.8rem;color:#94a3b8;margin-left:auto;">${esc(dateStr)}</span>` : ''}
                        </div>
                        <h2 style="margin:0 0 8px;font-size:1.5rem;font-weight:800;color:#ffffff;">${esc(u.title || 'Actualización')}</h2>
                        ${u.summary ? `<p style="margin:0 0 14px;color:#7dd3fc;font-size:0.95rem;font-weight:600;">${esc(u.summary)}</p>` : ''}
                        <div style="color:#cbd5e1;font-size:0.96rem;line-height:1.7;">${bodyHtml}</div>
                        <div style="margin-top:16px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.08);font-size:0.8rem;color:#94a3b8;">
                            Publicado por <strong style="color:#e2e8f0;">${esc(u.author || 'Panter Studio')}</strong>
                        </div>
                    </div>
                </article>`;
        }).join('');
    }

    async function loadUpdates() {
        listEl.innerHTML = '<div style="text-align:center;padding:2rem;color:#94a3b8;">Cargando novedades del estudio...</div>';
        try {
            const url = `${SUPABASE_URL}/rest/v1/web_colecciones?coleccion=eq.actualizaciones_studio&select=*`;
            const res = await fetch(url, {
                headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
            });
            const rows = res.ok ? await res.json() : [];
            allUpdates = Array.isArray(rows)
                ? rows.map((r) => ({ id: r.id, ...(r.datos || {}) }))
                : [];
            allUpdates.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
        } catch (_) {
            allUpdates = [];
        }

        if (!allUpdates.length) {
            allUpdates = [
                {
                    id: 'default-nt2',
                    version: 'v2.0',
                    category: 'Actualización',
                    title: 'Nuestra Tierra Job Simulator — Desarrollo Activo',
                    summary: 'Muelles de carga, Editor de Mapas 3D (.ntmap) y nuevo oficio de Mensajero en camino.',
                    body: '## 🚀 Estado Actual del Proyecto\n• **Tractocamiones y Muelles**: Maniobras de carga pesada en reversa y físicas realistas.\n• **Editor de Mapas 3D (.ntmap)**: Carreteras curvas, puentes, rotondas, terreno esculpido y tráfico IA en Android y PC.\n• **Próximo Trabajo (Mensajero)**: Rutas urbanas con vehículos propios o alquilados y entrega de paquetes.',
                    author: 'Panter Studio Game Dev',
                    created_iso: new Date().toISOString(),
                }
            ];
        }
        renderList();
    }

    const filterBar = document.getElementById('updatesFilterBar');
    if (filterBar) {
        filterBar.addEventListener('click', (e) => {
            const btn = e.target.closest('button[data-cat]');
            if (!btn) return;
            currentCat = btn.getAttribute('data-cat') || 'todas';
            filterBar.querySelectorAll('button').forEach((b) => {
                b.className = b === btn ? 'upd-btn upd-btn-primary' : 'upd-btn upd-btn-ghost';
            });
            renderList();
        });
    }

    const searchInput = document.getElementById('updatesSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', () => {
            currentQuery = searchInput.value.trim().toLowerCase();
            renderList();
        });
    }

    loadUpdates();
})();
