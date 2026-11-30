import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';
import { normalizeWorkerRoleMeta } from '../utils/systemState.js';

export const reportesRouter = Router();

function buildFullName(
  first?: string | null,
  paternal?: string | null,
  maternal?: string | null
) {
  return [first, paternal, maternal].filter(Boolean).join(' ');
}

function parseAuditJson(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, any>;
  }
  return {};
}

const AUDIT_ENTITY_LABELS: Record<string, { modulo: string; etiqueta: string }> = {
  customers: { modulo: 'Clientes', etiqueta: 'Cambio en expediente de socio' },
  accounts: { modulo: 'Clientes', etiqueta: 'Actualización de cuenta bancaria' },
  financial_products: { modulo: 'Catálogos', etiqueta: 'Configuración de producto financiero' },
  promotions: { modulo: 'Promociones', etiqueta: 'Gestión de promoción institucional' },
  catalog_seasons: { modulo: 'Catálogos', etiqueta: 'Temporada de catálogo' },
  loyalty_catalog_items: { modulo: 'Lealtad', etiqueta: 'Artículo de catálogo de puntos' },
  catalog_availability: { modulo: 'Catálogos', etiqueta: 'Disponibilidad de catálogo por área' },
  system_configuration: { modulo: 'Sistema', etiqueta: 'Configuración institucional' },
  employees: { modulo: 'Personal', etiqueta: 'Administración de trabajador' },
  loan_approvals: { modulo: 'Préstamos', etiqueta: 'Resolución de supervisión de préstamo' },
  collection_cases: { modulo: 'Préstamos', etiqueta: 'Gestión de cobranza' }
};

/**
 * GET /api/reportes/operaciones
 * Bitácora consolidada de operaciones reales y cambios auditados (audit_logs) cruzando
 * el actor responsable (app_users -> employees / roles).
 */
