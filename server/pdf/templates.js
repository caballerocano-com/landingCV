import PDFDocument from 'pdfkit';
import { createWriteStream, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { OWNER, COLORS, FONTS, formatMoney, formatDateEs } from './styles.js';

const PAGE_MARGIN = 50;
const PAGE_WIDTH = 595.28; // A4 pt
const PAGE_HEIGHT = 841.89; // A4 pt
// Must stay inside the page's own bottom margin box (PAGE_HEIGHT - PAGE_MARGIN
// = 791.89); anything past that and pdfkit treats the text as not fitting and
// silently starts a new page for it instead of drawing it as a footer.
const FOOTER_Y = 780;

const ARCHIVOS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../storage/proyectos');
// Kept outside server/storage (served publicly under /storage/) so the signature image is never reachable by URL.
const FIRMA_PATH = join(dirname(fileURLToPath(import.meta.url)), '../assets/firma/firma.png');

function drawHeader(doc, { tipoDocumento, numero, fecha }) {
  const startY = PAGE_MARGIN;

  doc.font(FONTS.bold).fontSize(13).fillColor(COLORS.text)
    .text(OWNER.nombre, PAGE_MARGIN, startY);

  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted)
    .text(`NIF: ${OWNER.nif}`)
    .text(OWNER.direccion)
    .text(`Tel: ${OWNER.telefono}  ·  ${OWNER.email}`)
    .text(OWNER.web);

  doc.font(FONTS.bold).fontSize(14).fillColor(COLORS.accent)
    .text(tipoDocumento, PAGE_MARGIN, startY, { align: 'right', width: PAGE_WIDTH - 2 * PAGE_MARGIN });

  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted)
    .text(`Nº ${numero}`, { align: 'right', width: PAGE_WIDTH - 2 * PAGE_MARGIN })
    .text(`Fecha: ${formatDateEs(fecha)}`, { align: 'right', width: PAGE_WIDTH - 2 * PAGE_MARGIN });

  const afterY = Math.max(doc.y, startY + 60) + 10;
  doc.moveTo(PAGE_MARGIN, afterY).lineTo(PAGE_WIDTH - PAGE_MARGIN, afterY)
    .strokeColor(COLORS.border).lineWidth(1).stroke();

  doc.y = afterY + 16;
}

function drawClientBlock(doc, cliente) {
  if (!cliente) return;
  doc.font(FONTS.bold).fontSize(10).fillColor(COLORS.text).text('Cliente');
  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMid);
  doc.text(cliente.nombre || '');
  if (cliente.nif) doc.text(`NIF: ${cliente.nif}`);
  if (cliente.direccion_fiscal) doc.text(cliente.direccion_fiscal);
  if (cliente.telefono || cliente.email) {
    doc.text([cliente.telefono, cliente.email].filter(Boolean).join('  ·  '));
  }
  doc.moveDown(1);
}

function drawProjectBlock(doc, proyecto) {
  if (!proyecto) return;
  doc.font(FONTS.bold).fontSize(10).fillColor(COLORS.text).text(proyecto.nombre || '');
  if (proyecto.descripcion) {
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMid).text(proyecto.descripcion);
  }
  if (proyecto.direccion_obra) {
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted).text(`Dirección de obra: ${proyecto.direccion_obra}`);
  }
  doc.moveDown(1);
}

const COL = {
  desc: PAGE_MARGIN,
  descW: 235,
  qty: PAGE_MARGIN + 235,
  qtyW: 55,
  unit: PAGE_MARGIN + 290,
  unitW: 45,
  price: PAGE_MARGIN + 335,
  priceW: 75,
  total: PAGE_MARGIN + 410,
  totalW: PAGE_WIDTH - PAGE_MARGIN - (PAGE_MARGIN + 410),
};

