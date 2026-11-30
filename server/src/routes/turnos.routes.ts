import { Router, Request, Response } from 'express';
import type {
  service_turns_service_area_snapshot,
  service_turns_status
} from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';
import {
  isAreaCatalogAvailable,
  resolveActorUserId,
  sanitizeErrorMessage,
  setMysqlSessionActor,
  writeAuditLog
} from '../utils/systemState.js';

export const turnosRouter = Router();

const ESTADOS_VALIDOS: readonly service_turns_status[] = [
  'WAITING',
  'CALLED',
  'IN_SERVICE',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW'
];

const TRANSICIONES_PERMITIDAS: Record<
  service_turns_status,
  readonly service_turns_status[]
> = {
  WAITING: ['CALLED', 'IN_SERVICE', 'CANCELLED', 'NO_SHOW'],
  CALLED: ['IN_SERVICE', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'WAITING'],
  IN_SERVICE: ['COMPLETED', 'CANCELLED', 'NO_SHOW'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: []
};

const ETIQUETAS_ESTADO: Record<service_turns_status, string> = {
  WAITING: 'En espera',
  CALLED: 'Llamado',
  IN_SERVICE: 'En atención',
  COMPLETED: 'Completado',
  CANCELLED: 'Cancelado',
  NO_SHOW: 'No se presentó'
};

function normalizarEstadoTurno(raw: unknown): service_turns_status | null {
  const val = String(raw || '').trim().toUpperCase();
  if ((ESTADOS_VALIDOS as readonly string[]).includes(val)) {
    return val as service_turns_status;
  }
  const alias: Record<string, service_turns_status> = {
    EN_ESPERA: 'WAITING',
    ESPERA: 'WAITING',
    LLAMADO: 'CALLED',
    EN_ATENCION: 'IN_SERVICE',
    ATENDIENDO: 'IN_SERVICE',
    COMPLETADO: 'COMPLETED',
    ATENDIDO: 'COMPLETED',
    CANCELADO: 'CANCELLED',
    NO_ASISTIO: 'NO_SHOW',
    NO_PRESENTADO: 'NO_SHOW'
  };
  return alias[val] || null;
}

function normalizarAreaDestino(
  raw: unknown
): service_turns_service_area_snapshot | null {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'caja' || val === 'cashier') return 'CASHIER';
  if (val === 'ventanilla' || val === 'window') return 'WINDOW';
  if (val === 'escritorio' || val === 'desk') return 'DESK';
  return null;
}

function construirNombreSocio(c: {
  first_name: string;
  middle_name?: string | null;
  paternal_surname: string;
  maternal_surname?: string | null;
}): string {
  return [c.first_name, c.middle_name, c.paternal_surname, c.maternal_surname]
    .filter(Boolean)
    .join(' ')
    .trim();
}

