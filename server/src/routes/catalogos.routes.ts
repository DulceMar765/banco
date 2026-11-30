import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';
import {
  isAreaCatalogAvailable,
  resolveActorUserId,
  sanitizeErrorMessage,
  setMysqlSessionActor,
  writeAuditLog
} from '../utils/systemState.js';

export const catalogosRouter = Router();

function parseFechaTemporada(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const [year, month, day] = value.split('-').map(Number);
  if (year < 2000 || year > 2100) return null;

  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toISOString().slice(0, 10) === value ? date : null;
}

function validarTemporada(body: any) {
  const nombre = String(body?.nombre || '').trim();
  const inicio = parseFechaTemporada(body?.inicio);
  const fin = parseFechaTemporada(body?.fin);
  const activa = body?.activa ?? false;

  if (nombre.length < 3 || nombre.length > 120 || !inicio || !fin) {
    return {
      error:
        'Nombre (3 a 120 caracteres) y fechas válidas en formato AAAA-MM-DD, con años de 2000 a 2100, son obligatorios.'
    };
  }
  if (fin < inicio) {
    return { error: 'La fecha de fin no puede ser anterior a la fecha de inicio.' };
  }
  if (typeof activa !== 'boolean') {
    return { error: 'El estado activo de la temporada debe ser booleano.' };
  }

  return { nombre, inicio, fin, activa };
}

/**
 * GET /api/catalogos/temporadas
 * Retorna las temporadas de catálogo con sus promociones activas (ModuloCatalogos.tsx).
 * Respeta la disponibilidad configurada para el área Supervisor.
 */
catalogosRouter.get('/temporadas', async (_req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Supervisor');
    if (!disponible) {
      return res.status(403).json({
        error:
          'La disponibilidad de catálogos para Supervisor está deshabilitada por Administración.'
      });
    }

    const [temporadas, promosActivas] = await Promise.all([
      prisma.catalog_seasons.findMany({
        include: { loyalty_catalog_items: true },
        orderBy: { starts_on: 'desc' }
      }),
      prisma.promotions.findMany({
        where: { status: 'ACTIVE' },
        orderBy: { starts_at: 'desc' }
      })
    ]);

    const resultado = temporadas.map((t) => ({
      id: t.id.toString(),
      nombre: t.name,
      descripcion: `Catálogo de temporada vigente ${t.name} (${t.loyalty_catalog_items.length} recompensas)`,
      inicio: t.starts_on.toISOString().split('T')[0],
      fin: t.ends_on.toISOString().split('T')[0],
      estado: t.is_active ? 'Publicado' : 'Inactivo',
      promociones: promosActivas
        .filter((p) => p.starts_at <= t.ends_on && p.ends_at >= t.starts_on)
        .map((p) => ({
          id: p.id.toString(),
          nombre: p.title,
          descripcion: p.message,
          beneficio: p.message,
          vigencia: `${p.starts_at.toISOString().split('T')[0]} al ${p.ends_at.toISOString().split('T')[0]}`
        }))
    }));

    res.json(serializeData(resultado));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudieron consultar las temporadas y promociones.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

catalogosRouter.post('/temporadas', async (req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Supervisor');
    if (!disponible) {
      return res.status(403).json({
        error:
          'La disponibilidad de catálogos para Supervisor está deshabilitada por Administración.'
      });
    }

    const datos = validarTemporada(req.body);
    if ('error' in datos) {
      return res.status(400).json({ error: datos.error });
    }

    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
    });
    if (!actorId) {
      return res.status(403).json({
        error: 'No se pudo identificar al Supervisor que registra la temporada.'
      });
    }

    const temporada = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const creada = await tx.catalog_seasons.create({
        data: {
          name: datos.nombre,
          starts_on: datos.inicio,
          ends_on: datos.fin,
          is_active: datos.activa
        }
      });
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'catalog_seasons',
        entityPk: creada.id,
        action: 'INSERT',
        newData: {
          name: creada.name,
          starts_on: creada.starts_on,
          ends_on: creada.ends_on,
          is_active: creada.is_active
        }
      });
      return creada;
    });

    return res.status(201).json(
      serializeData({
        id: temporada.id.toString(),
        nombre: temporada.name,
        inicio: temporada.starts_on.toISOString().split('T')[0],
        fin: temporada.ends_on.toISOString().split('T')[0],
        estado: temporada.is_active ? 'Publicado' : 'Inactivo',
        promociones: []
      })
    );
  } catch (error: any) {
    console.error('Error al crear temporada de catálogo:', error);
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo guardar la temporada de catálogo.'
    );
    return res.status(clean.status).json({ error: clean.message });
  }
});