function drawConceptsTable(doc, conceptos) {
  const tableWidth = PAGE_WIDTH - 2 * PAGE_MARGIN;
  const headerY = doc.y;

  doc.rect(PAGE_MARGIN, headerY, tableWidth, 20).fill(COLORS.bgAlt);
  doc.font(FONTS.bold).fontSize(8.5).fillColor(COLORS.textMid);
  doc.text('DESCRIPCIÓN', COL.desc + 6, headerY + 6, { width: COL.descW - 6 });
  doc.text('CANT.', COL.qty, headerY + 6, { width: COL.qtyW, align: 'right' });
  doc.text('UD.', COL.unit, headerY + 6, { width: COL.unitW, align: 'right' });
  doc.text('PRECIO', COL.price, headerY + 6, { width: COL.priceW, align: 'right' });
  doc.text('TOTAL', COL.total, headerY + 6, { width: COL.totalW - 6, align: 'right' });

  let y = headerY + 24;
  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.text);

  let subtotal = 0;
  for (const c of conceptos) {
    if (y > 720) {
      doc.addPage();
      y = PAGE_MARGIN;
    }
    const lineTotal = (Number(c.cantidad) || 0) * (Number(c.precio_unitario) || 0);
    subtotal += lineTotal;

    const nameHeight = doc.heightOfString(c.nombre || '', { width: COL.descW - 6 });
    doc.text(c.nombre || '', COL.desc + 6, y, { width: COL.descW - 6 });
    doc.text(String(c.cantidad), COL.qty, y, { width: COL.qtyW, align: 'right' });
    doc.text(c.unidad === 'hora' ? 'h' : (c.unidad || ''), COL.unit, y, { width: COL.unitW, align: 'right' });
    doc.text(formatMoney(c.precio_unitario), COL.price, y, { width: COL.priceW, align: 'right' });
    doc.text(formatMoney(lineTotal), COL.total, y, { width: COL.totalW - 6, align: 'right' });

    y += Math.max(nameHeight, 14) + 8;
    doc.moveTo(PAGE_MARGIN, y - 4).lineTo(PAGE_WIDTH - PAGE_MARGIN, y - 4)
      .strokeColor(COLORS.border).lineWidth(0.5).stroke();
  }

  doc.y = y + 6;
  return subtotal;
}

function drawTotals(doc, subtotal, ivaPorcentaje = 21) {
  const iva = subtotal * (ivaPorcentaje / 100);
  const total = subtotal + iva;

  const labelW = 120;
  const valX = PAGE_WIDTH - PAGE_MARGIN - 200;

  doc.font(FONTS.regular).fontSize(9.5).fillColor(COLORS.textMid);
  doc.text('Subtotal', valX, doc.y, { width: labelW });
  doc.text(formatMoney(subtotal), valX + labelW, doc.y - doc.currentLineHeight(), { width: 80, align: 'right' });

  doc.text(`IVA (${ivaPorcentaje}%)`, valX, doc.y, { width: labelW });
  doc.text(formatMoney(iva), valX + labelW, doc.y - doc.currentLineHeight(), { width: 80, align: 'right' });

  doc.moveDown(0.3);
  doc.font(FONTS.bold).fontSize(12).fillColor(COLORS.text);
  doc.text('TOTAL', valX, doc.y, { width: labelW });
  doc.text(formatMoney(total), valX + labelW, doc.y - doc.currentLineHeight(), { width: 80, align: 'right' });

  // The calls above leave doc.x pinned at the narrow right-hand value column;
  // reset it so whatever the caller draws next starts fresh at the left
  // margin with the full page width, instead of wrapping inside that column.
  doc.x = PAGE_MARGIN;
  doc.moveDown(1);
  return { iva, total };
}

// With no metodoPago selected, lists every option generically (used by
// presupuestos/encargos, which haven't been paid yet). Once a factura has an
// actual metodo_pago, only that one is shown — it's a statement of how the
// invoice was/will be settled, not a menu of options.
function drawPaymentBlock(doc, metodoPago) {
  doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Forma de pago');
  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted);
  if (metodoPago === 'Transferencia bancaria') {
    doc.text(`Transferencia bancaria: ${OWNER.cuenta_bancaria}`);
  } else if (metodoPago === 'Bizum') {
    doc.text(`Bizum: ${OWNER.bizum}`);
  } else if (metodoPago === 'Efectivo') {
    doc.text('Efectivo');
  } else {
    doc.text(`Transferencia bancaria: ${OWNER.cuenta_bancaria}`);
    doc.text(`Bizum: ${OWNER.bizum}`);
    doc.text('Metálico');
  }
  doc.moveDown(1);
}

