import { apiFetch } from './api.js';
import { guard } from './auth.js';
import { el, badge, mountChrome } from './ui.js';

// A monotonically increasing token: if a newer call starts before an
// older one's fetch resolves, the older one's result is discarded instead
// of being rendered (which would either duplicate or race with the newer
// one for who clears the list last). Declared before the guard() block
// below since loadProjects() (called synchronously there) closes over it.
let loadToken = 0;

if (await guard()) {
  mountChrome('dashboard', 'Proyectos activos');
  loadProjects();

  // pageshow fires after every load, not just when the page is restored
  // from the back/forward cache — persisted distinguishes the two. Without
  // this check, a fresh load always fired loadProjects() a second time
  // while the first call's fetch could still be in flight, and since the
  // list used to be cleared before that fetch rather than right before
  // rendering, both calls' cards could land on top of each other.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) loadProjects();
  });
}

async function loadProjects() {
  const token = ++loadToken;
  const listEl = document.getElementById('projects-list');

  let proyectos;
  try {
    proyectos = await apiFetch('/proyectos');
  } catch {
    if (token !== loadToken) return;
    listEl.textContent = '';
    listEl.appendChild(el('div', { className: 'empty-state', text: 'No se pudieron cargar los proyectos.' }));
    return;
  }

  if (token !== loadToken) return;

  const activos = (proyectos || []).filter((p) => p.estado !== 'finalizado');
  listEl.textContent = '';

  if (activos.length === 0) {
    listEl.appendChild(el('div', { className: 'empty-state' }, [
      el('p', { text: 'No hay proyectos activos.' }),
      el('a', { href: '/app/proyectos.html?new=1', className: 'btn btn-primary mt-16', text: '+ Nuevo proyecto' }),
    ]));
    return;
  }

  for (const p of activos) {
    listEl.appendChild(buildCard(p));
  }
}

function buildCard(p) {
  const card = el('div', { className: 'card project-card' });

  const top = el('div', { className: 'project-card__top' }, [
    el('div', {}, [
      el('div', { className: 'project-card__name', text: p.nombre }),
      el('div', { className: 'project-card__client', text: p.cliente_nombre || 'Sin cliente' }),
    ]),
    badge(p.estado),
  ]);
  card.appendChild(top);

  if (p.tipo_servicio) {
    card.appendChild(el('div', { className: 'text-muted', text: p.tipo_servicio }));
  }

  const actions = el('div', { className: 'project-card__actions' }, [
    el('a', { href: `/app/proyecto.html?id=${p.id}`, className: 'btn btn-secondary btn-sm' }, [
      el('i', { className: 'ti ti-eye' }), ' Ver proyecto',
    ]),
    el('a', { href: `/app/proyecto.html?id=${p.id}&action=horas`, className: 'btn btn-secondary btn-sm' }, [
      el('i', { className: 'ti ti-clock' }), ' Añadir horas',
    ]),
    el('a', { href: `/app/proyecto.html?id=${p.id}&action=gasto`, className: 'btn btn-secondary btn-sm' }, [
      el('i', { className: 'ti ti-receipt' }), ' Añadir gasto',
    ]),
  ]);
  card.appendChild(actions);

  card.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    window.location.href = `/app/proyecto.html?id=${p.id}`;
  });

  return card;
}