catalogosRouter.put('/temporadas/:id', async (req: Request, res: Response) => {
  if (!/^\d+$/.test(req.params.id) || BigInt(req.params.id) <= BigInt(0)) {
    return res.status(400).json({ error: 'El identificador de temporada no es válido.' });
  }

  try {
    const disponible = await isAreaCatalogAvailable('Supervisor');
    if (!disponible) {
      return res.status(403).json({
        error:
          'La disponibilidad de catálogos para Supervisor está deshabilitada por Administración.'
      });
    }

    const datos = validarTemporada(req.body);
    if ('error' in datos) {
      return res.status(400).json({ error: datos.error });
    }

    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
    });
    if (!actorId) {
      return res.status(403).json({
        error: 'No se pudo identificar al Supervisor que actualiza la temporada.'
      });
    }

    const temporadaId = BigInt(req.params.id);
    const actualizada = await prisma.$transaction(async (tx) => {
      const anterior = await tx.catalog_seasons.findUnique({
        where: { id: temporadaId }
      });
      if (!anterior) return null;

      await setMysqlSessionActor(tx, actorId);
      const temporada = await tx.catalog_seasons.update({
        where: { id: temporadaId },
        data: {
          name: datos.nombre,
          starts_on: datos.inicio,
          ends_on: datos.fin,
          is_active: datos.activa
        }
      });
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'catalog_seasons',
        entityPk: temporada.id,
        action: 'UPDATE',
        oldData: {
          name: anterior.name,
          starts_on: anterior.starts_on,
          ends_on: anterior.ends_on,
          is_active: anterior.is_active
        },
        newData: {
          name: temporada.name,
          starts_on: temporada.starts_on,
          ends_on: temporada.ends_on,
          is_active: temporada.is_active
        }
      });
      return temporada;
    });

    if (!actualizada) {
      return res.status(404).json({ error: 'La temporada no existe.' });
    }

    return res.json(
      serializeData({
        id: actualizada.id.toString(),
        nombre: actualizada.name,
        inicio: actualizada.starts_on.toISOString().split('T')[0],
        fin: actualizada.ends_on.toISOString().split('T')[0],
        estado: actualizada.is_active ? 'Publicado' : 'Inactivo'
      })
    );
  } catch (error: any) {
    console.error('Error al actualizar temporada de catálogo:', error);
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo actualizar la temporada de catálogo.'
    );
    return res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/catalogos/sucursales
 * Retorna las sucursales bancarias registradas.
 */
catalogosRouter.get('/sucursales', async (_req: Request, res: Response) => {
  try {
    const sucursales = await prisma.branches.findMany({
      where: { is_active: true }
    });
    res.json(serializeData(sucursales));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/catalogos/turnos
 * Tipos de turnos y prioridades de atención (RF-06 a RF-08).
 * Respeta la disponibilidad configurada para Recepción.
 */
catalogosRouter.get('/turnos', async (_req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Recepción');
    if (!disponible) {
      return res.json([]);
    }
    const turnos = await prisma.turn_types.findMany();
    res.json(serializeData(turnos));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/catalogos/beneficios
 * Apartado institucional basado en promociones vigentes.
 * Respeta la disponibilidad configurada para Clientes.
 */
catalogosRouter.get('/beneficios', async (_req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Clientes');
    if (!disponible) {
      return res.json([]);
    }

    const ahora = new Date();
    const beneficios = await prisma.promotions.findMany({
      where: {
        status: 'ACTIVE',
        starts_at: { lte: ahora },
        ends_at: { gte: ahora }
      },
      orderBy: { starts_at: 'asc' }
    });

    res.json(
      serializeData(
        beneficios.map((beneficio) => ({
          id: beneficio.id.toString(),
          titulo: beneficio.title,
          descripcion: beneficio.message,
          vigenciaDesde: beneficio.starts_at,
          vigenciaHasta: beneficio.ends_at
        }))
      )
    );
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});