function finalize(doc, filePath) {
  return new Promise((resolve, reject) => {
    const stream = createWriteStream(filePath);
    doc.pipe(stream);
    doc.end();
    stream.on('finish', () => resolve(filePath));
    stream.on('error', reject);
  });
}

export async function buildPresupuestoPDF({ presupuesto, proyecto, cliente, conceptos, filePath, fotos }) {
  const doc = new PDFDocument({ size: 'A4', margin: PAGE_MARGIN, bufferPages: true });
  drawHeader(doc, { tipoDocumento: 'PRESUPUESTO', numero: presupuesto.numero, fecha: presupuesto.created_at });
  drawClientBlock(doc, cliente);
  drawProjectBlock(doc, proyecto);

  const subtotal = drawConceptsTable(doc, conceptos);
  const { total } = drawTotals(doc, subtotal, proyecto?.iva_porcentaje ?? 21);

  if (presupuesto.porcentaje_cobro && presupuesto.porcentaje_cobro < 100) {
    const solicitado = total * (presupuesto.porcentaje_cobro / 100);
    doc.font(FONTS.bold).fontSize(10).fillColor(COLORS.accent)
      .text(`Importe solicitado (${presupuesto.porcentaje_cobro}%): ${formatMoney(solicitado)}`);
    doc.moveDown(1);
  }

  drawPaymentBlock(doc);

  if (presupuesto.notas) {
    doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Términos y condiciones');
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted).text(presupuesto.notas);
    doc.moveDown(1);
  }

  doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.textMuted)
    .text('Presupuesto válido por 30 días.', PAGE_MARGIN, 780, { width: PAGE_WIDTH - 2 * PAGE_MARGIN, align: 'center' });

  if (fotos && fotos.length > 0) {
    drawFotosAnexo(doc, fotos);
  }

  return finalize(doc, filePath);
}

export async function buildFacturaPDF({ factura, proyecto, cliente, conceptos, filePath, facturaOriginal }) {
  const doc = new PDFDocument({ size: 'A4', margin: PAGE_MARGIN });
  const esRectificativa = !!(factura.es_rectificativa || facturaOriginal);
  drawHeader(doc, {
    tipoDocumento: esRectificativa ? 'FACTURA RECTIFICATIVA' : 'FACTURA',
    numero: factura.numero || 'BORRADOR (sin número asignado)',
    fecha: factura.created_at,
  });
  drawClientBlock(doc, cliente);

  if (esRectificativa && facturaOriginal) {
    doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.accent)
      .text(`Rectifica la factura: ${facturaOriginal.numero} de fecha ${formatDateEs(facturaOriginal.created_at)}`);
    doc.moveDown(1);
  }

  if (factura.fecha_vencimiento) {
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted)
      .text(`Fecha de vencimiento: ${formatDateEs(factura.fecha_vencimiento)}`);
    doc.moveDown(0.5);
  }

  drawProjectBlock(doc, proyecto);

  const subtotal = drawConceptsTable(doc, conceptos);
  drawTotals(doc, subtotal, factura.iva_porcentaje ?? 21);

  drawPaymentBlock(doc, factura.metodo_pago);

  if (factura.notas) {
    doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Notas');
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted).text(factura.notas);
  }

  return finalize(doc, filePath);
}

