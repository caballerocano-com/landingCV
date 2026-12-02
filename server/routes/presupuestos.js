import { createReadStream, existsSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import db from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { buildPresupuestoPDF } from '../pdf/templates.js';
import { generarNumero } from './documentos.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STORAGE_DIR = join(__dirname, '../storage/presupuestos');

export default async function presupuestosRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.get('/api/presupuestos', async (req) => {
    const { proyecto_id } = req.query || {};
    if (proyecto_id) {
      return db.prepare('SELECT * FROM presupuestos WHERE proyecto_id = ? ORDER BY created_at DESC').all(proyecto_id);
    }
    return db.prepare('SELECT * FROM presupuestos ORDER BY created_at DESC').all();
  });

  app.post('/api/presupuestos', async (req, reply) => {
    const { proyecto_id, porcentaje_cobro, notas } = req.body || {};
    if (!proyecto_id) return reply.code(400).send({ error: 'proyecto_id es obligatorio' });

    const proyecto = db.prepare('SELECT * FROM proyectos WHERE id = ?').get(proyecto_id);
    if (!proyecto) return reply.code(404).send({ error: 'Proyecto no encontrado' });

    const cliente = proyecto.cliente_id
      ? db.prepare('SELECT * FROM clientes WHERE id = ?').get(proyecto.cliente_id)
      : null;
    const conceptos = db.prepare('SELECT * FROM conceptos WHERE proyecto_id = ? AND excluido = 0 ORDER BY orden ASC, id ASC').all(proyecto_id);

    const numero = generarNumero('presupuesto');

    const result = db.prepare(
      `INSERT INTO presupuestos (proyecto_id, numero, porcentaje_cobro, notas) VALUES (?, ?, ?, ?)`
    ).run(proyecto_id, numero, porcentaje_cobro ?? 100, notas || null);

    const presupuesto = db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(result.lastInsertRowid);

    // No fotos yet: this presupuesto's own photo annex (distinct from any
    // other presupuesto on the same proyecto) is picked afterwards from the
    // edit form and saved via PUT below.
    const filePath = join(STORAGE_DIR, `${numero}.pdf`);
    await buildPresupuestoPDF({ presupuesto, proyecto, cliente, conceptos, fotos: [], filePath });

    db.prepare('UPDATE presupuestos SET pdf_path = ? WHERE id = ?').run(filePath, presupuesto.id);

    return db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(presupuesto.id);
  });

  app.get('/api/presupuestos/:id', async (req, reply) => {
    const presupuesto = db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);
    if (!presupuesto) return reply.code(404).send({ error: 'No encontrado' });
    return presupuesto;
  });

  app.put('/api/presupuestos/:id', async (req, reply) => {
    const existing = db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);
    if (!existing) return reply.code(404).send({ error: 'No encontrado' });
    if (existing.estado !== 'borrador') {
      return reply.code(403).send({ error: 'No se puede editar un documento ya emitido' });
    }

    const { porcentaje_cobro, estado, notas, archivo_ids } = req.body || {};
    db.prepare(
      `UPDATE presupuestos SET porcentaje_cobro = ?, estado = ?, notas = ? WHERE id = ?`
    ).run(
      porcentaje_cobro ?? existing.porcentaje_cobro,
      estado ?? existing.estado,
      notas ?? existing.notas,
      req.params.id
    );

    // archivo_ids, when sent, replaces this presupuesto's own photo
    // selection outright (not a merge) — only with fotos that actually
    // belong to the same proyecto, so one presupuesto can never pull in a
    // photo meant for another proyecto.
    if (Array.isArray(archivo_ids)) {
      const propios = db.prepare(`SELECT id FROM archivos WHERE proyecto_id = ? AND tipo = 'foto'`)
        .all(existing.proyecto_id).map((a) => a.id);
      const propiosSet = new Set(propios);
      const validos = [...new Set(archivo_ids.filter((id) => propiosSet.has(id)))];

      db.transaction(() => {
        db.prepare('DELETE FROM presupuesto_fotos WHERE presupuesto_id = ?').run(req.params.id);
        const insert = db.prepare('INSERT INTO presupuesto_fotos (presupuesto_id, archivo_id) VALUES (?, ?)');
        for (const archivoId of validos) insert.run(req.params.id, archivoId);
      })();
    }

    const presupuesto = db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);

    const proyecto = db.prepare('SELECT * FROM proyectos WHERE id = ?').get(presupuesto.proyecto_id);
    const cliente = proyecto?.cliente_id
      ? db.prepare('SELECT * FROM clientes WHERE id = ?').get(proyecto.cliente_id)
      : null;
    const conceptos = db.prepare('SELECT * FROM conceptos WHERE proyecto_id = ? AND excluido = 0 ORDER BY orden ASC, id ASC').all(presupuesto.proyecto_id);
    const fotos = db.prepare(
      `SELECT a.* FROM archivos a
       JOIN presupuesto_fotos pf ON pf.archivo_id = a.id
       WHERE pf.presupuesto_id = ? ORDER BY a.created_at ASC`
    ).all(presupuesto.id);
    const filePath = presupuesto.pdf_path || join(STORAGE_DIR, `${presupuesto.numero}.pdf`);
    await buildPresupuestoPDF({ presupuesto, proyecto, cliente, conceptos, fotos, filePath });
    if (!presupuesto.pdf_path) {
      db.prepare('UPDATE presupuestos SET pdf_path = ? WHERE id = ?').run(filePath, presupuesto.id);
    }

    return db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);
  });

  app.delete('/api/presupuestos/:id', async (req, reply) => {
    const existing = db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);
    if (!existing) return reply.code(404).send({ error: 'No encontrado' });
    if (existing.estado !== 'borrador') {
      return reply.code(403).send({ error: 'Solo se pueden eliminar borradores' });
    }

    if (existing.pdf_path) {
      try { unlinkSync(existing.pdf_path); } catch { /* already gone */ }
    }
    db.prepare('DELETE FROM presupuestos WHERE id = ?').run(req.params.id);
    // Deleted document numbers are never reused (fiscal integrity)
    return { success: true };
  });

  app.patch('/api/presupuestos/:id/anular', async (req, reply) => {
    const existing = db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);
    if (!existing) return reply.code(404).send({ error: 'No encontrado' });
    if (existing.estado === 'borrador' || existing.estado === 'anulado') {
      return reply.code(403).send({ error: 'Este documento no se puede anular' });
    }

    db.prepare(`UPDATE presupuestos SET estado = 'anulado' WHERE id = ?`).run(req.params.id);
    return db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);
  });

  app.get('/api/presupuestos/:id/pdf', async (req, reply) => {
    const presupuesto = db.prepare('SELECT * FROM presupuestos WHERE id = ?').get(req.params.id);
    if (!presupuesto || !presupuesto.pdf_path || !existsSync(presupuesto.pdf_path)) {
      return reply.code(404).send({ error: 'PDF no encontrado' });
    }
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `inline; filename="${presupuesto.numero}.pdf"`);
    return reply.send(createReadStream(presupuesto.pdf_path));
  });
}