reportesRouter.get('/operaciones', async (req: Request, res: Response) => {
  try {
    const { fechaInicio, fechaFin, puesto, empleado } = req.query;

    const [
      turnos,
      solicitudes,
      transacciones,
      clientesAltas,
      usuariosSistema,
      auditLogs
    ] = await Promise.all([
      prisma.service_turns.findMany({
        include: {
          turn_types: true,
          customers: true,
          app_users: {
            include: {
              employees: true,
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
          }
        }
      }),
      prisma.loan_applications.findMany({
        include: {
          customers: true,
          financial_products: true,
          app_users: {
            include: {
              employees: true,
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
          },
          loan_approvals: {
            include: {
              app_users: {
                include: {
                  employees: true,
                  app_user_roles_app_user_roles_user_idToapp_users: {
                    include: { roles: true }
                  }
                }
              }
            }
          }
        }
      }),
      prisma.financial_transactions.findMany({
        include: {
          customers: true,
          app_users: {
            include: {
              employees: true,
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
          }
        }
      }),
      prisma.customers.findMany({
        include: {
          accounts: {
            orderBy: { id: 'asc' },
            take: 1
          },
          customer_income_records: {
            orderBy: { created_at: 'desc' },
            take: 1
          }
        }
      }),
      prisma.app_users.findMany({
        include: {
          employees: true,
          customers: true,
          app_user_roles_app_user_roles_user_idToapp_users: {
            include: { roles: true }
          }
        }
      }),
      prisma.audit_logs.findMany({
        orderBy: { occurred_at: 'desc' },
        take: 250
      })
    ]);

    const mapaUsuarios = new Map<
      string,
      {
        nombre: string;
        rolCodigo: string;
        puestoOperativo: 'Escritorio' | 'Caja';
        puestoDetalle: string;
      }
    >();

    for (const u of usuariosSistema) {
      const rolCode =
        u.app_user_roles_app_user_roles_user_idToapp_users?.[0]?.roles?.code ||
        null;

      if (u.employees) {
        const meta = normalizeWorkerRoleMeta(rolCode, u.employees.job_title);
        mapaUsuarios.set(u.id.toString(), {
          nombre: buildFullName(
            u.employees.first_name,
            u.employees.paternal_surname,
            u.employees.maternal_surname
          ),
          rolCodigo: meta.canonicalRoleCode,
          puestoOperativo: meta.categoriaPuesto === 'Cajero' ? 'Caja' : 'Escritorio',
          puestoDetalle: meta.puestoLabel
        });
      } else if (u.customers) {
        mapaUsuarios.set(u.id.toString(), {
          nombre: buildFullName(
            u.customers.first_name,
            u.customers.paternal_surname,
            u.customers.maternal_surname
          ),
          rolCodigo: 'CUSTOMER',
          puestoOperativo: 'Escritorio',
          puestoDetalle: 'Socio'
        });
      } else {
        mapaUsuarios.set(u.id.toString(), {
          nombre: u.username,
          rolCodigo: rolCode || 'SYSTEM',
          puestoOperativo: 'Escritorio',
          puestoDetalle: rolCode || 'Sistema'
        });
      }
    }

    // Mapa auxiliar de nombres de clientes por ID para enriquecer audit_logs
    const mapaClientes = new Map<string, string>();
    for (const c of clientesAltas) {
      mapaClientes.set(
        c.id.toString(),
        buildFullName(c.first_name, c.paternal_surname, c.maternal_surname)
      );
    }

    // Fallback de actores por rol cuando un registro semilla no tenía FK de usuario
    const fallbackEjecutivo = Array.from(mapaUsuarios.entries()).find(
      ([, v]) => v.rolCodigo === 'EXECUTIVE'
    );
    const fallbackCajero = Array.from(mapaUsuarios.entries()).find(
      ([, v]) => v.rolCodigo === 'CASHIER'
    );
    const fallbackRecepcion = Array.from(mapaUsuarios.entries()).find(
      ([, v]) => v.rolCodigo === 'ROUTING'
    );

    const resolverActor = (
      userId: bigint | null | undefined,
      areaHint: 'Caja' | 'Escritorio' | 'Recepción' = 'Escritorio'
    ) => {
      if (userId) {
        const hit = mapaUsuarios.get(userId.toString());
        if (hit) {
          return {
            actorUserId: userId.toString(),
            ...hit
          };
        }
      }
      if (areaHint === 'Caja' && fallbackCajero) {
        return { actorUserId: fallbackCajero[0], ...fallbackCajero[1] };
      }
      if (areaHint === 'Recepción' && fallbackRecepcion) {
        return { actorUserId: fallbackRecepcion[0], ...fallbackRecepcion[1] };
      }
      if (fallbackEjecutivo) {
        return { actorUserId: fallbackEjecutivo[0], ...fallbackEjecutivo[1] };
      }
      return {
        actorUserId: null,
        nombre: 'Sistema BANUAT',
        rolCodigo: 'SYSTEM',
        puestoOperativo: (areaHint === 'Caja' ? 'Caja' : 'Escritorio') as
          | 'Escritorio'
          | 'Caja',
        puestoDetalle: areaHint
      };
    };

    const nombreCliente = (
      cliente: { first_name: string; paternal_surname: string } | null
    ) =>
      cliente
        ? `${cliente.first_name} ${cliente.paternal_surname}`
        : 'Persona externa';

    // Índice de creador en audit_logs para altas de clientes
    const auditAltaCliente = new Map<string, bigint>();
    for (const log of auditLogs) {
      if (
        log.entity_name === 'customers' &&
        log.action === 'INSERT' &&
        log.actor_user_id
      ) {
        auditAltaCliente.set(log.entity_pk, log.actor_user_id);
      }
    }

    const itemsTurnos = turnos.map((turno) => {
      const esCaja = turno.service_area_snapshot === 'CASHIER';
      const actor = resolverActor(
        turno.assigned_to_user_id,
        esCaja ? 'Caja' : 'Recepción'
      );
      const fechaIso = turno.created_at.toISOString();
      return {
        id: `TURNO-${turno.id.toString()}`,
        referencia: `${esCaja ? 'C' : 'E'}-${String(turno.id).padStart(3, '0')}`,
        empleado: actor.nombre,
        actorUserId: actor.actorUserId,
        rolActor: actor.puestoDetalle,
        puesto: (esCaja ? 'Caja' : actor.puestoOperativo) as
          | 'Escritorio'
          | 'Caja',
        modulo: 'Clientes',
        actividad: turno.turn_types?.name || 'Atención en sucursal',
        accionAuditoria: 'TURN_SERVICE',
        cliente: nombreCliente(turno.customers),
        tipoPersona: turno.customers
          ? ('Cliente' as const)
          : ('Externo' as const),
        fecha: fechaIso.split('T')[0],
        hora: turno.created_at.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }),
        resultado:
          turno.status === 'COMPLETED'
            ? ('Completado' as const)
            : turno.status === 'CANCELLED'
            ? ('Rechazado' as const)
            : ('Pendiente' as const),
        importe: 0,
        fechaOrden: turno.created_at.getTime()
      };
    });

    const itemsClientes = clientesAltas.map((cli) => {
      const creadorId =
        auditAltaCliente.get(cli.id.toString()) ||
        cli.accounts[0]?.created_by_user_id ||
        cli.customer_income_records[0]?.created_by ||
        null;
      const actor = resolverActor(creadorId, 'Escritorio');
      const fechaIso = cli.created_at.toISOString();
      return {
        id: `CLIENTE-${cli.id.toString()}`,
        referencia:
          cli.customer_number || `CTE-${String(cli.id).padStart(4, '0')}`,
        empleado: actor.nombre,
        actorUserId: actor.actorUserId,
        rolActor: actor.puestoDetalle,
        puesto: 'Escritorio' as const,
        modulo: 'Clientes',
        actividad: 'Registro de cliente',
        accionAuditoria: 'INSERT',
        cliente: buildFullName(
          cli.first_name,
          cli.paternal_surname,
          cli.maternal_surname
        ),
        tipoPersona: 'Cliente' as const,
        fecha: fechaIso.split('T')[0],
        hora: cli.created_at.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }),
        resultado:
          cli.status === 'REJECTED'
            ? ('Rechazado' as const)
            : cli.status === 'PENDING'
            ? ('Pendiente' as const)
            : ('Completado' as const),
        importe: 0,
        fechaOrden: cli.created_at.getTime()
      };
    });

    const itemsSolicitudes = solicitudes.map((solicitud) => {
      const aprobacion = solicitud.loan_approvals || null;
      const actorPrincipalId =
        solicitud.assigned_executive_user_id ||
        aprobacion?.supervisor_user_id ||
        null;
      const actor = resolverActor(actorPrincipalId, 'Escritorio');
      const supervisorActor = aprobacion?.supervisor_user_id
        ? resolverActor(aprobacion.supervisor_user_id, 'Escritorio')
        : null;

      return {
        id: `PRESTAMO-${solicitud.id.toString()}`,
        referencia: `SOL-${String(solicitud.id).padStart(4, '0')}`,
        empleado: actor.nombre,
        actorUserId: actor.actorUserId,
        rolActor: actor.puestoDetalle,
        autorizadoPor: supervisorActor ? supervisorActor.nombre : null,
        puesto: 'Escritorio' as const,
        modulo: 'Préstamos',
        actividad:
          solicitud.status === 'APPROVED'
            ? 'Asignación de producto'
            : 'Solicitud de préstamo',
        accionAuditoria: solicitud.status,
        cliente: nombreCliente(solicitud.customers),
        tipoPersona: 'Cliente' as const,
        fecha: solicitud.created_at.toISOString().split('T')[0],
        hora: solicitud.created_at.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }),
        resultado:
          solicitud.status === 'REJECTED' || solicitud.status === 'CANCELLED'
            ? ('Rechazado' as const)
            : solicitud.status === 'APPROVED' || solicitud.status === 'DISBURSED'
            ? ('Completado' as const)
            : ('Pendiente' as const),
        importe: Number(solicitud.requested_amount),
        fechaOrden: solicitud.created_at.getTime()
      };
    });

    const itemsTransacciones = transacciones.map((transaccion) => {
      const esCaja =
        transaccion.channel === 'COUNTER' ||
        transaccion.app_users?.employees?.job_title
          ?.toUpperCase()
          .includes('CAJ');
      const actor = resolverActor(
        transaccion.processed_by_user_id,
        esCaja ? 'Caja' : 'Escritorio'
      );

      return {
        id: `TX-${transaccion.id.toString()}`,
        referencia: transaccion.receipt_number,
        empleado: actor.nombre,
        actorUserId: actor.actorUserId,
        rolActor: actor.puestoDetalle,
        puesto: (esCaja ? 'Caja' : actor.puestoOperativo) as
          | 'Escritorio'
          | 'Caja',
        modulo: 'Pagos',
        actividad:
          transaccion.transaction_type === 'LOAN_PAYMENT'
            ? 'Pago o abono de préstamo'
            : transaccion.transaction_type === 'ACCOUNT_DEPOSIT'
            ? 'Depósito en cuenta'
            : transaccion.transaction_type === 'ACCOUNT_WITHDRAWAL'
            ? 'Retiro en cuenta'
            : 'Operación financiera',
        accionAuditoria: 'POSTED',
        cliente: nombreCliente(transaccion.customers),
        tipoPersona: 'Cliente' as const,
        fecha: transaccion.created_at.toISOString().split('T')[0],
        hora: transaccion.created_at.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }),
        resultado:
          transaccion.status === 'POSTED'
            ? ('Completado' as const)
            : transaccion.status === 'CANCELLED'
            ? ('Rechazado' as const)
            : ('Pendiente' as const),
        importe: Number(transaccion.amount),
        fechaOrden: transaccion.created_at.getTime()
      };
    });

    // Cruzar registros de audit_logs con actor real (modificaciones, autorizaciones, promociones, catálogos)
    const itemsAuditoria = auditLogs
      .filter((log) => {
        // Incluir mutaciones administrativas/supervisión y cambios explícitos con actor
        if (!log.actor_user_id) return false;
        if (log.entity_name === 'customers' && log.action === 'INSERT') {
          return false; // Ya incluido en itemsClientes
        }
        if (log.entity_name === 'financial_transactions') {
          return false; // Ya incluido en itemsTransacciones
        }
        return Boolean(AUDIT_ENTITY_LABELS[log.entity_name]);
      })
      .map((log) => {
        const metaEntidad = AUDIT_ENTITY_LABELS[log.entity_name] || {
          modulo: 'Sistema',
          etiqueta: `Cambio en ${log.entity_name}`
        };
        const actor = resolverActor(log.actor_user_id, 'Escritorio');
        const newData = parseAuditJson(log.new_data);

        const referenciaNombre =
          newData.title ||
          newData.name ||
          newData.campo ||
          newData.employeeName ||
          (log.entity_name === 'customers'
            ? mapaClientes.get(log.entity_pk)
            : null) ||
          `ID #${log.entity_pk}`;

        const actividadTexto =
          log.action === 'AUTHORIZE'
            ? `Autorización (${metaEntidad.modulo}): ${referenciaNombre}`
            : log.action === 'REJECT'
            ? `Rechazo (${metaEntidad.modulo}): ${referenciaNombre}`
            : `${metaEntidad.etiqueta}: ${referenciaNombre}`;

        const clienteAsociado =
          log.entity_name === 'customers'
            ? mapaClientes.get(log.entity_pk) || String(referenciaNombre)
            : String(referenciaNombre);

        return {
          id: `AUDIT-${log.id.toString()}`,
          referencia: `AUD-${log.id.toString()}`,
          empleado: actor.nombre,
          actorUserId: actor.actorUserId,
          rolActor: actor.puestoDetalle,
          puesto: actor.puestoOperativo,
          modulo: metaEntidad.modulo,
          actividad: actividadTexto,
          accionAuditoria: log.action,
          cliente: clienteAsociado,
          tipoPersona: 'Cliente' as const,
          fecha: log.occurred_at.toISOString().split('T')[0],
          hora: log.occurred_at.toLocaleTimeString('es-MX', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          }),
          resultado:
            log.action === 'REJECT'
              ? ('Rechazado' as const)
              : ('Completado' as const),
          importe: 0,
          fechaOrden: log.occurred_at.getTime()
        };
      });

    let consolidado = [
      ...itemsTurnos,
      ...itemsClientes,
      ...itemsSolicitudes,
      ...itemsTransacciones,
      ...itemsAuditoria
    ].sort((a, b) => b.fechaOrden - a.fechaOrden);

    if (fechaInicio) {
      const fIni = String(fechaInicio).slice(0, 10);
      consolidado = consolidado.filter((op) => op.fecha >= fIni);
    }
    if (fechaFin) {
      const fFin = String(fechaFin).slice(0, 10);
      consolidado = consolidado.filter((op) => op.fecha <= fFin);
    }
    if (puesto && String(puesto).toLowerCase() !== 'todos') {
      const pNorm = String(puesto).toLowerCase();
      consolidado = consolidado.filter(
        (op) => op.puesto.toLowerCase() === pNorm
      );
    }
    if (empleado && String(empleado).toLowerCase() !== 'todos') {
      const empNorm = String(empleado).toLowerCase();
      consolidado = consolidado.filter((op) =>
        op.empleado.toLowerCase().includes(empNorm)
      );
    }

    const resultado = consolidado.map(
      ({ fechaOrden: _fechaOrden, ...operacion }) => operacion
    );

    res.json(serializeData(resultado));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/reportes/resumen
 * Resumen consolidado de productividad cruzando actores y audit_logs (Sección 5.2 de AGENTS.md).
 */