export async function buildReciboPDF({ recibo, ingreso, cliente, filePath }) {
  const doc = new PDFDocument({ size: 'A4', margin: PAGE_MARGIN });

  doc.font(FONTS.bold).fontSize(12).fillColor(COLORS.text).text(OWNER.nombre);
  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted)
    .text(`NIF: ${OWNER.nif}  ·  ${OWNER.telefono}  ·  ${OWNER.email}`);
  doc.moveDown(1);

  doc.moveTo(PAGE_MARGIN, doc.y).lineTo(PAGE_WIDTH - PAGE_MARGIN, doc.y)
    .strokeColor(COLORS.border).lineWidth(1).stroke();
  doc.moveDown(1);

  doc.font(FONTS.bold).fontSize(16).fillColor(COLORS.accent)
    .text('RECIBO DE PAGO', { align: 'center' });
  doc.moveDown(1);

  doc.font(FONTS.regular).fontSize(9.5).fillColor(COLORS.textMid);
  doc.text(`Nº recibo: ${recibo.numero}`);
  doc.text(`Fecha: ${formatDateEs(ingreso.fecha)}`);
  if (cliente) doc.text(`Cliente: ${cliente.nombre}`);
  doc.moveDown(1);

  doc.font(FONTS.bold).fontSize(10).fillColor(COLORS.text).text('Concepto');
  doc.font(FONTS.regular).fontSize(9.5).fillColor(COLORS.textMid).text(ingreso.concepto);
  doc.moveDown(1);

  doc.font(FONTS.bold).fontSize(14).fillColor(COLORS.text)
    .text(`Importe recibido: ${formatMoney(ingreso.importe)}`);
  doc.moveDown(0.5);

  doc.font(FONTS.regular).fontSize(9.5).fillColor(COLORS.textMuted)
    .text(`Método de pago: ${ingreso.metodo || '—'}`);
  doc.moveDown(3);

  doc.font(FONTS.regular).fontSize(9.5).fillColor(COLORS.text).text('Recibido conforme:');
  doc.moveDown(0.5);

  const signatureLineY = doc.y + 70;
  if (existsSync(FIRMA_PATH)) {
    doc.image(FIRMA_PATH, PAGE_MARGIN, doc.y, { fit: [170, 65] });
  }
  doc.moveTo(PAGE_MARGIN, signatureLineY).lineTo(PAGE_MARGIN + 200, signatureLineY)
    .strokeColor(COLORS.border).lineWidth(1).stroke();
  doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.textMuted)
    .text('Firma', PAGE_MARGIN, signatureLineY + 4);
  doc.font(FONTS.bold).fontSize(9).fillColor(COLORS.text)
    .text('Antonio Manuel Caballero Cano', PAGE_MARGIN, signatureLineY + 16);

  return finalize(doc, filePath);
}

function stampPageNumbers(doc, pageCount) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.textMuted)
      .text(`Página ${i + 1} de ${pageCount}`, PAGE_MARGIN, FOOTER_Y, {
        width: PAGE_WIDTH - 2 * PAGE_MARGIN,
        align: 'center',
      });
  }
}

// Appends a "Anexo — Fotos de obra" section: fresh pages, 2 columns × 3 rows
// (max 6 photos/page), each photo with its own optional caption below it.
// Numbered separately from the rest of the document ("Anexo — Página X de Y",
// local to the annexe) since it's appended after the main body's own page
// numbers have already been stamped.
function drawFotosAnexo(doc, fotos) {
  if (!fotos || fotos.length === 0) return;

  const rangeBefore = doc.bufferedPageRange();
  const annexStartIndex = rangeBefore.start + rangeBefore.count;

  const cols = 2;
  const rows = 3;
  const perPage = cols * rows;
  const gapX = 16;
  const gapY = 24;
  const cellW = (PAGE_WIDTH - 2 * PAGE_MARGIN - (cols - 1) * gapX) / cols;
  const cellH = 150;
  const gridTop = PAGE_MARGIN + 40;

  for (let i = 0; i < fotos.length; i++) {
    const posInPage = i % perPage;
    if (posInPage === 0) {
      doc.addPage();
      doc.font(FONTS.bold).fontSize(13).fillColor(COLORS.text)
        .text('Anexo — Fotos de obra', PAGE_MARGIN, PAGE_MARGIN, { width: PAGE_WIDTH - 2 * PAGE_MARGIN });
    }

    const col = posInPage % cols;
    const row = Math.floor(posInPage / cols);
    const x = PAGE_MARGIN + col * (cellW + gapX);
    const y = gridTop + row * (cellH + gapY);

    const foto = fotos[i];
    const filePath = join(ARCHIVOS_DIR, String(foto.proyecto_id), foto.filename);

    if (existsSync(filePath)) {
      try {
        doc.image(filePath, x, y, { fit: [cellW, cellH], align: 'center', valign: 'center' });
      } catch (err) {
        // Skip a corrupt/unreadable image (or one in a format pdfkit can't
        // draw, e.g. WEBP/HEIC — it only supports JPEG and PNG) rather than
        // aborting the whole PDF, but log it: otherwise this fails silently
        // and the only symptom is a blank cell in the generated PDF.
        console.error(`drawFotosAnexo: no se pudo dibujar ${filePath}:`, err.message);
      }
    } else {
      console.error(`drawFotosAnexo: no existe el archivo ${filePath}`);
    }

    if (foto.descripcion) {
      doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted)
        .text(foto.descripcion, x, y + cellH + 2, { width: cellW, align: 'center' });
    }
  }

  const rangeAfter = doc.bufferedPageRange();
  const annexPageCount = (rangeAfter.start + rangeAfter.count) - annexStartIndex;
  for (let i = 0; i < annexPageCount; i++) {
    doc.switchToPage(annexStartIndex + i);
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.textMuted)
      .text(`Anexo — Página ${i + 1} de ${annexPageCount}`, PAGE_MARGIN, FOOTER_Y, {
        width: PAGE_WIDTH - 2 * PAGE_MARGIN,
        align: 'center',
      });
  }
}

