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

    function renderMarkdown(raw) {
        const lines = esc(raw || '').replace(/\r\n/g, '\n').split('\n');
        const out = [];
        let inList = false;
        const closeList = () => {
            if (inList) {
                out.push('</ul>');
                inList = false;
            }
        };
        const inline = (s) => s
            .replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#f8fafc;">$1</strong>')
            .replace(/`([^`]+)`/g, '<code style="background:rgba(255,255,255,0.08);padding:2px 6px;border-radius:6px;font-size:0.88em;color:#7dd3fc;">$1</code>');

        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) {
                closeList();
                continue;
            }
            if (line.startsWith('### ')) {
                closeList();
                out.push(`<h4 style="margin:14px 0 6px;font-size:1.02rem;font-weight:800;color:#7dd3fc;">${inline(line.slice(4))}</h4>`);
            } else if (line.startsWith('## ')) {
                closeList();
                out.push(`<h3 style="margin:16px 0 8px;font-size:1.15rem;font-weight:800;color:#ffffff;">${inline(line.slice(3))}</h3>`);
            } else if (line.startsWith('> ')) {
                closeList();
                out.push(`<blockquote style="margin:10px 0;padding:10px 14px;border-left:3px solid #38bdf8;background:rgba(56,189,248,0.08);border-radius:0 10px 10px 0;color:#e2e8f0;">${inline(line.slice(2))}</blockquote>`);
            } else if (/^(?:•|-|\*)\s+/.test(line)) {
                if (!inList) {
                    out.push('<ul style="margin:6px 0 12px 1.25rem;padding:0;display:flex;flex-direction:column;gap:6px;">');
                    inList = true;
                }
                out.push(`<li style="color:#cbd5e1;">${inline(line.replace(/^(?:•|-|\*)\s+/, ''))}</li>`);
            } else {
                closeList();
                out.push(`<p style="margin:0 0 10px;color:#cbd5e1;">${inline(line)}</p>`);
            }
        }
        closeList();
        return out.join('');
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

        listEl.innerHTML = filtered.map((u, idx) => {
            const rawBody = u.body || u.content || '';
            const hasMd = /(^|\n)\s*(?:#{2,3}\s+|>\s+|[•\-*]\s+)|\*\*[^*]+\*\*/.test(rawBody);
            const bodyHtml = hasMd
                ? renderMarkdown(rawBody)
                : ((window.PSBBCode && typeof window.PSBBCode.render === 'function')
                    ? window.PSBBCode.render(rawBody)
                    : esc(rawBody).replace(/\n/g, '<br>'));
            const img = String(u.image_url || '').trim();
            const dateStr = formatDate(u.created_iso || u.created_at || u.fecha);
            const expanded = idx === 0;
            const bodyId = `upd-body-${esc(u.id || idx)}`;
            return `
                <article class="card" style="margin-bottom:16px;overflow:hidden;padding:0;">
                    <div style="padding:20px 24px;">
                        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:8px;">
                            <span style="padding:4px 12px;border-radius:999px;background:rgba(0,210,255,0.14);border:1px solid rgba(0,210,255,0.45);color:#00d2ff;font-size:0.74rem;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;">${esc(u.category || 'Actualización')}</span>
                            ${u.version ? `<span style="padding:4px 10px;border-radius:999px;background:rgba(255,255,255,0.06);color:#e2e8f0;font-size:0.74rem;font-weight:700;">${esc(u.version)}</span>` : ''}
                            ${dateStr ? `<span style="font-size:0.8rem;color:#94a3b8;margin-left:auto;">${esc(dateStr)}</span>` : ''}
                        </div>
                        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                            <div style="flex:1;min-width:220px;">
                                <h2 style="margin:0 0 6px;font-size:1.32rem;font-weight:800;color:#ffffff;">${esc(u.title || 'Actualización')}</h2>
                                ${u.summary ? `<p style="margin:0;color:#7dd3fc;font-size:0.9rem;font-weight:500;line-height:1.45;">${esc(u.summary)}</p>` : ''}
                            </div>
                            <button type="button" class="upd-btn upd-btn-ghost upd-toggle-btn" data-target="${bodyId}" aria-expanded="${expanded ? 'true' : 'false'}" style="padding:7px 14px;font-size:0.78rem;flex-shrink:0;">
                                ${expanded ? '<i class="fa-solid fa-chevron-up"></i> Reducir' : '<i class="fa-solid fa-chevron-down"></i> Leer más'}
                            </button>
                        </div>
                        <div id="${bodyId}" style="display:${expanded ? 'block' : 'none'};margin-top:16px;padding-top:16px;border-top:1px solid rgba(255,255,255,0.08);">
                            ${img && /^https?:\/\//i.test(img) ? `
                                <div style="width:100%;max-height:320px;overflow:hidden;border-radius:12px;margin-bottom:16px;border:1px solid rgba(0,210,255,0.16);background:#04070d;">
                                    <img src="${esc(img)}" alt="${esc(u.title)}" loading="lazy" style="width:100%;max-height:320px;object-fit:cover;display:block;">
                                </div>` : ''}
                            <div style="color:#cbd5e1;font-size:0.95rem;line-height:1.7;">${bodyHtml}</div>
                            <div style="margin-top:14px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.06);font-size:0.78rem;color:#94a3b8;">
                                Publicado por <strong style="color:#e2e8f0;">${esc(u.author || 'Panter Studio')}</strong>
                            </div>
                        </div>
                    </div>
                </article>`;
        }).join('');
        listEl.querySelectorAll('.upd-toggle-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const target = document.getElementById(btn.getAttribute('data-target'));
                if (!target) return;
                const isOpen = target.style.display !== 'none';
                target.style.display = isOpen ? 'none' : 'block';
                btn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
                btn.innerHTML = isOpen
                    ? '<i class="fa-solid fa-chevron-down"></i> Leer más'
                    : '<i class="fa-solid fa-chevron-up"></i> Reducir';
            });
        });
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
