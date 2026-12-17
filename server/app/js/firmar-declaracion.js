import { el, formatDateEs } from './ui.js';

const pathParts = window.location.pathname.split('/').filter(Boolean);
const token = pathParts[pathParts.length - 1];

let hasDrawn = false;
let canvas, ctx, drawing = false;

init();

async function init() {
  let data;
  try {
    const res = await fetch(`/api/declaraciones/public/${token}`);
    data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al cargar la declaración');
  } catch (err) {
    showMessage(err.message || 'No se pudo cargar la declaración.');
    return;
  }

  if (data.estado === 'firmado') {
    showMessage(`Esta declaración ya fue firmada el ${formatDateEs(data.firmado_at)}.`);
    return;
  }
  if (data.estado === 'expirado') {
    showMessage('Este enlace ha expirado.');
    return;
  }

  document.getElementById('loading').hidden = true;
  document.getElementById('declaracion-root').hidden = false;
  renderDeclaracion(data);
  setupCanvas();
}

function showMessage(text) {
  document.getElementById('loading').hidden = true;
  const screen = document.getElementById('message-screen');
  screen.hidden = false;
  screen.textContent = '';
  screen.appendChild(el('p', { text }));
}

function renderDeclaracion(data) {
  const { proyecto, cliente, declaracion } = data;

  const info = document.getElementById('declaracion-info');
  info.appendChild(el('h2', { text: 'Datos del cliente' }));
  if (cliente) {
    info.appendChild(el('p', { text: `Nombre y apellidos: ${cliente.nombre || ''}` }));
    info.appendChild(el('p', { text: `DNI/NIF: ${cliente.nif || ''}` }));
  }
  info.appendChild(el('p', { text: `Domicilio de la vivienda donde se realizan las obras: ${proyecto?.direccion_obra || ''}` }));

  info.appendChild(el('h2', { className: 'mt-16', text: 'Datos de la obra' }));
  info.appendChild(el('p', { text: `Descripción de los trabajos realizados: ${declaracion.descripcion_trabajos || '—'}` }));
  info.appendChild(el('p', { text: `Factura n.º: ${declaracion.factura_numero || '—'}` }));
  info.appendChild(el('p', { className: 'text-muted', text: `Fecha: ${formatDateEs(declaracion.created_at)}` }));

  document.getElementById('declaracion-intro').textContent =
    `D./D.ª ${cliente?.nombre || ''}, en calidad de destinatario/a de las obras indicadas, declara bajo su responsabilidad que:`;
}

function setupCanvas() {
  canvas = document.getElementById('signature-canvas');
  ctx = canvas.getContext('2d');

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = rect.width * ratio;
    canvas.height = rect.height * ratio;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#0f1f2e';
  };
  resize();

  const getPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    const point = e.touches ? e.touches[0] : e;
    return { x: point.clientX - rect.left, y: point.clientY - rect.top };
  };

  const start = (e) => {
    e.preventDefault();
    drawing = true;
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const move = (e) => {
    if (!drawing) return;
    e.preventDefault();
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!hasDrawn) {
      hasDrawn = true;
      document.getElementById('submit-signature').disabled = false;
    }
  };
  const end = (e) => {
    e.preventDefault();
    drawing = false;
  };

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);

  canvas.addEventListener('touchstart', start, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  canvas.addEventListener('touchend', end, { passive: false });

  document.getElementById('clear-signature').addEventListener('click', () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasDrawn = false;
    document.getElementById('submit-signature').disabled = true;
  });

  document.getElementById('submit-signature').addEventListener('click', onSubmitSignature);
}

async function onSubmitSignature() {
  const errorEl = document.getElementById('sign-error');
  errorEl.hidden = true;

  const submitBtn = document.getElementById('submit-signature');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Enviando…';

  const firma = canvas.toDataURL('image/png');

  try {
    const res = await fetch(`/api/declaraciones/firmar/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firma }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al firmar la declaración');

    document.getElementById('declaracion-root').hidden = true;
    const screen = document.getElementById('message-screen');
    screen.hidden = false;
    screen.textContent = '';
    screen.appendChild(el('p', { text: '¡Declaración firmada correctamente!' }));
    screen.appendChild(el('a', {
      href: data.downloadUrl,
      target: '_blank',
      className: 'btn btn-primary mt-16',
      text: 'Descargar declaración firmada',
    }));
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
    submitBtn.disabled = false;
    submitBtn.textContent = 'Firmar y confirmar';
  }
}