export async function buildContratoPDF({
  contrato, proyecto, cliente, conceptos, firmaPngBuffer, hash, filePath, fotos,
}) {
  const doc = new PDFDocument({ size: 'A4', margin: PAGE_MARGIN, bufferPages: true });

  let pageCount = 1;
  doc.on('pageAdded', () => { pageCount++; });

  const numero = contrato.numero || `ENC-${contrato.id}`;
  drawHeader(doc, { tipoDocumento: 'ENCARGO', numero, fecha: contrato.created_at });

  doc.font(FONTS.bold).fontSize(14).fillColor(COLORS.text)
    .text('HOJA DE ENCARGO', { align: 'center' });
  doc.moveDown(1);

  drawClientBlock(doc, cliente);
  drawProjectBlock(doc, proyecto);

  const subtotal = drawConceptsTable(doc, conceptos);
  drawTotals(doc, subtotal, proyecto?.iva_porcentaje ?? 21);

  // Condiciones de pago, Formas de pago and Firma are stacked sequentially,
  // full width — never in a side column — each its own labeled block.
  if (contrato.metodo_pago || contrato.plazos_pago) {
    doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Condiciones de pago');
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted);
    if (contrato.metodo_pago) doc.text(`Método: ${contrato.metodo_pago}`);
    if (contrato.plazos_pago) doc.text(`Plazos: ${contrato.plazos_pago}`);
    doc.moveDown(1.2);
  }

  drawPaymentBlock(doc);
  doc.moveDown(0.4);

  if (contrato.terminos) {
    doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Términos y condiciones');
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMuted).text(contrato.terminos);
    doc.moveDown(1.2);
  }

  // The signature block (label + image + hash) must stay together. If it
  // doesn't fit in the remaining space, push the whole block to a new page
  // rather than splitting the image away from its "Firmado..." line.
  const SIGNATURE_BLOCK_HEIGHT = 9.5 + 8.5 + 100 + 20 + 30;
  if (doc.y + SIGNATURE_BLOCK_HEIGHT > PAGE_HEIGHT - PAGE_MARGIN) {
    doc.addPage();
  }

  doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Firma');
  doc.font(FONTS.regular).fontSize(8.5).fillColor(COLORS.textMuted)
    .text(`Firmado digitalmente el ${formatDateEs(contrato.firmado_at)} desde IP ${contrato.firmado_ip}`);
  doc.moveDown(0.5);

  if (firmaPngBuffer) {
    try {
      doc.image(firmaPngBuffer, PAGE_MARGIN, doc.y, { fit: [220, 100] });
      doc.y += 110;
    } catch {
      // ignore malformed signature image
    }
  }

  // SHA-256 verification footer: bottom of the LAST page only, right below
  // the signature — never on its own page.
  if (hash) {
    doc.moveDown(0.5);
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.textMuted)
      .text(`Verificación: ${hash}`, PAGE_MARGIN, doc.y, { width: PAGE_WIDTH - 2 * PAGE_MARGIN });
  }

  stampPageNumbers(doc, pageCount);

  if (fotos && fotos.length > 0) {
    drawFotosAnexo(doc, fotos);
  }

  return finalize(doc, filePath);
}

