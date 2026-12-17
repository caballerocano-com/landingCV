import crypto from 'crypto';
import { createReadStream, existsSync, readFileSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import db from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { buildDeclaracionPDF } from '../pdf/templates.js';
import { generarNumero } from './documentos.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STORAGE_DIR = join(__dirname, '../storage/declaraciones');

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function proyectoConCliente(proyectoId) {
  return db.prepare(
    `SELECT p.*, c.nombre AS cliente_nombre FROM proyectos p
     LEFT JOIN clientes c ON c.id = p.cliente_id WHERE p.id = ?`
  ).get(proyectoId);
}

// Default description filled in at creation time from the proyecto's own
// conceptos (excluido = 0, same set used on facturas/encargos) — editable
// afterwards while still borrador.
function descripcionPorDefecto(proyectoId) {
  const conceptos = db.prepare('SELECT nombre FROM conceptos WHERE proyecto_id = ? AND excluido = 0 ORDER BY orden ASC, id ASC').all(proyectoId);
  return conceptos.map((c) => c.nombre).join(', ');
}

export default async function declaracionesRoutes(app) {
  // ── Protected routes ──────────────────────────────────────────────

  app.register(async (protectedApp) => {
    protectedApp.addHook('preHandler', requireAuth);

    protectedApp.get('/api/declaraciones', async (req) => {
      const { proyecto_id } = req.query || {};
      if (proyecto_id) {
        return db.prepare('SELECT * FROM declaraciones WHERE proyecto_id = ? ORDER BY created_at DESC').all(proyecto_id);
      }
      return db.prepare('SELECT * FROM declaraciones ORDER BY created_at DESC').all();
    });

    protectedApp.post('/api/declaraciones', async (req, reply) => {
      const { proyecto_id, factura_numero, descripcion_trabajos } = req.body || {};
      if (!proyecto_id) return reply.code(400).send({ error: 'proyecto_id es obligatorio' });

      const proyecto = db.prepare('SELECT * FROM proyectos WHERE id = ?').get(proyecto_id);
      if (!proyecto) return reply.code(404).send({ error: 'Proyecto no encontrado' });

      const token = crypto.randomBytes(16).toString('hex');
      const expiresAt = new Date(Date.now() + THIRTY_DAYS_MS).toISOString();
      const numero = generarNumero('declaracion');
      const descripcion = descripcion_trabajos !== undefined && descripcion_trabajos !== ''
        ? descripcion_trabajos
        : descripcionPorDefecto(proyecto_id);

      const result = db.prepare(
        `INSERT INTO declaraciones (proyecto_id, numero, token, factura_numero, descripcion_trabajos, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(proyecto_id, numero, token, factura_numero || null, descripcion || null, expiresAt);

      return db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(result.lastInsertRowid);
    });

    protectedApp.get('/api/declaraciones/:id', async (req, reply) => {
      const declaracion = db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
      if (!declaracion) return reply.code(404).send({ error: 'No encontrado' });
      return declaracion;
    });

    protectedApp.put('/api/declaraciones/:id', async (req, reply) => {
      const existing = db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
      if (!existing) return reply.code(404).send({ error: 'No encontrado' });
      if (existing.estado !== 'borrador') {
        return reply.code(403).send({ error: 'No se puede editar un documento ya emitido' });
      }

      const { factura_numero, descripcion_trabajos } = req.body || {};
      db.prepare(
        `UPDATE declaraciones SET factura_numero = ?, descripcion_trabajos = ? WHERE id = ?`
      ).run(
        factura_numero ?? existing.factura_numero,
        descripcion_trabajos ?? existing.descripcion_trabajos,
        req.params.id
      );

      // PDF is only generated at signing time — no regeneration here.
      return db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
    });

    protectedApp.delete('/api/declaraciones/:id', async (req, reply) => {
      const existing = db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
      if (!existing) return reply.code(404).send({ error: 'No encontrado' });
      if (existing.estado !== 'borrador') {
        return reply.code(403).send({ error: 'Solo se pueden eliminar borradores' });
      }

      if (existing.pdf_path) {
        try { unlinkSync(existing.pdf_path); } catch { /* already gone */ }
      }
      db.prepare('DELETE FROM declaraciones WHERE id = ?').run(req.params.id);
      return { success: true };
    });

    protectedApp.patch('/api/declaraciones/:id/enviar', async (req, reply) => {
      const existing = db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
      if (!existing) return reply.code(404).send({ error: 'No encontrado' });
      if (existing.estado !== 'borrador') {
        return db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
      }

      db.prepare(`UPDATE declaraciones SET estado = 'enviado' WHERE id = ?`).run(req.params.id);
      return db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
    });

    protectedApp.patch('/api/declaraciones/:id/anular', async (req, reply) => {
      const existing = db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
      if (!existing) return reply.code(404).send({ error: 'No encontrado' });
      if (existing.estado !== 'enviado') {
        return reply.code(403).send({ error: 'Este documento no se puede anular' });
      }

      db.prepare(`UPDATE declaraciones SET estado = 'anulado' WHERE id = ?`).run(req.params.id);
      return db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
    });

    protectedApp.get('/api/declaraciones/:id/pdf', async (req, reply) => {
      const declaracion = db.prepare('SELECT * FROM declaraciones WHERE id = ?').get(req.params.id);
      if (!declaracion || !declaracion.pdf_path || !existsSync(declaracion.pdf_path)) {
        return reply.code(404).send({ error: 'PDF no encontrado' });
      }
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `inline; filename="declaracion-${declaracion.id}.pdf"`);
      return reply.send(createReadStream(declaracion.pdf_path));
    });
  });

  // ── Public routes (no auth) ─────────────────────────────────────────

  app.get('/api/declaraciones/public/:token/pdf', async (req, reply) => {
    const declaracion = db.prepare('SELECT * FROM declaraciones WHERE token = ?').get(req.params.token);
    if (!declaracion || declaracion.estado !== 'firmado' || !declaracion.pdf_path || !existsSync(declaracion.pdf_path)) {
      return reply.code(404).send({ error: 'PDF no encontrado' });
    }
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `inline; filename="declaracion-${declaracion.id}.pdf"`);
    return reply.send(createReadStream(declaracion.pdf_path));
  });

  app.get('/api/declaraciones/public/:token', async (req, reply) => {
    const declaracion = db.prepare('SELECT * FROM declaraciones WHERE token = ?').get(req.params.token);
    if (!declaracion) return reply.code(404).send({ error: 'Declaración no encontrada' });

    if (declaracion.estado === 'firmado') {
      return { estado: 'firmado', firmado_at: declaracion.firmado_at };
    }

    if (new Date(declaracion.expires_at).getTime() < Date.now()) {
      return { estado: 'expirado' };
    }

    const proyecto = proyectoConCliente(declaracion.proyecto_id);
    const cliente = proyecto?.cliente_id ? db.prepare('SELECT * FROM clientes WHERE id = ?').get(proyecto.cliente_id) : null;

    return {
      estado: declaracion.estado,
      declaracion: {
        id: declaracion.id,
        numero: declaracion.numero,
        factura_numero: declaracion.factura_numero,
        descripcion_trabajos: declaracion.descripcion_trabajos,
        created_at: declaracion.created_at,
        expires_at: declaracion.expires_at,
      },
      proyecto,
      cliente,
    };
  });

  app.post('/api/declaraciones/firmar/:token', async (req, reply) => {
    const declaracion = db.prepare('SELECT * FROM declaraciones WHERE token = ?').get(req.params.token);
    if (!declaracion) return reply.code(404).send({ error: 'Declaración no encontrada' });
    if (declaracion.estado === 'firmado') return reply.code(409).send({ error: 'Este documento ya fue firmado' });
    if (new Date(declaracion.expires_at).getTime() < Date.now()) {
      db.prepare(`UPDATE declaraciones SET estado = 'expirado' WHERE id = ?`).run(declaracion.id);
      return reply.code(410).send({ error: 'Este enlace ha expirado' });
    }

    const { firma } = req.body || {};
    if (!firma || typeof firma !== 'string') {
      return reply.code(400).send({ error: 'Falta la firma' });
    }

    const base64Data = firma.replace(/^data:image\/png;base64,/, '');
    const firmaPngBuffer = Buffer.from(base64Data, 'base64');

    const proyecto = proyectoConCliente(declaracion.proyecto_id);
    const cliente = proyecto?.cliente_id ? db.prepare('SELECT * FROM clientes WHERE id = ?').get(proyecto.cliente_id) : null;

    const firmadoAt = new Date().toISOString();
    const firmadoIp = req.ip || req.headers['x-forwarded-for'] || '';

    const declaracionParaPdf = { ...declaracion, firmado_at: firmadoAt, firmado_ip: firmadoIp };

    const filePath = join(STORAGE_DIR, `declaracion-${declaracion.id}-${declaracion.token}.pdf`);

    await buildDeclaracionPDF({
      declaracion: declaracionParaPdf, proyecto, cliente, firmaPngBuffer, hash: null, filePath,
    });

    const pdfBuffer = readFileSync(filePath);
    const hash = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

    await buildDeclaracionPDF({
      declaracion: declaracionParaPdf, proyecto, cliente, firmaPngBuffer, hash, filePath,
    });

    const finalHash = crypto.createHash('sha256').update(readFileSync(filePath)).digest('hex');

    db.prepare(
      `UPDATE declaraciones SET estado = 'firmado', firmado_at = ?, firmado_ip = ?, pdf_path = ?, pdf_hash = ? WHERE id = ?`
    ).run(firmadoAt, firmadoIp, filePath, finalHash, declaracion.id);

    return {
      ok: true,
      downloadUrl: `/api/declaraciones/public/${declaracion.token}/pdf`,
    };
  });
}
