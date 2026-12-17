CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  nif TEXT,
  direccion_fiscal TEXT,
  telefono TEXT,
  email TEXT,
  notas TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS proyectos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER REFERENCES clientes(id),
  nombre TEXT NOT NULL,
  descripcion TEXT,
  tipo_servicio TEXT,
  direccion_obra TEXT,
  estado TEXT DEFAULT 'creado',
  -- Default IVA for this proyecto's conceptos totals preview, presupuestos
  -- and encargos (which have no IVA field of their own). A factura keeps
  -- its own iva_porcentaje, picked up from this default only when created.
  iva_porcentaje REAL DEFAULT 21,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tipos_servicio (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS elementos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  precio_unitario REAL DEFAULT 0,
  unidad TEXT DEFAULT 'ud',
  activo INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS conceptos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER REFERENCES proyectos(id),
  elemento_id INTEGER,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  cantidad REAL DEFAULT 1,
  precio_unitario REAL DEFAULT 0,
  unidad TEXT DEFAULT 'ud',
  completado INTEGER DEFAULT 0,
  orden INTEGER DEFAULT 0,
  excluido INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS presupuestos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER REFERENCES proyectos(id),
  numero TEXT NOT NULL UNIQUE,
  porcentaje_cobro INTEGER DEFAULT 100,
  estado TEXT DEFAULT 'borrador',
  notas TEXT,
  pdf_path TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS facturas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER REFERENCES proyectos(id),
  presupuesto_id INTEGER,
  numero TEXT UNIQUE,
  iva_porcentaje REAL DEFAULT 21,
  metodo_pago TEXT,
  estado TEXT DEFAULT 'borrador',
  fecha_vencimiento TEXT,
  notas TEXT,
  pdf_path TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  factura_original_id INTEGER REFERENCES facturas(id),
  es_rectificativa INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS contratos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER REFERENCES proyectos(id),
  numero TEXT,
  token TEXT NOT NULL UNIQUE,
  terminos TEXT,
  metodo_pago TEXT,
  plazos_pago TEXT,
  estado TEXT DEFAULT 'borrador',
  firmado_at TEXT,
  firmado_ip TEXT,
  pdf_path TEXT,
  pdf_hash TEXT,
  expires_at TEXT,
  incluir_fotos INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_contratos_numero ON contratos(numero) WHERE numero IS NOT NULL;

-- Declaración responsable para aplicar el IVA reducido del 10% en obras de
-- renovación/reparación de vivienda. Cuelga del proyecto (no de una factura
-- concreta): factura_numero es un texto libre, editable, que se puede
-- rellenar desde una de las facturas del proyecto solo como ayuda al crear
-- el documento. Firmado con el mismo sistema que contratos (token público +
-- firma dibujada + hash de verificación).
CREATE TABLE IF NOT EXISTS declaraciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER REFERENCES proyectos(id),
  numero TEXT,
  token TEXT NOT NULL UNIQUE,
  factura_numero TEXT,
  descripcion_trabajos TEXT,
  estado TEXT DEFAULT 'borrador',
  firmado_at TEXT,
  firmado_ip TEXT,
  pdf_path TEXT,
  pdf_hash TEXT,
  expires_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_declaraciones_numero ON declaraciones(numero) WHERE numero IS NOT NULL;

CREATE TABLE IF NOT EXISTS ingresos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER,
  factura_id INTEGER,
  presupuesto_id INTEGER,
  concepto TEXT NOT NULL,
  importe REAL NOT NULL,
  fecha TEXT NOT NULL,
  metodo TEXT,
  notas TEXT,
  recibo_pdf_path TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recibos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ingreso_id INTEGER REFERENCES ingresos(id),
  numero TEXT NOT NULL UNIQUE,
  estado TEXT DEFAULT 'emitido',
  pdf_path TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS gastos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER,
  concepto TEXT NOT NULL,
  importe REAL NOT NULL,
  fecha TEXT NOT NULL,
  categoria TEXT,
  notas TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS horas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER REFERENCES proyectos(id),
  fecha TEXT NOT NULL,
  horas REAL NOT NULL,
  descripcion TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS archivos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK(tipo IN ('foto', 'video')),
  descripcion TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Which of the proyecto's archivos (tipo='foto') are attached as the photo
-- annex of a given presupuesto — e.g. three presupuestos on the same
-- proyecto comparing flooring options can each carry only their own photo.
CREATE TABLE IF NOT EXISTS presupuesto_fotos (
  presupuesto_id INTEGER NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
  archivo_id INTEGER NOT NULL REFERENCES archivos(id) ON DELETE CASCADE,
  PRIMARY KEY (presupuesto_id, archivo_id)
);

CREATE TABLE IF NOT EXISTS notas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  texto TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Per (tipo, anio) correlative counters for document series that reset
-- every calendar year (currently 'factura' and 'rectificativa'; other
-- types keep using the config.ultimo_num_* counters for now).
CREATE TABLE IF NOT EXISTS series (
  tipo TEXT NOT NULL,
  anio INTEGER NOT NULL,
  ultimo_numero INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tipo, anio)
);

CREATE TABLE IF NOT EXISTS config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  ultimo_num_presupuesto INTEGER DEFAULT 0,
  ultimo_num_factura INTEGER DEFAULT 0,
  ultimo_num_recibo INTEGER DEFAULT 0,
  ultimo_num_encargo INTEGER DEFAULT 0,
  ultimo_num_rectificativa INTEGER DEFAULT 0
);

INSERT OR IGNORE INTO config (id, ultimo_num_presupuesto, ultimo_num_factura, ultimo_num_recibo, ultimo_num_encargo, ultimo_num_rectificativa)
VALUES (1, 0, 0, 0, 0, 0);