function formatearTurno(t: {
  id: bigint;
  customer_id: bigint | null;
  assigned_to_user_id: bigint | null;
  priority_snapshot: number;
  service_area_snapshot: service_turns_service_area_snapshot;
  status: service_turns_status;
  created_at: Date;
  called_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  notes: string | null;
  turn_types?: { name: string } | null;
  customers?: {
    customer_number: string | null;
    first_name: string;
    middle_name: string | null;
    paternal_surname: string;
    maternal_surname: string | null;
    accounts?: Array<{ account_number: string }>;
  } | null;
  app_users?: {
    username: string;
    email: string | null;
    employees?: {
      first_name: string;
      paternal_surname: string;
      maternal_surname: string | null;
    } | null;
  } | null;
}) {
  const prefijo =
    t.service_area_snapshot === 'CASHIER'
      ? 'C'
      : t.service_area_snapshot === 'WINDOW'
      ? 'V'
      : 'E';
  const codigoTurno = `${prefijo}-${String(t.id).padStart(2, '0')}`;

  const nombrePersona = t.customers
    ? construirNombreSocio(t.customers)
    : t.notes
        ?.replace(/^Turno (?:[A-Z]-\d+:\s*)?(?:para\s+(?:socio\s+)?)?/i, '')
        .replace(/\s*\([^)]*\)\s*$/, '')
        .trim() || 'Visitante';

  const atendidoPor = t.app_users?.employees
    ? [
        t.app_users.employees.first_name,
        t.app_users.employees.paternal_surname
      ]
        .filter(Boolean)
        .join(' ')
    : t.app_users?.username || t.app_users?.email || 'Sin asignar';

  const fechaObj = new Date(t.created_at);
  const fechaStr = fechaObj.toISOString().slice(0, 10);
  const horaStr = fechaObj.toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

  const areaLabel =
    t.service_area_snapshot === 'CASHIER'
      ? 'Caja'
      : t.service_area_snapshot === 'WINDOW'
      ? 'Ventanilla'
      : 'Escritorio';

  return {
    id: t.id.toString(),
    turno: codigoTurno,
    customerId: t.customer_id ? t.customer_id.toString() : null,
    customerNumber: t.customers?.customer_number || null,
    cuenta: t.customers?.accounts?.[0]?.account_number || null,
    persona: nombrePersona,
    tipoPersona: t.customer_id ? 'Cliente' : 'Nuevo cliente',
    tramite: t.turn_types?.name || 'Trámite General',
    fecha: fechaStr,
    hora: horaStr,
    area: areaLabel,
    areaCodigo: t.service_area_snapshot,
    estado: t.status,
    estadoLabel: ETIQUETAS_ESTADO[t.status] || t.status,
    prioridad: t.priority_snapshot,
    assignedToUserId: t.assigned_to_user_id
      ? t.assigned_to_user_id.toString()
      : null,
    atendidoPor,
    calledAt: t.called_at ? t.called_at.toISOString() : null,
    startedAt: t.started_at ? t.started_at.toISOString() : null,
    completedAt: t.completed_at ? t.completed_at.toISOString() : null
  };
}

/**
 * GET /api/turnos/catalogo-tramites
 * Devuelve el catálogo de trámites y tipos de turnos activos con su prioridad y área asignada
 */