reportesRouter.get('/resumen', async (_req: Request, res: Response) => {
  try {
    const [
      turnos,
      transaccionesCaja,
      clientesTotal,
      solicitudesAprobadas,
      actualizacionesAudit
    ] = await Promise.all([
      prisma.service_turns.findMany({
        include: { app_users: { include: { employees: true } } }
      }),
      prisma.financial_transactions.findMany({
        where: { status: 'POSTED' },
        select: {
          amount: true,
          customer_id: true,
          transaction_type: true,
          channel: true
        }
      }),
      prisma.customers.count(),
      prisma.loan_applications.count({
        where: { status: { in: ['APPROVED', 'DISBURSED'] } }
      }),
      prisma.audit_logs.count({
        where: {
          entity_name: 'customers',
          action: 'UPDATE'
        }
      })
    ]);

    const escritorioTurnos = turnos.filter(
      (turno) => turno.service_area_snapshot !== 'CASHIER'
    );
    const cajaTurnos = turnos.filter(
      (turno) => turno.service_area_snapshot === 'CASHIER'
    );

    const pagos = transaccionesCaja.filter(
      (tx) => tx.transaction_type === 'LOAN_PAYMENT'
    );
    const importeEfectivoTotal = transaccionesCaja
      .filter(
        (tx) =>
          tx.transaction_type === 'LOAN_PAYMENT' ||
          tx.transaction_type === 'ACCOUNT_DEPOSIT'
      )
      .reduce((total, tx) => total + Number(tx.amount), 0);

    res.json({
      general: {
        clientesNuevos: clientesTotal,
        clientesAtendidos: turnos.filter((t) => Boolean(t.customer_id)).length,
        personasExternas: turnos.filter((t) => !t.customer_id).length,
        productosAsignados: solicitudesAprobadas,
        pagosRecibidos: pagos.length,
        montoTotalRecibido: importeEfectivoTotal,
        operacionesTotales:
          turnos.length + transaccionesCaja.length + actualizacionesAudit
      },
      escritorio: {
        clientesNuevos: clientesTotal,
        clientesAtendidos: escritorioTurnos.filter((t) =>
          Boolean(t.customer_id)
        ).length,
        productosAsignados: solicitudesAprobadas,
        tramitesRealizados: escritorioTurnos.length + solicitudesAprobadas,
        actualizacionesDatos: actualizacionesAudit,
        personasExternas: escritorioTurnos.filter((t) => !t.customer_id).length
      },
      caja: {
        pagosRecibidos: pagos.length,
        clientesPagadores: new Set(
          pagos.map((pago) => pago.customer_id.toString())
        ).size,
        montoTotalEfectivo: importeEfectivoTotal,
        operacionesCaja: cajaTurnos.length + transaccionesCaja.length,
        clientesAtendidos: cajaTurnos.filter((t) => Boolean(t.customer_id))
          .length,
        personasExternas: cajaTurnos.filter((t) => !t.customer_id).length
      }
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});