export async function buildDeclaracionPDF({
  declaracion, proyecto, cliente, firmaPngBuffer, hash, filePath,
}) {
  const doc = new PDFDocument({ size: 'A4', margin: PAGE_MARGIN, bufferPages: true });

  let pageCount = 1;
  doc.on('pageAdded', () => { pageCount++; });

  const numero = declaracion.numero || `DECL-${declaracion.id}`;
  drawHeader(doc, { tipoDocumento: 'DECLARACIÓN RESPONSABLE', numero, fecha: declaracion.created_at });

  doc.font(FONTS.bold).fontSize(13).fillColor(COLORS.text)
    .text('DECLARACIÓN RESPONSABLE', { align: 'center' });
  doc.font(FONTS.regular).fontSize(9.5).fillColor(COLORS.textMuted)
    .text('Aplicación del tipo reducido de IVA del 10 % en obras de renovación y reparación de viviendas', { align: 'center' });
  doc.moveDown(1.2);

  const clienteNombre = cliente?.nombre || '';
  const clienteNif = cliente?.nif || '';
  const domicilioObra = proyecto?.direccion_obra || '';

  doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Datos del cliente');
  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMid);
  doc.text(`Nombre y apellidos: ${clienteNombre}`);
  doc.text(`DNI/NIF: ${clienteNif}`);
  doc.text(`Domicilio de la vivienda donde se realizan las obras: ${domicilioObra}`);
  doc.moveDown(1);

  doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Datos de la obra');
  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMid);
  doc.text('Descripción de los trabajos realizados:');
  doc.text(declaracion.descripcion_trabajos || '—');
  doc.text(`Factura n.º: ${declaracion.factura_numero || '—'}    Fecha: ${formatDateEs(declaracion.created_at)}`);
  doc.moveDown(1);

  doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Declaración');
  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMid);
  doc.text(
    `D./D.ª ${clienteNombre}, en calidad de destinatario/a de las obras indicadas, declara bajo su responsabilidad que:`
  );
  doc.moveDown(0.5);
  const puntos = [
    'La vivienda objeto de las obras está destinada a uso particular y no se utiliza para el desarrollo de actividades empresariales o profesionales.',
    'La vivienda tiene un uso residencial y no está destinada a su cesión mediante arrendamiento a terceros.',
    'La construcción o última rehabilitación integral de la vivienda finalizó hace más de dos años respecto a la fecha de inicio de las obras.',
    'Las obras realizadas tienen la consideración de obras de renovación o reparación de vivienda particular.',
  ];
  puntos.forEach((texto, i) => {
    doc.text(`${i + 1}. ${texto}`);
    doc.moveDown(0.3);
  });
  doc.moveDown(0.5);
  doc.text(
    'Y para que así conste, a los efectos de justificar la aplicación del tipo reducido del 10 % de IVA previsto en el artículo 91.Uno.2.10.º de la Ley 37/1992, del Impuesto sobre el Valor Añadido, firma la presente declaración.'
  );
  doc.moveDown(1.2);

  // The signature block (label + image + hash) must stay together — same
  // reasoning as buildContratoPDF.
  const SIGNATURE_BLOCK_HEIGHT = 9.5 + 8.5 + 100 + 20 + 30;
  if (doc.y + SIGNATURE_BLOCK_HEIGHT > PAGE_HEIGHT - PAGE_MARGIN) {
    doc.addPage();
  }

  doc.font(FONTS.bold).fontSize(9.5).fillColor(COLORS.text).text('Firma del cliente');
  doc.font(FONTS.regular).fontSize(8.5).fillColor(COLORS.textMuted)
    .text(`Firmado digitalmente el ${formatDateEs(declaracion.firmado_at)} desde IP ${declaracion.firmado_ip}`);
  doc.moveDown(0.5);

  if (firmaPngBuffer) {
    try {
      doc.image(firmaPngBuffer, PAGE_MARGIN, doc.y, { fit: [220, 100] });
      doc.y += 110;
    } catch {
      // ignore malformed signature image
    }
  }

  doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.textMid)
    .text(`Nombre y DNI: ${clienteNombre}${clienteNif ? ' — ' + clienteNif : ''}`, PAGE_MARGIN, doc.y);

  if (hash) {
    doc.moveDown(0.5);
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.textMuted)
      .text(`Verificación: ${hash}`, PAGE_MARGIN, doc.y, { width: PAGE_WIDTH - 2 * PAGE_MARGIN });
  }

  stampPageNumbers(doc, pageCount);

  return finalize(doc, filePath);
}