turnosRouter.get('/catalogo-tramites', async (_req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Recepción');
    if (!disponible) {
      return res.json([]);
    }

    const tramites = await prisma.turn_types.findMany({
      where: { is_active: true },
      orderBy: { priority: 'desc' }
    });

    const resultado = tramites.map((t) => ({
      id: t.id,
      codigo: t.code,
      nombre: t.name,
      area: t.service_area === 'CASHIER' ? 'caja' : 'escritorio',
      areaLabel:
        t.service_area === 'CASHIER'
          ? 'Caja'
          : t.service_area === 'WINDOW'
          ? 'Ventanilla'
          : 'Escritorio',
      prioridad: t.priority,
      requiereCliente: t.requires_customer
    }));

    res.json(resultado);
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'Error al consultar catálogo de trámites.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/turnos/socios
 * Devuelve el listado de socios registrados para el selector de asignación de turnos
 * en formato: Nombre · CTE-... · Cuenta
 */
turnosRouter.get('/socios', async (_req: Request, res: Response) => {
  try {
    const socios = await prisma.customers.findMany({
      where: {
        status: { not: 'REJECTED' }
      },
      include: {
        accounts: {
          orderBy: { id: 'asc' }
        }
      },
      orderBy: [{ first_name: 'asc' }, { paternal_surname: 'asc' }]
    });

    const resultado = socios.map((c) => {
      const nombre = construirNombreSocio(c);
      const cuenta = c.accounts[0]?.account_number || 'Sin cuenta';
      const codigo = c.customer_number || `CTE-${String(c.id).padStart(4, '0')}`;
      return {
        id: c.id.toString(),
        codigo,
        nombre,
        cuenta,
        estado: c.status,
        etiqueta: `${nombre} · ${codigo} · ${cuenta}`
      };
    });

    res.json(serializeData(resultado));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'Error al consultar socios registrados.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/turnos
 * Devuelve la lista de turnos generados con filtros opcionales por fecha, estado y búsqueda
 */
turnosRouter.get('/', async (req: Request, res: Response) => {
  try {
    const { fecha, busqueda, estado } = req.query;

    const turnos = await prisma.service_turns.findMany({
      include: {
        turn_types: true,
        customers: {
          include: {
            accounts: {
              orderBy: { id: 'asc' },
              take: 1
            }
          }
        },
        app_users: {
          include: {
            employees: true
          }
        }
      },
      orderBy: [{ priority_snapshot: 'desc' }, { created_at: 'asc' }]
    });

    let filtrados = turnos.map(formatearTurno);

    if (fecha) {
      filtrados = filtrados.filter((t) => t.fecha === String(fecha));
    }

    if (estado && String(estado).toUpperCase() !== 'TODOS') {
      const estadoNorm = normalizarEstadoTurno(estado);
      if (estadoNorm) {
        filtrados = filtrados.filter((t) => t.estado === estadoNorm);
      }
    }

    if (busqueda) {
      const termino = String(busqueda).trim().toLowerCase();
      if (termino) {
        filtrados = filtrados.filter(
          (t) =>
            t.turno.toLowerCase().includes(termino) ||
            t.persona.toLowerCase().includes(termino) ||
            t.tramite.toLowerCase().includes(termino) ||
            (t.customerNumber || '').toLowerCase().includes(termino) ||
            t.atendidoPor.toLowerCase().includes(termino)
        );
      }
    }

    res.json(serializeData(filtrados));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'Error al consultar historial de turnos.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/turnos/resumen
 * Métricas consolidadas y cálculo real del tiempo promedio de atención en recepción
 */
turnosRouter.get('/resumen', async (_req: Request, res: Response) => {
  try {
    const todos = await prisma.service_turns.findMany({
      select: {
        status: true,
        created_at: true,
        called_at: true,
        started_at: true,
        completed_at: true
      }
    });
    const hoy = new Date().toISOString().slice(0, 10);

    const turnosHoy = todos.filter(
      (t) => t.created_at.toISOString().slice(0, 10) === hoy
    );
    const enEspera = turnosHoy.filter((t) => t.status === 'WAITING').length;
    const llamados = turnosHoy.filter(
      (t) => t.status === 'CALLED' || t.status === 'IN_SERVICE'
    ).length;
    const enAtencion = turnosHoy.filter(
      (t) => t.status === 'IN_SERVICE'
    ).length;
    const atendidos = turnosHoy.filter((t) => t.status === 'COMPLETED').length;
    const cancelados = turnosHoy.filter((t) => t.status === 'CANCELLED').length;
    const noPresentados = turnosHoy.filter(
      (t) => t.status === 'NO_SHOW'
    ).length;

    // Calcular tiempo promedio real en minutos (priorizando completados de hoy,
    // luego llamados/en atención de hoy, y finalmente histórico completado real)
    const calcularDuracionMs = (t: {
      created_at: Date;
      called_at: Date | null;
      started_at: Date | null;
      completed_at: Date | null;
    }): number | null => {
      const refFin = t.completed_at ?? t.started_at ?? t.called_at;
      if (!refFin) return null;
      const diff = refFin.getTime() - t.created_at.getTime();
      return diff >= 0 ? diff : 0;
    };

    const completadosHoy = turnosHoy
      .filter((t) => t.status === 'COMPLETED' && t.completed_at)
      .map(calcularDuracionMs)
      .filter((ms): ms is number => ms !== null);

    const activosConMarcaHoy = turnosHoy
      .filter((t) => t.started_at || t.called_at)
      .map(calcularDuracionMs)
      .filter((ms): ms is number => ms !== null);

    const historicoCompletados = todos
      .filter((t) => t.status === 'COMPLETED' && t.completed_at)
      .map(calcularDuracionMs)
      .filter((ms): ms is number => ms !== null);

    const muestraDuraciones =
      completadosHoy.length > 0
        ? completadosHoy
        : activosConMarcaHoy.length > 0
        ? activosConMarcaHoy
        : historicoCompletados;

    let tiempoPromedioMinutos = 0;
    let tiempoPromedio = '0 min';

    if (muestraDuraciones.length > 0) {
      const sumaMs = muestraDuraciones.reduce((acc, val) => acc + val, 0);
      const promedioMin = sumaMs / muestraDuraciones.length / 60000;
      tiempoPromedioMinutos = Number(promedioMin.toFixed(2));
      tiempoPromedio =
        promedioMin < 1
          ? '< 1 min'
          : `${Math.round(promedioMin)} min`;
    }

    res.json({
      turnosHoy: turnosHoy.length,
      enEspera,
      llamados,
      enAtencion,
      atendidos,
      cancelados,
      noPresentados,
      tiempoPromedioMinutos,
      tiempoPromedio
    });
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'Error al obtener resumen de turnos.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * POST /api/turnos
 * Genera un nuevo turno enlazando opcionalmente customerId directo y registrando en audit_logs
 */
turnosRouter.post('/', async (req: Request, res: Response) => {
  try {
    const {
      customerId: rawCustomerId,
      nombrePersona: rawNombrePersona,
      tipoPersona,
      tramiteId,
      areaAtencion
    } = req.body || {};

    const areaEnum = normalizarAreaDestino(areaAtencion);
    if (!tramiteId || !areaEnum) {
      return res.status(400).json({
        error: 'Selecciona un trámite y un área de atención válidos.'
      });
    }

    const turnTypeIdNum = Number(tramiteId);
    if (!Number.isInteger(turnTypeIdNum) || turnTypeIdNum <= 0) {
      return res.status(400).json({ error: 'Identificador de trámite inválido.' });
    }

    const turnType = await prisma.turn_types.findUnique({
      where: { id: turnTypeIdNum }
    });

    if (!turnType || !turnType.is_active) {
      return res.status(404).json({ error: 'Tipo de trámite no encontrado o inactivo.' });
    }

    let resolvedCustomerId: bigint | null = null;
    let resolvedNombre = String(rawNombrePersona || '').trim();
    let socioCodigo: string | null = null;

    const customerIdStr =
      rawCustomerId !== undefined && rawCustomerId !== null
        ? String(rawCustomerId).trim()
        : '';

    if (customerIdStr !== '') {
      if (!/^\d+$/.test(customerIdStr) || BigInt(customerIdStr) <= BigInt(0)) {
        return res.status(400).json({ error: 'El identificador del socio no es válido.' });
      }
      const socio = await prisma.customers.findUnique({
        where: { id: BigInt(customerIdStr) }
      });
      if (!socio) {
        return res.status(404).json({ error: 'El socio seleccionado no existe en el padrón.' });
      }
      resolvedCustomerId = socio.id;
      socioCodigo = socio.customer_number;
      resolvedNombre = construirNombreSocio(socio);
    } else if (tipoPersona === 'cliente' && resolvedNombre) {
      const posibleCliente = await prisma.customers.findFirst({
        where: {
          OR: [
            { customer_number: resolvedNombre },
            { email: resolvedNombre },
            { rfc: resolvedNombre },
            { first_name: { contains: resolvedNombre } },
            { paternal_surname: { contains: resolvedNombre } }
          ]
        }
      });
      if (posibleCliente) {
        resolvedCustomerId = posibleCliente.id;
        socioCodigo = posibleCliente.customer_number;
        resolvedNombre = construirNombreSocio(posibleCliente);
      }
    }

    if (!resolvedNombre || resolvedNombre.length < 2) {
      return res.status(400).json({
        error:
          tipoPersona === 'cliente'
            ? 'Selecciona un socio registrado para generar el turno.'
            : 'Ingresa el nombre completo del visitante para generar el turno.'
      });
    }

    const branch = await prisma.branches.findFirst({ orderBy: { id: 'asc' } });
    const branchId = branch?.id || 1;

    const actorUserId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['ROUTING', 'EXECUTIVE', 'SUPERVISOR', 'ADMIN']
    });

    const nuevoTurno = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorUserId);

      const created = await tx.service_turns.create({
        data: {
          branch_id: branchId,
          customer_id: resolvedCustomerId,
          turn_type_id: turnType.id,
          priority_snapshot: turnType.priority,
          service_area_snapshot: areaEnum,
          status: 'WAITING',
          notes: resolvedCustomerId
            ? `Turno para socio ${resolvedNombre} (${socioCodigo || 'Socio'})`
            : `Turno para ${resolvedNombre} (Nuevo)`
        },
        include: {
          turn_types: true,
          customers: {
            include: {
              accounts: {
                orderBy: { id: 'asc' },
                take: 1
              }
            }
          },
          app_users: {
            include: {
              employees: true
            }
          }
        }
      });

      const prefijo =
        areaEnum === 'CASHIER' ? 'C' : areaEnum === 'WINDOW' ? 'V' : 'E';
      const codigoTurno = `${prefijo}-${String(created.id).padStart(2, '0')}`;

      await writeAuditLog({
        db: tx,
        actorUserId,
        entityName: 'service_turns',
        entityPk: created.id,
        action: 'INSERT',
        newData: {
          turno: codigoTurno,
          customer_id: resolvedCustomerId ? resolvedCustomerId.toString() : null,
          customer_number: socioCodigo,
          persona: resolvedNombre,
          tipo_persona: resolvedCustomerId ? 'CLIENTE' : 'NUEVO',
          turn_type_id: turnType.id,
          tramite: turnType.name,
          service_area: areaEnum,
          priority: turnType.priority,
          status: 'WAITING'
        },
        skipIfRecentTrigger: true
      });

      return created;
    });

    const detalle = formatearTurno(nuevoTurno);

    res.status(201).json(
      serializeData({
        ok: true,
        ...detalle,
        mensaje: `Turno ${detalle.turno} asignado exitosamente.`
      })
    );
  } catch (error: any) {
    const clean = sanitizeErrorMessage(error, 'Error al registrar turno.');
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * PATCH /api/turnos/:id/estado
 * Actualiza el estado real de un turno en sala (WAITING -> CALLED -> IN_SERVICE -> COMPLETED / CANCELLED / NO_SHOW)
 * asignando assigned_to_user_id, marcas de tiempo y auditoría inmutable.
 */
turnosRouter.patch('/:id/estado', async (req: Request, res: Response) => {
  try {
    const idParam = String(req.params.id || '').trim();
    if (!/^\d+$/.test(idParam) || BigInt(idParam) <= BigInt(0)) {
      return res.status(400).json({ error: 'Identificador de turno inválido.' });
    }

    const nuevoEstado = normalizarEstadoTurno(
      req.body?.estado ?? req.body?.status
    );
    if (!nuevoEstado) {
      return res.status(400).json({
        error:
          'Estado de turno inválido. Valores permitidos: WAITING, CALLED, IN_SERVICE, COMPLETED, CANCELLED, NO_SHOW.'
      });
    }

    const turnoId = BigInt(idParam);
    const existente = await prisma.service_turns.findUnique({
      where: { id: turnoId }
    });

    if (!existente) {
      return res.status(404).json({ error: 'El turno indicado no existe.' });
    }

    if (existente.status === nuevoEstado) {
      const actual = await prisma.service_turns.findUniqueOrThrow({
        where: { id: turnoId },
        include: {
          turn_types: true,
          customers: {
            include: {
              accounts: { orderBy: { id: 'asc' }, take: 1 }
            }
          },
          app_users: { include: { employees: true } }
        }
      });
      return res.json(
        serializeData({
          ok: true,
          ...formatearTurno(actual),
          mensaje: `El turno ya se encuentra en estado ${ETIQUETAS_ESTADO[nuevoEstado]}.`
        })
      );
    }

    const permitidos = TRANSICIONES_PERMITIDAS[existente.status] || [];
    if (!permitidos.includes(nuevoEstado)) {
      return res.status(400).json({
        error: `Transición no permitida de ${existente.status} a ${nuevoEstado}.`
      });
    }

    const actorUserId = await resolveActorUserId(req, {
      explicitUserId: req.body?.assignedToUserId ?? req.body?.atendidoPorId,
      fallbackRoleCodes: ['ROUTING', 'EXECUTIVE', 'CASHIER', 'SUPERVISOR', 'ADMIN']
    });

    const ahora = new Date();
    const assignedToUserId =
      nuevoEstado === 'WAITING'
        ? null
        : actorUserId ?? existente.assigned_to_user_id ?? null;

    const calledAt =
      nuevoEstado === 'WAITING'
        ? null
        : nuevoEstado === 'CALLED' ||
          nuevoEstado === 'IN_SERVICE' ||
          nuevoEstado === 'COMPLETED'
        ? existente.called_at ?? ahora
        : existente.called_at;

    const startedAt =
      nuevoEstado === 'WAITING' || nuevoEstado === 'CALLED'
        ? nuevoEstado === 'WAITING'
          ? null
          : existente.started_at
        : nuevoEstado === 'IN_SERVICE' || nuevoEstado === 'COMPLETED'
        ? existente.started_at ?? ahora
        : existente.started_at;

    const completedAt =
      nuevoEstado === 'COMPLETED' ||
      nuevoEstado === 'CANCELLED' ||
      nuevoEstado === 'NO_SHOW'
        ? existente.completed_at ?? ahora
        : null;

    const actualizado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorUserId);

      const updated = await tx.service_turns.update({
        where: { id: turnoId },
        data: {
          status: nuevoEstado,
          assigned_to_user_id: assignedToUserId,
          called_at: calledAt,
          started_at: startedAt,
          completed_at: completedAt
        },
        include: {
          turn_types: true,
          customers: {
            include: {
              accounts: { orderBy: { id: 'asc' }, take: 1 }
            }
          },
          app_users: { include: { employees: true } }
        }
      });

      await writeAuditLog({
        db: tx,
        actorUserId,
        entityName: 'service_turns',
        entityPk: turnoId,
        action: 'UPDATE',
        oldData: {
          status: existente.status,
          assigned_to_user_id: existente.assigned_to_user_id
            ? existente.assigned_to_user_id.toString()
            : null,
          called_at: existente.called_at
            ? existente.called_at.toISOString()
            : null,
          started_at: existente.started_at
            ? existente.started_at.toISOString()
            : null,
          completed_at: existente.completed_at
            ? existente.completed_at.toISOString()
            : null
        },
        newData: {
          status: updated.status,
          assigned_to_user_id: updated.assigned_to_user_id
            ? updated.assigned_to_user_id.toString()
            : null,
          called_at: updated.called_at
            ? updated.called_at.toISOString()
            : null,
          started_at: updated.started_at
            ? updated.started_at.toISOString()
            : null,
          completed_at: updated.completed_at
            ? updated.completed_at.toISOString()
            : null
        },
        skipIfRecentTrigger: true
      });

      return updated;
    });

    const detalle = formatearTurno(actualizado);

    res.json(
      serializeData({
        ok: true,
        ...detalle,
        mensaje: `Turno ${detalle.turno} actualizado a "${detalle.estadoLabel}".`
      })
    );
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'Error al actualizar el estado del turno.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});
