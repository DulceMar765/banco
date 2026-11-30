
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';

import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';
import { PROJECT_PARAMETERS } from '../config/parameters.js';
import {
  getAreaAvailability,
  getSystemConfig,
  normalizeWorkerRoleMeta,
  resolveActorUserId,
  sanitizeErrorMessage,
  saveSystemConfig,
  setMysqlSessionActor,
  writeAuditLog
} from '../utils/systemState.js';
import {
  parseProductRequirements,
  persistProductRequirements,
  serializeProductRequirements
} from '../utils/productRequirements.js';

export const adminRouter = Router();

/* =========================================================
   CONSTANTES Y UTILIDADES
========================================================= */

const nombresEntidades: Record<string, string> = {
  customers: 'cliente',
  accounts: 'cuenta',
  loan_applications: 'solicitud de préstamo',
  loans: 'préstamo',
  financial_transactions: 'operación financiera',
  financial_products: 'producto financiero',
  loyalty_catalog_items: 'catálogo de recompensas',
  catalog_seasons: 'temporada de catálogo',
  employees: 'trabajador',
  collection_cases: 'caso de cobranza',
  promotions: 'promoción',
  customer_notifications: 'notificación',
  catalog_availability: 'disponibilidad de catálogos por área',
  system_configuration: 'configuración institucional'
};

const nombresAcciones: Record<string, string> = {
  INSERT: 'Se creó',
  UPDATE: 'Se actualizó',
  DELETE: 'Se eliminó',
  AUTHORIZE: 'Se autorizó',
  REJECT: 'Se rechazó'
};

const puestos: Record<
  string,
  { jobTitle: string; roleCode: string; fallbackCodes: string[]; roleName: string }
> = {
  supervisor: {
    jobTitle: 'SUPERVISOR',
    roleCode: 'SUPERVISOR',
    fallbackCodes: ['SUPERVISOR'],
    roleName: 'Supervisor'
  },
  escritorio: {
    jobTitle: 'EJECUTIVO',
    roleCode: 'EXECUTIVE',
    fallbackCodes: ['EXECUTIVE', 'EJECUTIVO'],
    roleName: 'Escritorio'
  },
  ejecutivo: {
    jobTitle: 'EJECUTIVO',
    roleCode: 'EXECUTIVE',
    fallbackCodes: ['EXECUTIVE', 'EJECUTIVO'],
    roleName: 'Escritorio'
  },
  cajero: {
    jobTitle: 'CAJERO',
    roleCode: 'CASHIER',
    fallbackCodes: ['CASHIER', 'CAJERO'],
    roleName: 'Cajero'
  },
  cashier: {
    jobTitle: 'CAJERO',
    roleCode: 'CASHIER',
    fallbackCodes: ['CASHIER', 'CAJERO'],
    roleName: 'Cajero'
  },
  recepcion: {
    jobTitle: 'RECEPCION',
    roleCode: 'ROUTING',
    fallbackCodes: ['ROUTING', 'RECEPCION', 'CANALIZACION'],
    roleName: 'Recepción'
  },
  recepción: {
    jobTitle: 'RECEPCION',
    roleCode: 'ROUTING',
    fallbackCodes: ['ROUTING', 'RECEPCION', 'CANALIZACION'],
    roleName: 'Recepción'
  },
  canalizacion: {
    jobTitle: 'CANALIZACION',
    roleCode: 'ROUTING',
    fallbackCodes: ['ROUTING', 'RECEPCION', 'CANALIZACION'],
    roleName: 'Recepción'
  },
  routing: {
    jobTitle: 'CANALIZACION',
    roleCode: 'ROUTING',
    fallbackCodes: ['ROUTING', 'RECEPCION', 'CANALIZACION'],
    roleName: 'Recepción'
  },
  cobranza: {
    jobTitle: 'COBRANZA',
    roleCode: 'COLLECTIONS',
    fallbackCodes: ['COLLECTIONS', 'COBRANZA'],
    roleName: 'Cobranza'
  },
  collections: {
    jobTitle: 'COBRANZA',
    roleCode: 'COLLECTIONS',
    fallbackCodes: ['COLLECTIONS', 'COBRANZA'],
    roleName: 'Cobranza'
  },
  admin: {
    jobTitle: 'ADMINISTRADOR',
    roleCode: 'ADMIN',
    fallbackCodes: ['ADMIN', 'ADMINISTRADOR'],
    roleName: 'Administrador'
  },
  administrador: {
    jobTitle: 'ADMINISTRADOR',
    roleCode: 'ADMIN',
    fallbackCodes: ['ADMIN', 'ADMINISTRADOR'],
    roleName: 'Administrador'
  }
};

function esIdValido(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^\d+$/.test(id) &&
    BigInt(id) > BigInt(0)
  );
}

function valorTexto(data: unknown, keys: string[]) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return '';
  }

  const record = data as Record<string, unknown>;

  const key = keys.find(
    (candidate) =>
      typeof record[candidate] === 'string' &&
      Boolean(record[candidate])
  );

  return key ? String(record[key]) : '';
}

function describirAuditoria(
  entityName: string,
  action: string,
  entityPk: string,
  data: unknown
) {
  const entidad =
    nombresEntidades[entityName] || 'registro administrativo';

  const accion = nombresAcciones[action] || 'Se modificó';

  const nombre = valorTexto(data, [
    'name',
    'nombre',
    'customerName',
    'employeeName',
    'code',
    'title'
  ]);

  const referencia = nombre
    ? ` “${nombre}”`
    : ` con folio ${entityPk}`;

  return {
    titulo: `${accion} ${entidad}${referencia}`,
    detalle: `Identificador interno: ${entityPk}`
  };
}

function describirTransaccion(transactionType: string) {
  const nombres: Record<string, string> = {
    ACCOUNT_DEPOSIT: 'Depósito en cuenta',
    ACCOUNT_WITHDRAWAL: 'Retiro de cuenta',
    LOAN_PAYMENT: 'Pago o abono de préstamo',
    LOAN_DISBURSEMENT: 'Desembolso de préstamo',
    INVESTMENT_CONTRIBUTION: 'Aportación de inversión'
  };

  return nombres[transactionType] || 'Operación financiera';
}

function fechaValida(value: unknown): Date | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const yr = value.getUTCFullYear();
    return yr >= 2000 && yr <= 2100 ? value : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  // Validar formato estricto YYYY-MM-DD o ISO YYYY-MM-DDTHH:mm:ss...
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (
    !Number.isInteger(year) ||
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  // Verificar que el día exista en el calendario real (ej. rechazar 2026-02-31)
  const checkUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    checkUtc.getUTCFullYear() !== year ||
    checkUtc.getUTCMonth() + 1 !== month ||
    checkUtc.getUTCDate() !== day
  ) {
    return null;
  }

  const fecha = new Date(trimmed.length === 10 ? `${trimmed}T00:00:00` : trimmed);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

async function notificarClientesPromocionActiva(
  tx: any,
  promo: { id: bigint; title: string; message: string }
): Promise<number> {
  const clientesActivos = await tx.customers.findMany({
    where: { status: 'ACTIVE' },
    select: { id: true }
  });

  if (clientesActivos.length === 0) return 0;

  const yaNotificados = await tx.customer_notifications.findMany({
    where: { promotion_id: promo.id },
    select: { customer_id: true }
  });

  const setNotificados = new Set(
    yaNotificados.map((n: { customer_id: bigint }) => n.customer_id.toString())
  );

  const pendientes = clientesActivos.filter(
    (c: { id: bigint }) => !setNotificados.has(c.id.toString())
  );

  if (pendientes.length === 0) return 0;

  const ahora = new Date();
  await tx.customer_notifications.createMany({
    data: pendientes.map((c: { id: bigint }) => ({
      customer_id: c.id,
      promotion_id: promo.id,
      title: promo.title.slice(0, 180),
      message: promo.message.slice(0, 2000),
      notification_type: 'PROMOTION',
      status: 'SENT',
      sent_at: ahora
    }))
  });

  return pendientes.length;
}

function numeroValido(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const numero = Number(value);

  return Number.isFinite(numero) ? numero : null;
}

function nombreCompleto(
  firstName?: string | null,
  paternalSurname?: string | null,
  maternalSurname?: string | null
) {
  return [firstName, paternalSurname, maternalSurname]
    .filter(Boolean)
    .join(' ');
}

function estadoClienteUI(
  status: string,
  _tieneCuenta: boolean,
  todasCuentasBloqueadas = false
) {
  if (status === 'REJECTED') return 'Rechazado';
  if (status === 'BLOCKED') return 'Suspendido';
  if (status === 'INACTIVE') return 'Inactivo';
  if (status === 'PENDING') return 'Pendiente';
  if (_tieneCuenta && todasCuentasBloqueadas) return 'Suspendido';
  return 'Activo';
}

/**
 * Registra trazabilidad real en audit_logs usando CONNECTION_ID() de MySQL
 * y el actor autenticado (o el usuario ADMIN activo si es invocación directa).
 */
async function registrarAuditoriaAdmin(
  entityName: string,
  entityPk: string,
  action: 'INSERT' | 'UPDATE' | 'DELETE' | 'AUTHORIZE' | 'REJECT',
  newData: any,
  oldData: any = null,
  req?: Request,
  skipIfRecentTrigger = false
) {
  const actorUserId = await resolveActorUserId(req, {
    fallbackRoleCodes: ['ADMIN', 'SUPERVISOR']
  });
  await writeAuditLog({
    actorUserId,
    entityName,
    entityPk,
    action,
    newData,
    oldData,
    skipIfRecentTrigger
  });
}

/**
 * Genera un username disponible.
 */
async function generarUsernameDisponible(email: string) {
  const base = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 35) || 'usuario';

  let username = base;
  let consecutivo = 1;

  while (
    await prisma.app_users.findUnique({
      where: { username }
    })
  ) {
    username = `${base}_${consecutivo}`;
    consecutivo++;
  }

  return username;
}

/**
 * Obtiene un número de empleado a partir del último registro.
 */
async function generarNumeroEmpleado(tx: any) {
  const ultimo = await tx.employees.findFirst({
    orderBy: { id: 'desc' },
    select: { employee_number: true }
  });

  const coincidencia = ultimo?.employee_number?.match(/EMP-(\d+)/);

  const siguiente = coincidencia
    ? Number(coincidencia[1]) + 1
    : 1;

  return `EMP-${String(siguiente).padStart(3, '0')}`;
}

/**
 * Genera códigos únicos para productos y catálogos.
 */
async function generarCodigoUnico(
  prefijo: string,
  modelo: 'producto' | 'catalogo'
) {
  for (let intento = 0; intento < 10; intento++) {
    const codigo = `${prefijo}-${Date.now()}-${intento}`;

    const existe =
      modelo === 'producto'
        ? await prisma.financial_products.findUnique({
            where: { code: codigo }
          })
        : await prisma.loyalty_catalog_items.findUnique({
            where: { code: codigo }
          });

    if (!existe) return codigo;
  }

  throw new Error('No fue posible generar un código único.');
}

/* =========================================================
   RESUMEN
   GET /api/admin/resumen
========================================================= */

adminRouter.get('/resumen', async (_req: Request, res: Response) => {
  try {
    const [
      totalClientes,
      solicitudesPendientes,
      empleadosActivos,
      ultimosLogs,
      ultimasTx,
      altasPendientes
    ] = await Promise.all([
      prisma.customers.count(),

      prisma.loan_applications.count({
        where: {
          status: {
            in: ['SUBMITTED', 'UNDER_REVIEW']
          }
        }
      }),

      prisma.employees.findMany({
        where: { status: 'ACTIVE' },
        include: {
          app_users: {
            include: {
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
          },
          branches: true
        },
        orderBy: { id: 'asc' }
      }),

      prisma.audit_logs.findMany({
        orderBy: { occurred_at: 'desc' },
        take: 8
      }),

      prisma.financial_transactions.findMany({
        orderBy: { created_at: 'desc' },
        take: 6,
        include: { customers: true }
      }),

      prisma.customers.count({
        where: { status: 'PENDING' }
      })
    ]);

    const personalConectado = empleadosActivos.map((emp) => {
      const usuario = emp.app_users;

      const rolObj =
        usuario
          ?.app_user_roles_app_user_roles_user_idToapp_users?.[0]
          ?.roles;

      const conectado = Boolean(
        usuario?.last_login_at &&
        Date.now() - usuario.last_login_at.getTime() <
          30 * 60 * 1000
      );

      return {
        id: emp.id.toString(),
        numeroEmpleado: emp.employee_number,
        nombre: nombreCompleto(
          emp.first_name,
          emp.paternal_surname,
          emp.maternal_surname
        ),
        puesto: emp.job_title || rolObj?.name || 'Personal Operativo',
        correo: usuario?.email || '',
        sucursal: emp.branches?.name || 'Sucursal Matriz Centro',
        ultimoAcceso: usuario?.last_login_at
          ? usuario.last_login_at.toLocaleString('es-MX')
          : 'Sin registro de acceso',
        estado: conectado ? 'En línea' : 'Activo'
      };
    });

    const actividadLogs = ultimosLogs.map((log) => {
      const descripcion = describirAuditoria(
        log.entity_name,
        log.action,
        log.entity_pk,
        log.new_data
      );

      return {
        id: `LOG-${log.id.toString()}`,
        departamento: log.entity_name.includes('loan')
          ? 'Préstamos'
          : log.entity_name.includes('customer')
          ? 'Clientes'
          : log.entity_name.includes('cash')
          ? 'Caja'
          : 'Administración',
        titulo: descripcion.titulo,
        detalle: descripcion.detalle,
        fecha: log.occurred_at.toLocaleString('es-MX')
      };
    });

    const actividadTx = ultimasTx.map((tx) => ({
      id: `TX-${tx.id.toString()}`,
      departamento: 'Caja',
      titulo: describirTransaccion(tx.transaction_type),
      detalle: `${
        tx.customers
          ? nombreCompleto(
              tx.customers.first_name,
              tx.customers.paternal_surname
            )
          : 'Socio'
      } · $${Number(tx.amount).toLocaleString('es-MX', {
        minimumFractionDigits: 2
      })} MXN`,
      fecha: tx.created_at.toLocaleString('es-MX')
    }));

    res.json(
      serializeData({
        indicadores: {
          clientesRegistrados: totalClientes,
          altasPendientes,
          solicitudesPendientes,
          personalConectado: personalConectado.filter(
            (p) => p.estado === 'En línea'
          ).length
        },
        personalConectado,
        actividadReciente: [...actividadLogs, ...actividadTx]
          .sort(
            (a, b) =>
              new Date(b.fecha).getTime() -
              new Date(a.fecha).getTime()
          )
          .slice(0, 10)
      })
    );
  } catch (error: any) {
    console.error('Error en resumen administrativo:', error);
    res.status(500).json({ error: error.message });
  }
});

/* =========================================================
   CLIENTES
   GET /api/admin/clientes
========================================================= */

adminRouter.get('/clientes', async (_req: Request, res: Response) => {
  try {
    const clientes = await prisma.customers.findMany({
      include: {
        accounts: true,
        customer_documents: true,
        customer_income_records: true,
        loyalty_accounts: true
      },
      orderBy: { created_at: 'desc' }
    });

    const mapeados = clientes.map((c) => {
      const nombre = [
        c.first_name,
        c.middle_name,
        c.paternal_surname,
        c.maternal_surname
      ].filter(Boolean).join(' ');

      const cuentasNoCerradas = c.accounts.filter(
        (a) => a.status !== 'CLOSED'
      );
      const todasCuentasBloqueadas =
        cuentasNoCerradas.length > 0 &&
        cuentasNoCerradas.every((a) => a.status === 'BLOCKED');

      const cuentaObj = c.accounts[0] || null;
      const cuentaPrincipal =
        cuentaObj?.account_number || 'Sin cuenta asignada';

      const docs = c.customer_documents.map((d) => ({
        id: d.id.toString(),
        tipo: d.document_type,
        uri: d.storage_uri,
        hash: d.sha256_hash || '',
        estado: d.status,
        fecha: d.uploaded_at.toISOString().split('T')[0]
      }));

      const estado = estadoClienteUI(
        c.status,
        c.accounts.length > 0,
        todasCuentasBloqueadas
      );

      const ingresoRecord = c.customer_income_records[0];

      return {
        id: c.id.toString(),
        codigo:
          c.customer_number ||
          `CTE-${String(c.id).padStart(4, '0')}`,
        nombre,
        rfc: c.rfc || 'S/R',
        curp: c.curp || 'N/A',
        correo: c.email || 'Sin correo',
        telefono: c.phone || 'Sin teléfono',
        cuenta: cuentaPrincipal,
        cuentaId: cuentaObj ? cuentaObj.id.toString() : null,
        cuentaEstado: cuentaObj ? cuentaObj.status : null,
        saldoTotal: c.accounts.reduce(
          (acc, a) => acc + Number(a.balance || 0),
          0
        ),
        puntos: Number(c.loyalty_accounts?.points_balance || 0),
        ingresoMensual: Number(ingresoRecord?.monthly_amount || 0),
        egresoMensual: 0,
        estado,
        statusRaw: c.status,
        fechaAlta: c.created_at.toISOString().split('T')[0],
        documentos: docs
      };
    });

    res.json(
      serializeData({
        resumen: {
          total: mapeados.length,
          activos: mapeados.filter((c) => c.estado === 'Activo').length,
          pendientes: mapeados.filter(
            (c) => c.statusRaw === 'PENDING'
          ).length,
          revisadas: mapeados.filter(
            (c) => c.statusRaw !== 'PENDING'
          ).length
        },
        clientes: mapeados
      })
    );
  } catch (error: any) {
    console.error('Error al consultar clientes:', error);
    res.status(500).json({ error: error.message });
  }
});

/* =========================================================
   CAMBIAR ESTADO DE CLIENTE
   PATCH /api/admin/clientes/:id/estado
========================================================= */

adminRouter.patch(
  '/clientes/:id/estado',
  async (req: Request, res: Response) => {
    try {
      if (!esIdValido(req.params.id)) {
        return res.status(400).json({
          error: 'Identificador de cliente no válido.'
        });
      }

      const customerId = BigInt(req.params.id);
      const { estado } = req.body;

      const estadosPermitidos = [
        'Activo',
        'Pendiente',
        'Rechazado',
        'Suspendido'
      ];

      if (!estadosPermitidos.includes(estado)) {
        return res.status(400).json({
          error:
            'Estado no válido. Utiliza Activo, Pendiente, Rechazado o Suspendido.'
        });
      }

      const cliente = await prisma.customers.findUnique({
        where: { id: customerId },
        include: {
          accounts: true,
          loyalty_accounts: true
        }
      });

      if (!cliente) {
        return res.status(404).json({
          error: 'Cliente no encontrado.'
        });
      }

      const mapaEstados: Record<
        string,
        'ACTIVE' | 'PENDING' | 'REJECTED' | 'BLOCKED'
      > = {
        Activo: 'ACTIVE',
        Pendiente: 'PENDING',
        Rechazado: 'REJECTED',
        Suspendido: 'BLOCKED'
      };

      const nuevoStatus = mapaEstados[estado];
      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN', 'SUPERVISOR']
      });

      const actualizado = await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);

        const customerActualizado = await tx.customers.update({
          where: { id: customerId },
          data: { status: nuevoStatus }
        });

        await tx.app_users.updateMany({
          where: { customer_id: customerId },
          data: {
            is_enabled: nuevoStatus === 'ACTIVE'
          }
        });

        if (nuevoStatus === 'BLOCKED' || nuevoStatus === 'REJECTED') {
          await tx.accounts.updateMany({
            where: {
              customer_id: customerId,
              status: { not: 'CLOSED' }
            },
            data: { status: 'BLOCKED' }
          });

          await tx.loyalty_accounts.updateMany({
            where: {
              customer_id: customerId,
              status: { not: 'CLOSED' }
            },
            data: { status: 'SUSPENDED' }
          });
        } else if (nuevoStatus === 'ACTIVE') {
          // Reactivar cuentas bloqueadas al reactivar socio
          await tx.accounts.updateMany({
            where: {
              customer_id: customerId,
              status: 'BLOCKED'
            },
            data: { status: 'ACTIVE' }
          });

          if (cliente.accounts.length === 0) {
            const prodAhorro = await tx.financial_products.findFirst({
              where: {
                product_type: 'DEPOSIT_ACCOUNT',
                is_active: true
              },
              orderBy: { id: 'asc' }
            });

            if (prodAhorro) {
              const cuentaExistente = await tx.accounts.findFirst({
                where: { customer_id: customerId }
              });

              if (!cuentaExistente) {
                const anioCorto = String(new Date().getFullYear()).slice(-2);
                let nextSeq = customerId;

                const seq = await tx.account_number_sequences.findUnique({
                  where: { sequence_name: 'ACCOUNT' }
                });

                if (seq) {
                  nextSeq = seq.next_value;
                  await tx.account_number_sequences.update({
                    where: { sequence_name: 'ACCOUNT' },
                    data: { next_value: nextSeq + BigInt(1) }
                  });
                }

                let accountNumber = `CTA${anioCorto}${String(nextSeq).padStart(10, '0')}`;
                while (
                  await tx.accounts.findUnique({
                    where: { account_number: accountNumber },
                    select: { id: true }
                  })
                ) {
                  nextSeq += BigInt(1);
                  accountNumber = `CTA${anioCorto}${String(nextSeq).padStart(10, '0')}`;
                }

                await tx.accounts.create({
                  data: {
                    customer_id: customerId,
                    product_id: prodAhorro.id,
                    account_number: accountNumber,
                    balance: 0,
                    status: 'ACTIVE',
                    created_by_user_id: actorId
                  }
                });
              }
            }
          }

          await tx.loyalty_accounts.upsert({
            where: { customer_id: customerId },
            update: { status: 'ACTIVE' },
            create: {
              customer_id: customerId,
              points_balance: BigInt(0),
              status: 'ACTIVE'
            }
          });
        }

        // Re-leer cliente sincronizado tras actualización de cuentas/triggers
        const finalCustomer = await tx.customers.findUnique({
          where: { id: customerId },
          include: { accounts: true }
        });

        return finalCustomer || customerActualizado;
      });

      const accionAuditoria =
        nuevoStatus === 'ACTIVE'
          ? 'AUTHORIZE'
          : nuevoStatus === 'REJECTED'
          ? 'REJECT'
          : 'UPDATE';

      await registrarAuditoriaAdmin(
        'customers',
        customerId.toString(),
        accionAuditoria,
        {
          status: nuevoStatus,
          estadoUI: estado,
          usuarioHabilitado: nuevoStatus === 'ACTIVE',
          cuentasSincronizadas: true
        },
        { status: cliente.status },
        req,
        accionAuditoria === 'UPDATE'
      );

      return res.json(
        serializeData({
          ok: true,
          mensaje:
            estado === 'Activo'
              ? 'Cliente y su cuenta quedaron activos correctamente. Ya puede iniciar sesión.'
              : estado === 'Rechazado'
              ? 'El registro del cliente fue rechazado y sus cuentas quedaron bloqueadas.'
              : estado === 'Pendiente'
              ? 'El cliente quedó pendiente de aprobación.'
              : 'El cliente y sus cuentas fueron suspendidos correctamente.',
          id: actualizado.id.toString(),
          estado,
          status: actualizado.status,
          cuentas: (actualizado as any).accounts?.map((a: any) => ({
            id: a.id.toString(),
            numeroCuenta: a.account_number,
            status: a.status
          }))
        })
      );
    } catch (error: any) {
      console.error('Error al actualizar estado del cliente:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo actualizar el estado del cliente.'
      );
      return res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   SUSPENDER / REACTIVAR CUENTA BANCARIA DIRECTAMENTE
   PATCH /api/admin/cuentas/:id/estado
   Sincroniza accounts.status <-> customers.status y app_users
========================================================= */

adminRouter.patch(
  '/cuentas/:id/estado',
  async (req: Request, res: Response) => {
    try {
      const identificador = String(req.params.id || '').trim();
      if (!identificador) {
        return res.status(400).json({
          error: 'Identificador o número de cuenta requerido.'
        });
      }

      const cuenta = /^\d+$/.test(identificador)
        ? await prisma.accounts.findFirst({
            where: {
              OR: [
                { id: BigInt(identificador) },
                { account_number: identificador }
              ]
            },
            include: { customers: true }
          })
        : await prisma.accounts.findUnique({
            where: { account_number: identificador },
            include: { customers: true }
          });

      if (!cuenta) {
        return res.status(404).json({
          error: 'Cuenta bancaria no encontrada.'
        });
      }

      if (cuenta.status === 'CLOSED') {
        return res.status(400).json({
          error: 'Una cuenta cerrada no puede modificarse.'
        });
      }

      const estadoReq = String(req.body?.estado || req.body?.status || '').trim();
      let nuevoAccountStatus: 'ACTIVE' | 'BLOCKED';

      if (!estadoReq) {
        nuevoAccountStatus = cuenta.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE';
      } else if (
        ['BLOCKED', 'SUSPENDIDO', 'SUSPENDIDA', 'BLOQUEADA'].includes(
          estadoReq.toUpperCase()
        )
      ) {
        nuevoAccountStatus = 'BLOCKED';
      } else if (
        ['ACTIVE', 'ACTIVO', 'ACTIVA'].includes(estadoReq.toUpperCase())
      ) {
        nuevoAccountStatus = 'ACTIVE';
      } else {
        return res.status(400).json({
          error: 'Estado de cuenta no válido. Utiliza Activa/ACTIVE o Suspendida/BLOCKED.'
        });
      }

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN', 'SUPERVISOR']
      });

      const resultado = await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);

        const cuentaAct = await tx.accounts.update({
          where: { id: cuenta.id },
          data: { status: nuevoAccountStatus }
        });

        const cuentasActivasRestantes = await tx.accounts.count({
          where: {
            customer_id: cuenta.customer_id,
            status: 'ACTIVE'
          }
        });

        const nuevoCustomerStatus =
          nuevoAccountStatus === 'BLOCKED' && cuentasActivasRestantes === 0
            ? 'BLOCKED'
            : nuevoAccountStatus === 'ACTIVE' &&
              cuenta.customers.status === 'BLOCKED'
            ? 'ACTIVE'
            : cuenta.customers.status;

        const clienteAct = await tx.customers.update({
          where: { id: cuenta.customer_id },
          data: { status: nuevoCustomerStatus }
        });

        await tx.app_users.updateMany({
          where: { customer_id: cuenta.customer_id },
          data: { is_enabled: nuevoCustomerStatus === 'ACTIVE' }
        });

        await tx.loyalty_accounts.updateMany({
          where: {
            customer_id: cuenta.customer_id,
            status: { not: 'CLOSED' }
          },
          data: {
            status:
              nuevoCustomerStatus === 'BLOCKED' ? 'SUSPENDED' : 'ACTIVE'
          }
        });

        return { cuentaAct, clienteAct };
      });

      return res.json(
        serializeData({
          ok: true,
          mensaje:
            nuevoAccountStatus === 'BLOCKED'
              ? 'Cuenta suspendida y estado del socio sincronizado a BLOCKED (Suspendido).'
              : 'Cuenta reactivada y estado del socio sincronizado a ACTIVE (Activo).',
          cuenta: {
            id: resultado.cuentaAct.id.toString(),
            numeroCuenta: resultado.cuentaAct.account_number,
            status: resultado.cuentaAct.status
          },
          cliente: {
            id: resultado.clienteAct.id.toString(),
            status: resultado.clienteAct.status,
            estado:
              resultado.clienteAct.status === 'BLOCKED'
                ? 'Suspendido'
                : 'Activo'
          }
        })
      );
    } catch (error: any) {
      console.error('Error al actualizar estado de cuenta:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo actualizar el estado de la cuenta.'
      );
      return res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   TRABAJADORES
   GET /api/admin/trabajadores
========================================================= */

adminRouter.get(
  '/trabajadores',
  async (_req: Request, res: Response) => {
    try {
      const empleados = await prisma.employees.findMany({
        include: {
          branches: true,
          app_users: {
            include: {
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
          }
        },
        orderBy: { id: 'asc' }
      });

      const lista = empleados.map((e) => {
        const nombre = nombreCompleto(
          e.first_name,
          e.paternal_surname,
          e.maternal_surname
        );

        const rolRel =
          e.app_users
            ?.app_user_roles_app_user_roles_user_idToapp_users?.[0]
            ?.roles;

        const roleMeta = normalizeWorkerRoleMeta(
          rolRel?.code,
          e.job_title
        );
        const codigoRol = roleMeta.canonicalRoleCode;
        const puestoLabel = roleMeta.puestoLabel;

        const activo =
          e.status === 'ACTIVE' &&
          (e.app_users ? e.app_users.is_enabled : true);

        return {
          id: e.id.toString(),
          numeroEmpleado: e.employee_number,
          nombre,
          correo: e.app_users?.email || '',
          usuario:
            e.app_users?.username ||
            e.employee_number.toLowerCase(),
          puesto: puestoLabel,
          rolCodigo: codigoRol,
          sucursal: e.branches?.name || 'Sucursal Matriz Centro',
          estado: activo ? 'Activo' : 'Suspendido',
          fechaIngreso: e.created_at.toISOString().split('T')[0]
        };
      });

      res.json(
        serializeData({
          resumen: {
            total: lista.length,
            activos: lista.filter(
              (t) => t.estado === 'Activo'
            ).length,
            supervisores: lista.filter(
              (t) => t.puesto === 'Supervisor'
            ).length,
            cuentasRegistradas: empleados.filter(
              (e) => Boolean(e.app_users)
            ).length
          },
          trabajadores: lista
        })
      );
    } catch (error: any) {
      console.error('Error al consultar trabajadores:', error);
      res.status(500).json({ error: error.message });
    }
  }
);

/* =========================================================
   CREAR TRABAJADOR
   POST /api/admin/trabajadores
========================================================= */

adminRouter.post(
  '/trabajadores',
  async (req: Request, res: Response) => {
    try {
      const { nombre, correo, puesto, estado, contrasena } = req.body;

      if (
        !nombre ||
        !correo ||
        !puesto ||
        !contrasena
      ) {
        return res.status(400).json({
          error:
            'Nombre completo, correo, puesto y contraseña inicial son obligatorios.'
        });
      }

      const nombreLimpio = String(nombre).trim();
      const emailClean = String(correo).trim().toLowerCase();
      const puestoKey = String(puesto)
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      const password = String(contrasena);

      if (
        nombreLimpio.length < 3 ||
        nombreLimpio.length > 160 ||
        !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{2,}/.test(nombreLimpio)
      ) {
        return res.status(400).json({
          error: 'Ingresa un nombre completo válido (mínimo 3 caracteres alfabéticos).'
        });
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
        return res.status(400).json({
          error: 'El correo electrónico no tiene un formato válido.'
        });
      }

      if (password.length < 8) {
        return res.status(400).json({
          error: 'La contraseña debe tener al menos 8 caracteres.'
        });
      }

      const configRol = puestos[puestoKey] || puestos[String(puesto).trim().toLowerCase()];

      if (!configRol) {
        return res.status(400).json({
          error:
            'Puesto no válido. Utiliza Supervisor, Escritorio, Cajero, Recepción, Cobranza o Administrador.'
        });
      }

      const existente = await prisma.app_users.findFirst({
        where: {
          OR: [
            { email: emailClean }
          ]
        }
      });

      if (existente) {
        return res.status(409).json({
          error: 'Ya existe una cuenta registrada con ese correo electrónico.'
        });
      }

      const partes = nombreLimpio.split(/\s+/);

      const firstName = partes[0] || 'Trabajador';
      const paternalSurname = partes[1] || 'BANUAT';
      const maternalSurname = partes.slice(2).join(' ') || null;

      const esActivo = estado !== 'Suspendido';

      const sucursal = await prisma.branches.findFirst({
        where: { is_active: true },
        orderBy: { id: 'asc' }
      });

      const roleRecord = await prisma.roles.findFirst({
        where: { code: { in: configRol.fallbackCodes } }
      });

      if (!roleRecord) {
        return res.status(400).json({
          error: `No se encontró un rol compatible (${configRol.fallbackCodes.join(', ')}) en el catálogo de roles.`
        });
      }

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN']
      });

      const passwordHash = await bcrypt.hash(password, 12);

      const resultado = await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);

        const empNumber = await generarNumeroEmpleado(tx);

        const nuevoEmpleado = await tx.employees.create({
          data: {
            employee_number: empNumber,
            branch_id: sucursal?.id ?? null,
            first_name: firstName,
            paternal_surname: paternalSurname,
            maternal_surname: maternalSurname,
            job_title: configRol.jobTitle,
            hired_on: new Date(),
            status: esActivo ? 'ACTIVE' : 'SUSPENDED'
          }
        });

        const usernameBase = await generarUsernameDisponible(emailClean);

        const nuevoUsuario = await tx.app_users.create({
          data: {
            username: usernameBase,
            email: emailClean,
            password_hash: passwordHash,
            employee_id: nuevoEmpleado.id,
            is_enabled: esActivo
          }
        });

        await tx.app_user_roles.create({
          data: {
            user_id: nuevoUsuario.id,
            role_id: roleRecord.id,
            assigned_by: actorId
          }
        });

        return {
          empleado: nuevoEmpleado,
          usuario: nuevoUsuario
        };
      });

      await registrarAuditoriaAdmin(
        'employees',
        resultado.empleado.id.toString(),
        'INSERT',
        {
          employee_number: resultado.empleado.employee_number,
          employeeName: nombreCompleto(
            firstName,
            paternalSurname,
            maternalSurname
          ),
          email: emailClean,
          role: roleRecord.code,
          puesto: configRol.roleName,
          status: resultado.empleado.status
        },
        null,
        req
      );

      return res.status(201).json(
        serializeData({
          ok: true,
          trabajador: {
            id: resultado.empleado.id.toString(),
            numeroEmpleado: resultado.empleado.employee_number,
            nombre: nombreCompleto(
              firstName,
              paternalSurname,
              maternalSurname
            ),
            correo: emailClean,
            puesto: configRol.roleName,
            estado: esActivo ? 'Activo' : 'Suspendido',
            fechaIngreso:
              resultado.empleado.created_at
                .toISOString()
                .split('T')[0]
          }
        })
      );
    } catch (error: any) {
      console.error('Error al crear trabajador:', error);

      if (error.code === 'P2002') {
        return res.status(409).json({
          error:
            'El correo, usuario o número de empleado ya está registrado.'
        });
      }

      return res.status(500).json({
        error: error.message
      });
    }
  }
);

/* =========================================================
   CAMBIAR ESTADO DE TRABAJADOR
   PATCH /api/admin/trabajadores/:id/estado
========================================================= */

adminRouter.patch(
  '/trabajadores/:id/estado',
  async (req: Request, res: Response) => {
    try {
      if (!esIdValido(req.params.id)) {
        return res.status(400).json({
          error: 'Identificador de trabajador no válido.'
        });
      }

      const empId = BigInt(req.params.id);

      const emp = await prisma.employees.findUnique({
        where: { id: empId },
        include: { app_users: true }
      });

      if (!emp) {
        return res.status(404).json({
          error: 'Trabajador no encontrado.'
        });
      }

      const nuevoActivo = emp.status !== 'ACTIVE';
      const nuevoStatus = nuevoActivo ? 'ACTIVE' : 'SUSPENDED';
      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN']
      });

      await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);

        await tx.employees.update({
          where: { id: empId },
          data: { status: nuevoStatus }
        });

        if (emp.app_users) {
          await tx.app_users.update({
            where: { id: emp.app_users.id },
            data: { is_enabled: nuevoActivo }
          });
        }
      });

      await registrarAuditoriaAdmin(
        'employees',
        empId.toString(),
        'UPDATE',
        {
          employee_number: emp.employee_number,
          employeeName: nombreCompleto(
            emp.first_name,
            emp.paternal_surname,
            emp.maternal_surname
          ),
          status: nuevoStatus
        },
        { status: emp.status },
        req
      );

      return res.json(
        serializeData({
          ok: true,
          id: empId.toString(),
          estado: nuevoActivo ? 'Activo' : 'Suspendido'
        })
      );
    } catch (error: any) {
      console.error('Error al cambiar estado del trabajador:', error);
      return res.status(500).json({ error: error.message });
    }
  }
);

/* =========================================================
   OPERACIONES
   GET /api/admin/operaciones
========================================================= */

adminRouter.get(
  '/operaciones',
  async (_req: Request, res: Response) => {
    try {
      const [
        solicitudesPrestamo,
        solicitudesProducto,
        movimientosCaja,
        turnosAtencion,
        usuariosSistema
      ] = await Promise.all([
        prisma.loan_applications.findMany({
          include: {
            customers: true,
            financial_products: true,
            loan_approvals: true
          },
          orderBy: { created_at: 'desc' },
          take: 40
        }),

        prisma.product_applications.findMany({
          include: {
            customers: true,
            financial_products: true
          },
          orderBy: { submitted_at: 'desc' },
          take: 40
        }),

        prisma.financial_transactions.findMany({
          include: { customers: true },
          orderBy: { created_at: 'desc' },
          take: 40
        }),

        prisma.service_turns.findMany({
          include: {
            customers: true,
            turn_types: true
          },
          orderBy: { created_at: 'desc' },
          take: 40
        }),

        prisma.app_users.findMany({
          include: {
            employees: true,
            app_user_roles_app_user_roles_user_idToapp_users: {
              include: { roles: true }
            }
          }
        })
      ]);

      const actores = new Map(
        usuariosSistema.map((usuario) => {
          const roleCode =
            usuario.app_user_roles_app_user_roles_user_idToapp_users?.[0]
              ?.roles?.code || null;
          const info = usuario.employees
            ? {
                nombre: nombreCompleto(
                  usuario.employees.first_name,
                  usuario.employees.paternal_surname,
                  usuario.employees.maternal_surname
                ),
                puesto: normalizeWorkerRoleMeta(
                  roleCode,
                  usuario.employees.job_title
                ).puestoLabel
              }
            : { nombre: usuario.username, puesto: roleCode || 'Operativo' };
          return [usuario.id.toString(), info] as const;
        })
      );
      const responsable = (userId?: bigint | null, fallback = 'Sistema') => {
        const info = userId ? actores.get(userId.toString()) : undefined;
        return {
          realizadoPor: info?.nombre || fallback,
          puestoActor: info?.puesto || 'Sistema',
          actorUserId: userId?.toString() || null
        };
      };

      const prestamos = solicitudesPrestamo.map((s) => {
        const clienteNombre = s.customers
          ? nombreCompleto(
              s.customers.first_name,
              s.customers.paternal_surname
            )
          : 'Socio BANUAT';

        const estados: Record<string, string> = {
          SUBMITTED: 'Pendiente',
          UNDER_REVIEW: 'En revisión',
          APPROVED: 'Aprobado - Pendiente de desembolso',
          DISBURSED: 'Desembolsado',
          REJECTED: 'Rechazado'
        };
        const actorId =
          s.loan_approvals?.supervisor_user_id ||
          s.assigned_executive_user_id;

        return {
          id: s.id.toString(),
          folio: `SOL-${String(s.id).padStart(4, '0')}`,
          cliente: clienteNombre,
          producto: s.financial_products?.name || 'Préstamo Personal',
          monto: Number(s.requested_amount),
          plazo: `${s.term_months} meses`,
          tasa: `${(
            Number(s.proposed_annual_rate) * 100
          ).toFixed(1)}%`,
          estado: estados[s.status] || s.status,
          fecha: s.created_at.toISOString().split('T')[0],
          ...responsable(actorId, 'Solicitud de socio')
        };
      });

      const productosSolicitados = solicitudesProducto.map((application) => {
        const estados: Record<string, string> = {
          SUBMITTED: 'Pendiente',
          IN_REVIEW: 'En revisión',
          APPROVED: 'Aprobado - Pendiente de desembolso',
          DISBURSED: 'Desembolsado',
          REJECTED: 'Rechazado',
          CANCELLED: 'Cancelado'
        };
        return {
          id: application.id.toString(),
          folio: `PRO-${String(application.id).padStart(4, '0')}`,
          cliente: application.customers
            ? nombreCompleto(
                application.customers.first_name,
                application.customers.paternal_surname
              )
            : 'Socio BANUAT',
          producto: application.financial_products.name,
          monto: application.requested_amount
            ? Number(application.requested_amount)
            : null,
          estado: estados[application.status] || application.status,
          fecha: application.submitted_at.toISOString().split('T')[0],
          ...responsable(application.handled_by_user_id, 'Solicitud de socio')
        };
      });

      const caja = movimientosCaja.map((m) => {
        const clienteNombre = m.customers
          ? nombreCompleto(
              m.customers.first_name,
              m.customers.paternal_surname
            )
          : 'Operación de ventanilla';

        let tipoUI = 'Depósito';

        if (
          m.transaction_type === 'ACCOUNT_WITHDRAWAL' ||
          m.transaction_type === 'LOAN_DISBURSEMENT'
        ) {
          tipoUI = 'Retiro';
        } else if (m.transaction_type === 'LOAN_PAYMENT') {
          tipoUI = 'Pago';
        }

        return {
          id: m.id.toString(),
          referencia: m.receipt_number,
          cliente: clienteNombre,
          tipo: tipoUI,
          monto: Number(m.amount),
          canal: m.channel,
          estado: m.status === 'POSTED' ? 'Aplicado' : m.status,
          fecha: m.created_at.toLocaleString('es-MX'),
          ...responsable(m.processed_by_user_id, 'Operación de caja')
        };
      });

      const atencion = turnosAtencion.map((t) => {
        const clienteNombre = t.customers
          ? nombreCompleto(
              t.customers.first_name,
              t.customers.paternal_surname
            )
          : t.notes || 'Visitante en sucursal';

        return {
          id: t.id.toString(),
          folio: `T-${String(t.id).padStart(3, '0')}`,
          cliente: clienteNombre,
          tramite: t.turn_types?.name || 'Atención general',
          area:
            t.service_area_snapshot === 'DESK'
              ? 'Escritorio'
              : 'Recepción',
          prioridad: t.priority_snapshot,
          estado:
            t.status === 'COMPLETED'
              ? 'Atendido'
              : t.status === 'WAITING'
              ? 'En espera'
              : 'En atención',
          fecha: t.created_at.toLocaleString('es-MX'),
          ...responsable(t.assigned_to_user_id, 'Atención en sucursal')
        };
      });

      res.json(
        serializeData({
          resumen: {
            totalOperaciones:
              prestamos.length + productosSolicitados.length + caja.length + atencion.length,
            solicitudesPrestamo: prestamos.length,
            solicitudesProducto: productosSolicitados.length,
            movimientosCaja: caja.length,
            registrosAtencion: atencion.length
          },
          prestamos,
          solicitudesProducto: productosSolicitados,
          caja,
          atencion
        })
      );
    } catch (error: any) {
      console.error('Error al consultar operaciones:', error);
      res.status(500).json({ error: error.message });
    }
  }
);

/* =========================================================
   PRODUCTOS FINANCIEROS
   GET /api/admin/productos
========================================================= */

adminRouter.get('/productos', async (_req: Request, res: Response) => {
  try {
    const productos = await prisma.financial_products.findMany({
      include: { product_requirements: true },
      orderBy: { id: 'desc' }
    });

    const lista = productos.map((p) => {
      let tipoUI: 'Ahorro' | 'Crédito' | 'Inversión' | 'Servicios' =
        'Ahorro';

      if (p.product_type === 'LOAN') {
        tipoUI = 'Crédito';
      } else if (p.product_type === 'INVESTMENT') {
        tipoUI = 'Inversión';
      } else if (p.product_type === 'INSURANCE') {
        tipoUI = 'Servicios';
      }

      let plazoLabel = 'Variable';

      if (p.maximum_term_days) {
        if (p.maximum_term_days <= 35) {
          plazoLabel = 'Mensual';
        } else if (p.maximum_term_days <= 190) {
          plazoLabel = 'Semestral';
        } else {
          plazoLabel = 'Anual';
        }
      }

      return {
        id: p.id.toString(),
        codigo: p.code,
        nombre: p.name,
        tipo: tipoUI,
        productTypeRaw: p.product_type,
        descripcion:
          p.description || 'Producto financiero oficial de BANUAT.',
        montoMinimo: Number(p.minimum_amount || 0),
        montoMaximo: Number(p.maximum_amount || 150000),
        tasaInteres: Number(p.default_annual_rate || 0) * 100,
        plazo: plazoLabel,
        requisitos: p.product_requirements
          .map((requirement) => requirement.requirement_name)
          .join(', '),
        product_requirements: serializeProductRequirements(
          p.product_requirements
        ),
        estado: p.is_active ? 'Activo' : 'Inactivo'
      };
    });

    res.json(
      serializeData({
        resumen: {
          total: lista.length,
          activos: lista.filter(
            (p) => p.estado === 'Activo'
          ).length,
          credito: lista.filter(
            (p) => p.tipo === 'Crédito'
          ).length,
          ahorro: lista.filter(
            (p) => p.tipo === 'Ahorro' || p.tipo === 'Inversión'
          ).length
        },
        productos: lista
      })
    );
  } catch (error: any) {
    console.error('Error al consultar productos:', error);
    res.status(500).json({ error: error.message });
  }
});

/* =========================================================
   CREAR PRODUCTO
   POST /api/admin/productos
========================================================= */

adminRouter.post('/productos', async (req: Request, res: Response) => {
  try {
    const {
      nombre,
      tipo,
      descripcion,
      montoMinimo,
      montoMaximo,
      tasaInteres,
      plazo,
      estado,
      requisitos,
      product_requirements
    } = req.body;

    if (!nombre || !tipo) {
      return res.status(400).json({
        error: 'El nombre y el tipo de producto son obligatorios.'
      });
    }

    const nombreTrim = String(nombre).trim();
    if (
      nombreTrim.length < 3 ||
      nombreTrim.length > 160 ||
      !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{3,}/.test(nombreTrim)
    ) {
      return res.status(400).json({
        error:
          'El nombre del producto debe tener entre 3 y 160 caracteres e incluir texto descriptivo válido.'
      });
    }

    const descripcionTrim = String(descripcion ?? '').trim();
    if (
      descripcionTrim.length < 10 ||
      descripcionTrim.length > 1500 ||
      !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{3,}/.test(descripcionTrim)
    ) {
      return res.status(400).json({
        error:
          'La descripción del producto es obligatoria y debe contener al menos 10 caracteres válidos.'
      });
    }

    const tiposPermitidos: Record<
      string,
      'DEPOSIT_ACCOUNT' | 'LOAN' | 'INVESTMENT' | 'INSURANCE'
    > = {
      Ahorro: 'DEPOSIT_ACCOUNT',
      Crédito: 'LOAN',
      Credito: 'LOAN',
      Servicios: 'INSURANCE',
      Inversión: 'INVESTMENT',
      Inversion: 'INVESTMENT'
    };

    const productType = tiposPermitidos[String(tipo).trim()];

    if (!productType) {
      return res.status(400).json({
        error:
          'Tipo de producto no válido. Utiliza Ahorro, Crédito, Inversión o Servicios.'
      });
    }

    const minimo = numeroValido(montoMinimo);
    const maximo = numeroValido(montoMaximo);
    const tasa = numeroValido(tasaInteres);

    if (minimo === null || maximo === null || tasa === null) {
      return res.status(400).json({
        error:
          'El monto mínimo, monto máximo y la tasa de interés anual son obligatorios.'
      });
    }

    if (
      minimo <= 0 ||
      minimo > 999999999 ||
      maximo <= 0 ||
      maximo > 999999999 ||
      tasa <= 0 ||
      tasa > 100
    ) {
      return res.status(400).json({
        error:
          'Los montos deben ser mayores a $0.00 y la tasa anual debe ubicarse entre 0.01% y 100%.'
      });
    }

    if (minimo > maximo) {
      return res.status(400).json({
        error: 'El monto mínimo no puede superar al monto máximo.'
      });
    }

    const plazosPermitidos = ['Mensual', 'Semestral', 'Anual', 'Variable'];
    const plazoTrim = String(plazo || '').trim();
    if (!plazosPermitidos.includes(plazoTrim)) {
      return res.status(400).json({
        error:
          'Selecciona un plazo válido: Mensual, Semestral, Anual o Variable.'
      });
    }

    let termDays = 365;

    if (plazoTrim === 'Mensual') termDays = 30;
    else if (plazoTrim === 'Semestral') termDays = 180;
    else if (plazoTrim === 'Anual') termDays = 365;
    else termDays = 720;

    const code = await generarCodigoUnico('PRD', 'producto');
    let requirementNames: string[];
    try {
      requirementNames = parseProductRequirements(
        product_requirements ?? requisitos,
        productType
      );
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Los requisitos no son válidos.'
      });
    }
    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['ADMIN']
    });

    const creado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const created = await tx.financial_products.create({
        data: {
          code,
          name: nombreTrim,
          product_type: productType,
          description: descripcionTrim,
          minimum_amount: minimo,
          maximum_amount: maximo,
          minimum_term_days: 30,
          maximum_term_days: termDays,
          default_annual_rate: Number((tasa / 100).toFixed(6)),
          is_active: estado !== 'Inactivo'
        }
      });
      await persistProductRequirements(tx, created.id, requirementNames);
      return tx.financial_products.findUniqueOrThrow({
        where: { id: created.id },
        include: { product_requirements: true }
      });
    });

    await registrarAuditoriaAdmin(
      'financial_products',
      creado.id.toString(),
      'INSERT',
      {
        code,
        name: creado.name,
        product_type: creado.product_type,
        minimum_amount: minimo,
        maximum_amount: maximo,
        default_annual_rate: Number((tasa / 100).toFixed(6)),
        requisitos: creado.product_requirements.map(
          (requirement) => requirement.requirement_name
        )
      },
      null,
      req,
      true
    );

    res.status(201).json(
      serializeData({
        ok: true,
        producto: {
          ...creado,
          product_requirements: serializeProductRequirements(
            creado.product_requirements
          )
        }
      })
    );
  } catch (error: any) {
    console.error('Error al crear producto:', error);
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo registrar el producto financiero.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/* =========================================================
   ACTUALIZAR PRODUCTO
   PATCH /api/admin/productos/:id
========================================================= */

adminRouter.patch('/productos/:id', async (req: Request, res: Response) => {
  try {
    if (!esIdValido(req.params.id)) {
      return res.status(400).json({ error: 'Identificador de producto no válido.' });
    }

    const id = BigInt(req.params.id);
    const existente = await prisma.financial_products.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            accounts: true,
            loan_applications: true,
            product_applications: true
          }
        }
      }
    });
    if (!existente) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }

    const {
      nombre,
      tipo,
      descripcion,
      montoMinimo,
      montoMaximo,
      tasaInteres,
      plazo,
      requisitos,
      product_requirements
    } = req.body;

    const nombreNuevo = nombre === undefined ? existente.name : String(nombre).trim();
    const descripcionNueva = descripcion === undefined
      ? existente.description
      : String(descripcion).trim();
    if (nombreNuevo.length < 3 || nombreNuevo.length > 160) {
      return res.status(400).json({
        error: 'El nombre del producto debe tener entre 3 y 160 caracteres.'
      });
    }
    if (
      descripcionNueva !== null &&
      descripcionNueva !== undefined &&
      (descripcionNueva.length < 10 || descripcionNueva.length > 1500)
    ) {
      return res.status(400).json({
        error: 'La descripción debe tener entre 10 y 1500 caracteres.'
      });
    }

    const tiposPermitidos: Record<
      string,
      'DEPOSIT_ACCOUNT' | 'LOAN' | 'INVESTMENT' | 'INSURANCE'
    > = {
      Ahorro: 'DEPOSIT_ACCOUNT',
      Crédito: 'LOAN',
      Credito: 'LOAN',
      Servicios: 'INSURANCE',
      Inversión: 'INVESTMENT',
      Inversion: 'INVESTMENT'
    };
    const tipoSolicitado = tipo === undefined
      ? existente.product_type
      : tiposPermitidos[String(tipo).trim()];
    if (!tipoSolicitado) {
      return res.status(400).json({ error: 'Tipo de producto no válido.' });
    }

    const minimo = montoMinimo === undefined
      ? Number(existente.minimum_amount || 0)
      : numeroValido(montoMinimo);
    const maximo = montoMaximo === undefined
      ? Number(existente.maximum_amount || 0)
      : numeroValido(montoMaximo);
    const tasa = tasaInteres === undefined
      ? Number(existente.default_annual_rate || 0) * 100
      : numeroValido(tasaInteres);
    if (
      minimo === null || maximo === null || tasa === null ||
      minimo < 0 || minimo > maximo || maximo < 0 ||
      tasa < 0 || tasa > 100
    ) {
      return res.status(400).json({
        error: 'Verifica los montos mínimo/máximo y la tasa anual del producto.'
      });
    }

    const plazoMap: Record<string, number> = {
      Mensual: 30,
      Semestral: 180,
      Anual: 365,
      Variable: 720
    };
    const termDays = plazo === undefined
      ? existente.maximum_term_days
      : plazoMap[String(plazo).trim()];
    if (termDays === undefined || termDays === null) {
      return res.status(400).json({ error: 'Plazo de producto no válido.' });
    }

    const productUsed =
      existente._count.accounts > 0 ||
      existente._count.loan_applications > 0 ||
      existente._count.product_applications > 0;
    if (productUsed && tipoSolicitado !== existente.product_type) {
      return res.status(409).json({
        error: 'No se puede cambiar el tipo de un producto que ya tiene operaciones asociadas.'
      });
    }

    let requirementNames: string[] | undefined;
    if (product_requirements !== undefined || requisitos !== undefined) {
      try {
        requirementNames = parseProductRequirements(
          product_requirements ?? requisitos,
          tipoSolicitado
        );
      } catch (error) {
        return res.status(400).json({
          error: error instanceof Error ? error.message : 'Los requisitos no son válidos.'
        });
      }
    }

    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['ADMIN']
    });
    const actualizado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      await tx.financial_products.update({
        where: { id },
        data: {
          name: nombreNuevo,
          product_type: tipoSolicitado,
          description: descripcionNueva,
          minimum_amount: minimo,
          maximum_amount: maximo,
          default_annual_rate: Number((tasa / 100).toFixed(6)),
          maximum_term_days: termDays
        }
      });
      if (requirementNames) {
        await persistProductRequirements(tx, id, requirementNames);
      }
      return tx.financial_products.findUniqueOrThrow({
        where: { id },
        include: { product_requirements: true }
      });
    });

    await registrarAuditoriaAdmin(
      'financial_products',
      id.toString(),
      'UPDATE',
      {
        name: actualizado.name,
        product_type: actualizado.product_type,
        product_requirements: actualizado.product_requirements.map(
          (requirement) => requirement.requirement_name
        )
      },
      { name: existente.name, product_type: existente.product_type },
      req,
      true
    );

    res.json(serializeData({
      ok: true,
      producto: {
        ...actualizado,
        product_requirements: serializeProductRequirements(
          actualizado.product_requirements
        )
      }
    }));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo actualizar el producto financiero.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/* =========================================================
   ESTADO DE PRODUCTO
   PATCH /api/admin/productos/:id/estado
========================================================= */

adminRouter.patch(
  '/productos/:id/estado',
  async (req: Request, res: Response) => {
    try {
      if (!esIdValido(req.params.id)) {
        return res.status(400).json({
          error: 'Identificador de producto no válido.'
        });
      }

      const id = BigInt(req.params.id);

      const prod = await prisma.financial_products.findUnique({
        where: { id }
      });

      if (!prod) {
        return res.status(404).json({
          error: 'Producto no encontrado.'
        });
      }

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN']
      });

      const actualizado = await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);
        return tx.financial_products.update({
          where: { id },
          data: { is_active: !prod.is_active }
        });
      });

      await registrarAuditoriaAdmin(
        'financial_products',
        id.toString(),
        'UPDATE',
        { name: actualizado.name, is_active: actualizado.is_active },
        { name: prod.name, is_active: prod.is_active },
        req,
        true
      );

      res.json(
        serializeData({
          ok: true,
          id: actualizado.id.toString(),
          estado: actualizado.is_active ? 'Activo' : 'Inactivo'
        })
      );
    } catch (error: any) {
      console.error('Error al cambiar estado del producto:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo cambiar el estado del producto.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   CATÁLOGOS
   GET /api/admin/catalogos
========================================================= */

adminRouter.get('/catalogos', async (_req: Request, res: Response) => {
  try {
    const [items, temporadas, totalProductosFinancieros] =
      await Promise.all([
        prisma.loyalty_catalog_items.findMany({
          include: {
            catalog_seasons: true,
            suppliers: true
          },
          orderBy: { id: 'desc' }
        }),

        prisma.catalog_seasons.findMany({
          include: {
            loyalty_catalog_items: true
          },
          orderBy: { starts_on: 'desc' }
        }),

        prisma.financial_products.count({
          where: { is_active: true }
        })
      ]);

    const catalogosMapeados = items.map((item) => ({
      id: item.id.toString(),
      codigo: item.code,
      nombre: item.name,
      descripcion:
        item.description ||
        'Recompensa oficial del programa de lealtad BANUAT.',
      puntos: Number(item.points_cost),
      equivalenteMxn: Number(item.points_cost) / 100,
      stock: item.stock_quantity,
      temporada: item.catalog_seasons?.name || 'Permanente',
      proveedor: item.suppliers?.name || 'Proveedor Oficial BANUAT',
      estado: item.is_active ? 'Activo' : 'Inactivo'
    }));

    const temporadasMapeadas = temporadas.map((t) => ({
      id: t.id.toString(),
      nombre: t.name,
      inicio: t.starts_on.toISOString().split('T')[0],
      fin: t.ends_on.toISOString().split('T')[0],
      totalArticulos: t.loyalty_catalog_items.length,
      estado: t.is_active ? 'Activa' : 'Inactiva'
    }));

    const disponibilidadActual = await getAreaAvailability();
    const areasActivas = Object.values(disponibilidadActual).filter(
      Boolean
    ).length;

    res.json(
      serializeData({
        indicadores: {
          catalogosRegistrados: catalogosMapeados.length,
          temporadasActivas: temporadasMapeadas.filter(
            (t) => t.estado === 'Activa'
          ).length,
          productosDisponibles:
            totalProductosFinancieros + catalogosMapeados.length,
          areasConfiguradas: areasActivas
        },
        catalogos: catalogosMapeados,
        temporadas: temporadasMapeadas,
        disponibilidad: disponibilidadActual
      })
    );
  } catch (error: any) {
    console.error('Error al consultar catálogos:', error);
    const clean = sanitizeErrorMessage(
      error,
      'No se pudieron consultar los catálogos.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/* =========================================================
   CREAR ARTÍCULO DE CATÁLOGO
   POST /api/admin/catalogos/item
========================================================= */

adminRouter.post(
  '/catalogos/item',
  async (req: Request, res: Response) => {
    try {
      const { nombre, descripcion, puntos, stock, temporadaId } = req.body;

      if (!nombre || !String(nombre).trim()) {
        return res.status(400).json({
          error: 'El nombre del catálogo/artículo es obligatorio.'
        });
      }

      const puntosNumero = numeroValido(puntos);
      const stockNumero = numeroValido(stock);

      if (
        puntosNumero !== null &&
        (!Number.isInteger(puntosNumero) || puntosNumero < 0)
      ) {
        return res.status(400).json({
          error: 'Los puntos deben ser un entero igual o mayor a cero.'
        });
      }

      if (
        stockNumero !== null &&
        (!Number.isInteger(stockNumero) || stockNumero < 0)
      ) {
        return res.status(400).json({
          error: 'El stock debe ser un entero igual o mayor a cero.'
        });
      }

      let season = null;

      if (temporadaId) {
        if (!esIdValido(String(temporadaId))) {
          return res.status(400).json({
            error: 'Identificador de temporada no válido.'
          });
        }

        season = await prisma.catalog_seasons.findUnique({
          where: { id: BigInt(temporadaId) }
        });

        if (!season) {
          return res.status(404).json({
            error: 'La temporada indicada no existe.'
          });
        }
      } else {
        season = await prisma.catalog_seasons.findFirst({
          where: { is_active: true }
        });
      }

      const supplier = await prisma.suppliers.findFirst({
        where: { is_active: true }
      });

      const code = await generarCodigoUnico('CAT', 'catalogo');

      const nuevo = await prisma.loyalty_catalog_items.create({
        data: {
          code,
          name: String(nombre).trim(),
          description: descripcion
            ? String(descripcion).trim()
            : 'Catálogo institucional BANUAT',
          points_cost: BigInt(puntosNumero ?? 2500),
          stock_quantity: stockNumero ?? 25,
          season_id: season?.id ?? null,
          supplier_id: supplier?.id ?? null,
          is_active: true
        }
      });

      await registrarAuditoriaAdmin(
        'loyalty_catalog_items',
        nuevo.id.toString(),
        'INSERT',
        {
          code,
          name: nuevo.name,
          points_cost: Number(nuevo.points_cost),
          stock_quantity: nuevo.stock_quantity
        },
        null,
        req
      );

      res.status(201).json(
        serializeData({
          ok: true,
          item: nuevo
        })
      );
    } catch (error: any) {
      console.error('Error al crear artículo de catálogo:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo crear el artículo de catálogo.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   CREAR TEMPORADA
   POST /api/admin/catalogos/temporada
========================================================= */

adminRouter.post(
  '/catalogos/temporada',
  async (req: Request, res: Response) => {
    try {
      const { nombre, fechaInicio, fechaFin, activa } = req.body;

      const nombreTrim = String(nombre || '').trim();
      if (
        !nombreTrim ||
        nombreTrim.length < 3 ||
        nombreTrim.length > 120 ||
        !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{3,}/.test(nombreTrim) ||
        !fechaInicio ||
        !fechaFin
      ) {
        return res.status(400).json({
          error:
            'Nombre descriptivo válido (3 a 120 caracteres), fecha de inicio y fecha de fin son obligatorios.'
        });
      }

      const inicio = fechaValida(fechaInicio);
      const fin = fechaValida(fechaFin);

      if (!inicio || !fin) {
        return res.status(400).json({
          error:
            'Las fechas de la temporada deben tener formato AAAA-MM-DD con año válido entre 2000 y 2100.'
        });
      }

      if (fin < inicio) {
        return res.status(400).json({
          error: 'La fecha de fin no puede ser anterior a la fecha de inicio.'
        });
      }

      const creada = await prisma.catalog_seasons.create({
        data: {
          name: nombreTrim,
          starts_on: inicio,
          ends_on: fin,
          is_active: activa !== false
        }
      });

      await registrarAuditoriaAdmin(
        'catalog_seasons',
        creada.id.toString(),
        'INSERT',
        {
          name: creada.name,
          starts_on: fechaInicio,
          ends_on: fechaFin,
          is_active: creada.is_active
        },
        null,
        req
      );

      res.status(201).json(
        serializeData({
          ok: true,
          temporada: creada
        })
      );
    } catch (error: any) {
      console.error('Error al crear temporada:', error);

      if (error.code === 'P2002') {
        return res.status(409).json({
          error: 'Ya existe una temporada con ese nombre.'
        });
      }

      const clean = sanitizeErrorMessage(
        error,
        'No se pudo crear la temporada de catálogo.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   DISPONIBILIDAD DE CATÁLOGOS (PERSISTENTE EN MYSQL)
   PATCH /api/admin/catalogos/disponibilidad
========================================================= */

adminRouter.patch(
  '/catalogos/disponibilidad',
  async (req: Request, res: Response) => {
    try {
      const { area, habilitado } = req.body;
      const areasValidas = [
        'Recepción',
        'Escritorio',
        'Clientes',
        'Supervisor'
      ] as const;

      const areaNormalizada =
        area === 'Recepcion' ? 'Recepción' : String(area || '');

      if (!areasValidas.includes(areaNormalizada as any)) {
        return res.status(400).json({
          error:
            'Área de catálogo no válida. Utiliza Recepción, Escritorio, Clientes o Supervisor.'
        });
      }

      if (typeof habilitado !== 'boolean') {
        return res.status(400).json({
          error: 'El campo habilitado debe ser booleano (true o false).'
        });
      }

      const { anterior, actual } = await saveSystemConfig((prev) => ({
        ...prev,
        disponibilidadCatalogos: {
          ...prev.disponibilidadCatalogos,
          [areaNormalizada]: habilitado
        }
      }));

      await registrarAuditoriaAdmin(
        'catalog_availability',
        areaNormalizada,
        'UPDATE',
        actual.disponibilidadCatalogos,
        anterior.disponibilidadCatalogos,
        req
      );

      res.json({
        ok: true,
        persistidoEnBD: true,
        disponibilidad: actual.disponibilidadCatalogos
      });
    } catch (error: any) {
      console.error('Error al cambiar disponibilidad:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo actualizar la disponibilidad del catálogo.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   PROMOCIONES
   GET /api/admin/promociones
========================================================= */

adminRouter.get(
  '/promociones',
  async (_req: Request, res: Response) => {
    try {
      const promociones = await prisma.promotions.findMany({
        orderBy: { starts_at: 'desc' }
      });

      const lista = promociones.map((p) => {
        let estadoUI:
          | 'activa'
          | 'programada'
          | 'finalizada' = 'activa';

        if (p.status === 'DRAFT') {
          estadoUI = 'programada';
        } else if (
          p.status === 'ENDED' ||
          p.status === 'CANCELLED'
        ) {
          estadoUI = 'finalizada';
        }

        return {
          id: p.id.toString(),
          nombre: p.title,
          descripcion: p.message,
          inicio: p.starts_at.toISOString().split('T')[0],
          fin: p.ends_at.toISOString().split('T')[0],
          estado: estadoUI,
          statusRaw: p.status
        };
      });

      res.json(
        serializeData({
          indicadores: {
            total: lista.length,
            activas: lista.filter(
              (p) => p.estado === 'activa'
            ).length,
            programadas: lista.filter(
              (p) => p.estado === 'programada'
            ).length,
            finalizadas: lista.filter(
              (p) => p.estado === 'finalizada'
            ).length,
            beneficiosDisponibles: lista.filter(
              (p) =>
                p.estado === 'activa' ||
                p.estado === 'programada'
            ).length
          },
          promociones: lista
        })
      );
    } catch (error: any) {
      console.error('Error al consultar promociones:', error);
      res.status(500).json({ error: error.message });
    }
  }
);

/* =========================================================
   CREAR PROMOCIÓN
   POST /api/admin/promociones
========================================================= */

adminRouter.post(
  '/promociones',
  async (req: Request, res: Response) => {
    try {
      const {
        nombre,
        tipo,
        descripcion,
        productoRelacionado,
        valorBeneficio,
        requisitos,
        fechaInicio,
        fechaFin,
        estadoInicial
      } = req.body;

      const nombreTrim = String(nombre ?? '').trim();
      const descripcionTrim = String(descripcion ?? '').trim();

      if (!nombreTrim || !descripcionTrim) {
        return res.status(400).json({
          error: 'Nombre y descripción de la promoción son obligatorios.'
        });
      }

      if (
        nombreTrim.length < 3 ||
        nombreTrim.length > 180 ||
        !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{3,}/.test(nombreTrim)
      ) {
        return res.status(400).json({
          error:
            'El nombre de la promoción debe tener entre 3 y 180 caracteres e incluir palabras válidas (no solo números o símbolos).'
        });
      }

      if (
        descripcionTrim.length < 5 ||
        descripcionTrim.length > 1500 ||
        !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{3,}/.test(descripcionTrim)
      ) {
        return res.status(400).json({
          error:
            'La descripción de la promoción debe contener entre 5 y 1500 caracteres con texto descriptivo válido.'
        });
      }

      if (
        valorBeneficio !== undefined &&
        valorBeneficio !== null &&
        String(valorBeneficio).trim() !== ''
      ) {
        const numBeneficio = Number(valorBeneficio);
        if (
          !Number.isFinite(numBeneficio) ||
          numBeneficio < 0 ||
          numBeneficio > 999999999
        ) {
          return res.status(400).json({
            error:
              'El valor del beneficio debe ser un número positivo válido.'
          });
        }
      }

      const tieneFechaInicio =
        fechaInicio !== undefined &&
        fechaInicio !== null &&
        String(fechaInicio).trim() !== '';
      const tieneFechaFin =
        fechaFin !== undefined &&
        fechaFin !== null &&
        String(fechaFin).trim() !== '';

      const startsAt = tieneFechaInicio
        ? fechaValida(fechaInicio)
        : new Date();

      const endsAt = tieneFechaFin
        ? fechaValida(fechaFin)
        : new Date(
            (startsAt ? startsAt.getTime() : Date.now()) + 30 * 86400000
          );

      if (!startsAt || !endsAt) {
        return res.status(400).json({
          error:
            'Las fechas de la promoción no son válidas. Utiliza formato AAAA-MM-DD con año entre 2000 y 2100.'
        });
      }

      if (endsAt < startsAt) {
        return res.status(400).json({
          error: 'La fecha de fin no puede ser anterior a la fecha de inicio.'
        });
      }

      const detallesExtra = [
        descripcionTrim,
        tipo ? `Tipo: ${String(tipo).trim()}` : null,
        productoRelacionado
          ? `Aplica en: ${String(productoRelacionado).trim()}`
          : null,
        valorBeneficio !== undefined &&
        valorBeneficio !== null &&
        String(valorBeneficio).trim() !== ''
          ? `Beneficio: ${String(valorBeneficio).trim()}`
          : null,
        requisitos ? `Requisitos: ${String(requisitos).trim()}` : null
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 2000);

      const status =
        estadoInicial === 'activa' ? 'ACTIVE' : 'DRAFT';

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN', 'SUPERVISOR']
      });

      const { creada, notificacionesEnviadas } = await prisma.$transaction(
        async (tx) => {
          await setMysqlSessionActor(tx, actorId);

          const promo = await tx.promotions.create({
            data: {
              title: nombreTrim,
              message: detallesExtra,
              starts_at: startsAt,
              ends_at: endsAt,
              created_by_user_id: actorId,
              status
            }
          });

          let enviadas = 0;
          if (status === 'ACTIVE') {
            enviadas = await notificarClientesPromocionActiva(tx, promo);
          }

          return { creada: promo, notificacionesEnviadas: enviadas };
        }
      );

      await registrarAuditoriaAdmin(
        'promotions',
        creada.id.toString(),
        'INSERT',
        {
          title: creada.title,
          status: creada.status,
          starts_at: creada.starts_at.toISOString(),
          ends_at: creada.ends_at.toISOString(),
          notificacionesEnviadas
        },
        null,
        req,
        true
      );

      res.status(201).json(
        serializeData({
          ok: true,
          promocion: creada,
          notificacionesEnviadas
        })
      );
    } catch (error: any) {
      console.error('Error al crear promoción:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo registrar la promoción.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   ESTADO DE PROMOCIÓN
   PATCH /api/admin/promociones/:id/estado
========================================================= */

adminRouter.patch(
  '/promociones/:id/estado',
  async (req: Request, res: Response) => {
    try {
      if (!esIdValido(req.params.id)) {
        return res.status(400).json({
          error: 'Identificador de promoción no válido.'
        });
      }

      const id = BigInt(req.params.id);

      const promo = await prisma.promotions.findUnique({
        where: { id }
      });

      if (!promo) {
        return res.status(404).json({
          error: 'Promoción no encontrada.'
        });
      }

      const nuevoStatus =
        promo.status === 'ACTIVE' ? 'ENDED' : 'ACTIVE';

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN', 'SUPERVISOR']
      });

      const { actualizada, notificacionesEnviadas } =
        await prisma.$transaction(async (tx) => {
          await setMysqlSessionActor(tx, actorId);

          const updated = await tx.promotions.update({
            where: { id },
            data: { status: nuevoStatus }
          });

          let enviadas = 0;
          if (nuevoStatus === 'ACTIVE') {
            enviadas = await notificarClientesPromocionActiva(tx, updated);
          }

          return { actualizada: updated, notificacionesEnviadas: enviadas };
        });

      await registrarAuditoriaAdmin(
        'promotions',
        id.toString(),
        'UPDATE',
        {
          title: actualizada.title,
          status: nuevoStatus,
          notificacionesEnviadas
        },
        {
          title: promo.title,
          status: promo.status
        },
        req,
        true
      );

      res.json(
        serializeData({
          ok: true,
          promocion: actualizada,
          notificacionesEnviadas
        })
      );
    } catch (error: any) {
      console.error('Error al cambiar estado de promoción:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo actualizar el estado de la promoción.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   REPORTES
   GET /api/admin/reportes
========================================================= */

adminRouter.get('/reportes', async (req: Request, res: Response) => {
  try {
    const { fechaInicio, fechaFin } = req.query;

    const dateFilter: {
      gte?: Date;
      lte?: Date;
    } = {};

    if (fechaInicio) {
      const inicio = fechaValida(
        `${String(fechaInicio)}T00:00:00`
      );

      if (!inicio) {
        return res.status(400).json({
          error: 'La fecha de inicio no es válida.'
        });
      }

      dateFilter.gte = inicio;
    }

    if (fechaFin) {
      const fin = fechaValida(
        `${String(fechaFin)}T23:59:59.999`
      );

      if (!fin) {
        return res.status(400).json({
          error: 'La fecha de fin no es válida.'
        });
      }

      dateFilter.lte = fin;
    }

    if (
      dateFilter.gte &&
      dateFilter.lte &&
      dateFilter.gte > dateFilter.lte
    ) {
      return res.status(400).json({
        error: 'El rango de fechas no es válido.'
      });
    }

    const hasDate = Object.keys(dateFilter).length > 0;

    const [
      clientes,
      prestamos,
      solicitudesProducto,
      transacciones,
      empleados,
      usuariosSistema,
      bitacoraLogs
    ] = await Promise.all([
      prisma.customers.findMany({
        where: hasDate
          ? { created_at: dateFilter }
          : undefined,
        include: {
          accounts: true,
          customer_income_records: {
            orderBy: { created_at: 'desc' },
            take: 1
          }
        },
        orderBy: { created_at: 'desc' }
      }),

      prisma.loan_applications.findMany({
        where: hasDate
          ? { created_at: dateFilter }
          : undefined,
        include: {
          customers: true,
          financial_products: true,
          loan_approvals: true
        },
        orderBy: { created_at: 'desc' }
      }),

      prisma.product_applications.findMany({
        where: hasDate
          ? { submitted_at: dateFilter }
          : undefined,
        include: {
          customers: true,
          financial_products: true
        },
        orderBy: { submitted_at: 'desc' }
      }),

      prisma.financial_transactions.findMany({
        where: hasDate
          ? { created_at: dateFilter }
          : undefined,
        include: { customers: true },
        orderBy: { created_at: 'desc' }
      }),

      prisma.employees.findMany({
        include: {
          branches: true,
          app_users: {
            include: {
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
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
        where: hasDate
          ? { occurred_at: dateFilter }
          : undefined,
        orderBy: { occurred_at: 'desc' },
        take: 200
      })
    ]);

    const mapaActores = new Map<
      string,
      { nombre: string; puesto: string; rol: string; correo: string }
    >();

    for (const u of usuariosSistema) {
      const rolCode =
        u.app_user_roles_app_user_roles_user_idToapp_users?.[0]?.roles?.code ||
        null;
      if (u.employees) {
        const meta = normalizeWorkerRoleMeta(rolCode, u.employees.job_title);
        mapaActores.set(u.id.toString(), {
          nombre: nombreCompleto(
            u.employees.first_name,
            u.employees.paternal_surname,
            u.employees.maternal_surname
          ),
          puesto: meta.puestoLabel,
          rol: meta.canonicalRoleCode,
          correo: u.email || u.username
        });
      } else if (u.customers) {
        mapaActores.set(u.id.toString(), {
          nombre: nombreCompleto(
            u.customers.first_name,
            u.customers.paternal_surname,
            u.customers.maternal_surname
          ),
          puesto: 'Socio',
          rol: 'CUSTOMER',
          correo: u.email || u.username
        });
      } else {
        mapaActores.set(u.id.toString(), {
          nombre: u.username,
          puesto: rolCode || 'Sistema',
          rol: rolCode || 'SYSTEM',
          correo: u.email || u.username
        });
      }
    }

    const obtenerInfoActor = (
      userId?: bigint | null,
      fallbackLabel = 'Sistema Automático BANUAT'
    ) => {
      if (!userId) {
        return {
          actorId: null,
          nombre: fallbackLabel,
          puesto: 'Sistema'
        };
      }
      const info = mapaActores.get(userId.toString());
      return {
        actorId: userId.toString(),
        nombre: info ? info.nombre : `Usuario #${userId.toString()}`,
        puesto: info ? info.puesto : 'Operativo'
      };
    };

    // Índice de último cambio/actor registrado en audit_logs por entidad:pk
    const ultimoAuditPorEntidad = new Map<
      string,
      (typeof bitacoraLogs)[number]
    >();
    const conteoCambiosPorUsuario = new Map<string, number>();

    for (const log of bitacoraLogs) {
      const clave = `${log.entity_name}:${log.entity_pk}`;
      const actual = ultimoAuditPorEntidad.get(clave);
      if (!actual || (!actual.actor_user_id && log.actor_user_id)) {
        ultimoAuditPorEntidad.set(clave, log);
      }
      if (log.actor_user_id) {
        const uid = log.actor_user_id.toString();
        conteoCambiosPorUsuario.set(
          uid,
          (conteoCambiosPorUsuario.get(uid) || 0) + 1
        );
      }
    }

    const depositos = transacciones.filter(
      (t) => t.transaction_type === 'ACCOUNT_DEPOSIT'
    );

    const retiros = transacciones.filter(
      (t) =>
        t.transaction_type === 'ACCOUNT_WITHDRAWAL' ||
        t.transaction_type === 'LOAN_DISBURSEMENT'
    );

    const pagos = transacciones.filter(
      (t) => t.transaction_type === 'LOAN_PAYMENT'
    );

    const importeTotalCaja = transacciones.reduce(
      (acc, t) => acc + Number(t.amount || 0),
      0
    );

    const categoriaDeEmpleado = (e: any) => {
      const rol =
        e.app_users
          ?.app_user_roles_app_user_roles_user_idToapp_users?.[0]
          ?.roles?.code;
      return normalizeWorkerRoleMeta(rol, e.job_title).categoriaPuesto;
    };

    const supervisoresCount = empleados.filter(
      (e) => categoriaDeEmpleado(e) === 'Supervisor'
    ).length;

    const escritorioCount = empleados.filter(
      (e) => categoriaDeEmpleado(e) === 'Escritorio'
    ).length;

    const cajerosCount = empleados.filter(
      (e) => categoriaDeEmpleado(e) === 'Cajero'
    ).length;

    const recepcionCount = empleados.filter(
      (e) => categoriaDeEmpleado(e) === 'Recepción'
    ).length;

    const bitacoraCambios = bitacoraLogs.slice(0, 40).map((l) => {
      const actorInfo = obtenerInfoActor(l.actor_user_id);
      const desc = describirAuditoria(
        l.entity_name,
        l.action,
        l.entity_pk,
        l.new_data
      );
      return {
        id: l.id.toString(),
        entidad: nombresEntidades[l.entity_name] || l.entity_name,
        area: ({
          customers: 'Clientes',
          accounts: 'Cuentas',
          loan_applications: 'Préstamos',
          loans: 'Préstamos',
          product_applications: 'Productos',
          financial_products: 'Productos',
          financial_transactions: 'Caja',
          collection_cases: 'Cobranza',
          loyalty_catalog_items: 'Lealtad',
          catalog_seasons: 'Catálogos',
          employees: 'Personal',
          customer_notifications: 'Dudas'
        } as Record<string, string>)[l.entity_name] || 'Administración',
        entityNameRaw: l.entity_name,
        registroId: l.entity_pk,
        accion: l.action,
        descripcion: desc.titulo,
        realizadoPor: actorInfo.nombre,
        puestoActor: actorInfo.puesto,
        actorUserId: actorInfo.actorId,
        fecha: l.occurred_at.toISOString().split('T')[0],
        fechaHora: l.occurred_at.toLocaleString('es-MX')
      };
    });

    res.json(
      serializeData({
        resumenGeneral: {
          clientesRegistrados: clientes.length,
          prestamosGestionados: prestamos.length,
          movimientosCaja: transacciones.length,
          personalRegistrado: empleados.length,
          eventosAuditados: bitacoraLogs.length
        },

        bitacoraCambios,

        clientes: {
          total: clientes.length,

          nuevos: clientes.filter(
            (c) => c.status === 'ACTIVE'
          ).length,

          pendientes: clientes.filter(
            (c) => c.status === 'PENDING'
          ).length,

          registros: clientes.slice(0, 20).map((c) => {
            const logCliente = ultimoAuditPorEntidad.get(
              `customers:${c.id.toString()}`
            );
            const creadorId =
              logCliente?.actor_user_id ||
              c.accounts[0]?.created_by_user_id ||
              c.customer_income_records[0]?.created_by ||
              null;
            const actorInfo = obtenerInfoActor(
              creadorId,
              'Registro institucional'
            );
            const cuentasNoCerradas = c.accounts.filter(
              (a) => a.status !== 'CLOSED'
            );
            const todasBloqueadas =
              cuentasNoCerradas.length > 0 &&
              cuentasNoCerradas.every((a) => a.status === 'BLOCKED');

            return {
              id: c.id.toString(),
              codigo:
                c.customer_number ||
                `CTE-${String(c.id).padStart(4, '0')}`,
              nombre: nombreCompleto(
                c.first_name,
                c.paternal_surname
              ),
              rfc: c.rfc || 'S/R',
              cuenta: c.accounts[0]?.account_number || 'En trámite',
              estado: estadoClienteUI(
                c.status,
                c.accounts.length > 0,
                todasBloqueadas
              ),
              realizadoPor: actorInfo.nombre,
              puestoActor: actorInfo.puesto,
              actorUserId: actorInfo.actorId,
              ultimaAccion: logCliente?.action || 'INSERT',
              fecha: c.created_at.toISOString().split('T')[0]
            };
          })
        },

        prestamos: {
          recibidas: prestamos.length,

          autorizados: prestamos.filter(
            (p) => p.status === 'APPROVED'
          ).length,

          desembolsados: prestamos.filter(
            (p) => p.status === 'DISBURSED'
          ).length,

          rechazados: prestamos.filter(
            (p) => p.status === 'REJECTED'
          ).length,

          pendientes: prestamos.filter(
            (p) =>
              p.status === 'SUBMITTED' ||
              p.status === 'UNDER_REVIEW'
          ).length,

          registros: prestamos.slice(0, 20).map((p) => {
            const aprobacion = p.loan_approvals || null;
            const logPrestamo = ultimoAuditPorEntidad.get(
              `loan_applications:${p.id.toString()}`
            );
            const ejecutivoInfo = obtenerInfoActor(
              p.assigned_executive_user_id,
              'Ejecutivo de Escritorio'
            );
            const supervisorInfo = aprobacion?.supervisor_user_id
              ? obtenerInfoActor(aprobacion.supervisor_user_id)
              : logPrestamo?.actor_user_id
              ? obtenerInfoActor(logPrestamo.actor_user_id)
              : null;

            const actorPrincipal = supervisorInfo || ejecutivoInfo;
            const estadoLabel: Record<string, string> = {
              SUBMITTED: 'Pendiente',
              UNDER_REVIEW: 'En revisión',
              APPROVED: 'Aprobado - Pendiente de desembolso',
              DISBURSED: 'Desembolsado',
              REJECTED: 'Rechazado'
            };

            return {
              id: p.id.toString(),
              folio: `SOL-${String(p.id).padStart(4, '0')}`,
              cliente: p.customers
                ? nombreCompleto(
                    p.customers.first_name,
                    p.customers.paternal_surname
                  )
                : 'Socio',
              producto:
                p.financial_products?.name || 'Préstamo Personal',
              monto: Number(p.requested_amount),
              estado: estadoLabel[p.status] || p.status,
              estadoRaw: p.status,
              ejecutivo: ejecutivoInfo.nombre,
              autorizadoPor: supervisorInfo ? supervisorInfo.nombre : null,
              realizadoPor: actorPrincipal.nombre,
              puestoActor: actorPrincipal.puesto,
              actorUserId: actorPrincipal.actorId,
              fecha: p.created_at.toISOString().split('T')[0]
            };
          })
        },

        solicitudesProducto: {
          total: solicitudesProducto.length,
          pendientes: solicitudesProducto.filter(
            (application) =>
              application.status === 'SUBMITTED' ||
              application.status === 'IN_REVIEW'
          ).length,
          registros: solicitudesProducto.slice(0, 20).map((application) => {
            const actorInfo = obtenerInfoActor(
              application.handled_by_user_id,
              'Solicitud de socio'
            );
            const estadoLabel: Record<string, string> = {
              SUBMITTED: 'Pendiente',
              IN_REVIEW: 'En revisión',
              APPROVED: 'Aprobado - Pendiente de desembolso',
              DISBURSED: 'Desembolsado',
              REJECTED: 'Rechazado',
              CANCELLED: 'Cancelado'
            };
            return {
              id: application.id.toString(),
              folio: `PRO-${String(application.id).padStart(4, '0')}`,
              cliente: nombreCompleto(
                application.customers.first_name,
                application.customers.paternal_surname
              ),
              producto: application.financial_products.name,
              monto: application.requested_amount
                ? Number(application.requested_amount)
                : null,
              estado: estadoLabel[application.status] || application.status,
              estadoRaw: application.status,
              realizadoPor: actorInfo.nombre,
              puestoActor: actorInfo.puesto,
              fecha: application.submitted_at.toISOString().split('T')[0]
            };
          })
        },

        caja: {
          depositos: depositos.length,
          retiros: retiros.length,
          pagos: pagos.length,
          importeTotal: importeTotalCaja,

          registros: transacciones.slice(0, 20).map((t) => {
            const logTx = ultimoAuditPorEntidad.get(
              `financial_transactions:${t.id.toString()}`
            );
            const cajeroInfo = obtenerInfoActor(
              t.processed_by_user_id || logTx?.actor_user_id || null,
              'Cajero de Ventanilla'
            );

            return {
              id: t.id.toString(),
              folio: t.receipt_number,
              cliente: t.customers
                ? nombreCompleto(
                    t.customers.first_name,
                    t.customers.paternal_surname
                  )
                : 'Ventanilla',
              tipo: describirTransaccion(t.transaction_type),
              tipoRaw: t.transaction_type,
              monto: Number(t.amount),
              realizadoPor: cajeroInfo.nombre,
              puestoActor: cajeroInfo.puesto,
              actorUserId: cajeroInfo.actorId,
              fecha: t.created_at.toISOString().split('T')[0]
            };
          })
        },

        personal: {
          supervisores: supervisoresCount,
          escritorio: escritorioCount,
          cajeros: cajerosCount,
          recepcion: recepcionCount,

          registros: empleados.map((e) => {
            const uid = e.app_users?.id?.toString() || null;
            const rolCode =
              e.app_users
                ?.app_user_roles_app_user_roles_user_idToapp_users?.[0]
                ?.roles?.code;
            const roleMeta = normalizeWorkerRoleMeta(rolCode, e.job_title);

            const opsCaja = uid
              ? transacciones.filter(
                  (t) => t.processed_by_user_id?.toString() === uid
                ).length
              : 0;
            const opsSolicitudes = uid
              ? prestamos.filter(
                  (p) =>
                    p.assigned_executive_user_id?.toString() === uid ||
                    p.loan_approvals?.supervisor_user_id?.toString() === uid
                ).length
              : 0;
            const cambiosAuditados = uid
              ? conteoCambiosPorUsuario.get(uid) || 0
              : 0;

            return {
              id: e.id.toString(),
              numero: e.employee_number,
              nombre: nombreCompleto(
                e.first_name,
                e.paternal_surname,
                e.maternal_surname
              ),
              puesto: roleMeta.puestoLabel,
              rolCodigo: roleMeta.canonicalRoleCode,
              sucursal: e.branches?.name || 'Sucursal Matriz Centro',
              operacionesRealizadas: opsCaja + opsSolicitudes,
              cambiosAuditados,
              estado:
                e.status === 'ACTIVE'
                  ? 'Activo'
                  : 'Suspendido'
            };
          })
        }
      })
    );
  } catch (error: any) {
    console.error('Error al generar reportes:', error);
    const clean = sanitizeErrorMessage(
      error,
      'No se pudieron generar los reportes administrativos.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/* =========================================================
   AUDITORÍA
   GET /api/admin/auditoria
========================================================= */

adminRouter.get('/auditoria', async (_req: Request, res: Response) => {
  try {
    const [logs, usuariosActivos, usuariosMap] = await Promise.all([
      prisma.audit_logs.findMany({
        orderBy: { occurred_at: 'desc' },
        take: 100
      }),

      prisma.app_users.count({
        where: { is_enabled: true }
      }),

      prisma.app_users.findMany({
        select: {
          id: true,
          username: true,
          employees: {
            select: {
              first_name: true,
              paternal_surname: true,
              job_title: true
            }
          },
          customers: {
            select: {
              first_name: true,
              paternal_surname: true
            }
          }
        }
      })
    ]);

    const mapaUsuarios = new Map<string, string>();

    usuariosMap.forEach((u) => {
      const nombre = u.employees
        ? `${nombreCompleto(
            u.employees.first_name,
            u.employees.paternal_surname
          )} (${u.employees.job_title || 'Empleado'})`
        : u.customers
        ? `${nombreCompleto(
            u.customers.first_name,
            u.customers.paternal_surname
          )} (Socio)`
        : u.username;

      mapaUsuarios.set(u.id.toString(), nombre);
    });

    const actividades = logs.map((l) => {
      const ent = l.entity_name.toLowerCase();

      let modulo:
        | 'Clientes'
        | 'Préstamos'
        | 'Caja'
        | 'Sistema' = 'Sistema';

      if (
        ent.includes('customer') ||
        ent.includes('account')
      ) {
        modulo = 'Clientes';
      } else if (
        ent.includes('loan') ||
        ent.includes('collection')
      ) {
        modulo = 'Préstamos';
      } else if (
        ent.includes('cash') ||
        ent.includes('transaction')
      ) {
        modulo = 'Caja';
      }

      let tipoAccion = 'modificacion';

      if (l.action === 'INSERT') {
        tipoAccion = 'registro';
      } else if (
        l.action === 'AUTHORIZE' ||
        l.action === 'REJECT'
      ) {
        tipoAccion = 'autorizacion';
      } else if (l.action === 'DELETE') {
        tipoAccion = 'eliminacion';
      }

      const usuarioNombre = l.actor_user_id
        ? mapaUsuarios.get(l.actor_user_id.toString()) ||
          `Usuario #${l.actor_user_id.toString()}`
        : 'Sistema Automático BANUAT';

      const descripcion = describirAuditoria(
        l.entity_name,
        l.action,
        l.entity_pk,
        l.new_data
      );

      return {
        id: l.id.toString(),
        usuario: usuarioNombre,
        entidad:
          nombresEntidades[l.entity_name] ||
          'registro administrativo',
        registroId: l.entity_pk,
        accion: descripcion.titulo,
        tipoAccion,
        modulo,
        detalle: descripcion.detalle,
        fechaISO: l.occurred_at.toISOString().split('T')[0],
        fechaHora: l.occurred_at.toLocaleString('es-MX')
      };
    });

    res.json(
      serializeData({
        indicadores: {
          actividadesRegistradas: actividades.length,
          usuariosActivos,
          accionesAdministrativas: actividades.filter(
            (a) => a.modulo === 'Sistema'
          ).length
        },
        actividades
      })
    );
  } catch (error: any) {
    console.error('Error al consultar auditoría:', error);
    res.status(500).json({ error: error.message });
  }
});

/* =========================================================
   CONFIGURACIÓN
   GET /api/admin/configuracion
========================================================= */

adminRouter.get(
  '/configuracion',
  async (_req: Request, res: Response) => {
    try {
      const { branch: sucursal, config } = await getSystemConfig();

      res.json(
        serializeData({
          institucion: {
            id: sucursal?.id ?? null,
            codigo: sucursal?.code || 'SUC-001',
            nombre:
              sucursal?.name || 'Cooperativa Financiera BANUAT',
            nombreComercial: config.nombreComercial,
            correo: config.correoInstitucional,
            telefono: sucursal?.phone || '',
            direccion: sucursal?.address || '',
            descripcion: config.descripcion
          },

          parametros: {
            moneda: config.moneda,
            formatoFecha: config.formatoFecha,
            zonaHoraria: config.zonaHoraria
          },

          seguridad: config.seguridad,
          notificaciones: config.notificaciones,

          preferencias: {
            temaVisual: config.temaVisual,
            organizacionPanel: config.organizacionPanel
          },

          disponibilidadCatalogos: config.disponibilidadCatalogos
        })
      );
    } catch (error: any) {
      console.error('Error al consultar configuración:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo consultar la configuración.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   ACTUALIZAR CONFIGURACIÓN (PERSISTENTE EN MYSQL)
   PUT /api/admin/configuracion
========================================================= */

adminRouter.put(
  '/configuracion',
  async (req: Request, res: Response) => {
    try {
      const {
        institucion,
        parametros,
        notificaciones,
        preferencias,
        seguridad
      } = req.body;

      const { anterior, actual, branchId } = await saveSystemConfig((prev) => ({
        ...prev,
        nombreComercial:
          institucion?.nombreComercial !== undefined
            ? String(institucion.nombreComercial)
            : prev.nombreComercial,
        correoInstitucional:
          institucion?.correo !== undefined
            ? String(institucion.correo)
            : prev.correoInstitucional,
        descripcion:
          institucion?.descripcion !== undefined
            ? String(institucion.descripcion)
            : prev.descripcion,
        moneda:
          parametros?.moneda !== undefined
            ? String(parametros.moneda)
            : prev.moneda,
        formatoFecha:
          parametros?.formatoFecha !== undefined
            ? String(parametros.formatoFecha)
            : prev.formatoFecha,
        zonaHoraria:
          parametros?.zonaHoraria !== undefined
            ? String(parametros.zonaHoraria)
            : prev.zonaHoraria,
        notificaciones: notificaciones
          ? { ...prev.notificaciones, ...notificaciones }
          : prev.notificaciones,
        temaVisual:
          preferencias?.temaVisual !== undefined
            ? String(preferencias.temaVisual)
            : prev.temaVisual,
        organizacionPanel:
          preferencias?.organizacionPanel !== undefined
            ? String(preferencias.organizacionPanel)
            : prev.organizacionPanel,
        seguridad: seguridad
          ? { ...prev.seguridad, ...seguridad }
          : prev.seguridad
      }));

      if (institucion) {
        await prisma.branches.update({
          where: { id: branchId },
          data: {
            ...(institucion.nombre !== undefined
              ? { name: String(institucion.nombre).trim() }
              : {}),
            ...(institucion.telefono !== undefined
              ? { phone: String(institucion.telefono).trim() }
              : {}),
            ...(institucion.direccion !== undefined
              ? { address: String(institucion.direccion).trim() }
              : {})
          }
        });
      }

      await registrarAuditoriaAdmin(
        'system_configuration',
        'GLOBAL',
        'UPDATE',
        actual,
        anterior,
        req
      );

      res.json({
        ok: true,
        persistidoEnBD: true,
        mensaje:
          'Configuración institucional guardada de forma persistente en MySQL.'
      });
    } catch (error: any) {
      console.error('Error al actualizar configuración:', error);
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo actualizar la configuración.'
      );
      res.status(clean.status).json({ error: clean.message });
    }
  }
);

/* =========================================================
   DUDAS
   GET /api/admin/dudas
========================================================= */

adminRouter.get('/dudas', async (req: Request, res: Response) => {
  try {
    const customerIdValue = String(
      req.query.customerId ?? req.headers['x-customer-id'] ?? ''
    ).trim();
    if (customerIdValue && !/^\d+$/.test(customerIdValue)) {
      return res.status(400).json({ error: 'El identificador del cliente no es válido.' });
    }

    const registros = await prisma.customer_notifications.findMany({
      where: {
        notification_type: 'GENERAL',
        title: { startsWith: '[DUDA]' },
        ...(customerIdValue ? { customer_id: BigInt(customerIdValue) } : {})
      },
      include: {
        customers: true
      },
      orderBy: { created_at: 'desc' }
    });

    const consultas = registros.map((r) => {
      const rawTitle = r.title.replace(/^\[DUDA\]/, '');

      const matchCat = rawTitle.match(/^\[([^\]]+)\]/);
      const categoria = matchCat ? matchCat[1] : 'Préstamos';

      const restAfterCat = rawTitle.replace(/^\[[^\]]+\]/, '');
      const matchCli = restAfterCat.match(/^\[([^\]]+)\]/);
      const clienteExtra = matchCli ? matchCli[1] : '';

      const asunto =
        restAfterCat.replace(/^\[[^\]]+\]\s*/, '').trim() ||
        'Consulta general';

      const partesMsg = r.message.split('\n---RESPUESTA---\n');
      const descripcion = partesMsg[0] || r.message;
      const respuesta = partesMsg[1] || '';

      const nombreCliente =
        clienteExtra ||
        (r.customers
          ? nombreCompleto(
              r.customers.first_name,
              r.customers.paternal_surname
            )
          : 'Socio BANUAT');

      return {
        id: Number(r.id),
        cliente: nombreCliente,
        categoria,
        asunto,
        descripcion,
        respuesta,
        fecha: r.created_at.toLocaleDateString('es-MX'),
        estado: respuesta ? 'Atendida' : 'Pendiente'
      };
    });

    res.json(serializeData(consultas));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(error, 'No se pudieron consultar las dudas.');
    res.status(clean.status).json({ error: clean.message });
  }
});

/* =========================================================
   CREAR DUDA
   POST /api/admin/dudas
========================================================= */

adminRouter.post('/dudas', async (req: Request, res: Response) => {
  try {
    const {
      cliente,
      clienteId,
      customerId,
      categoria,
      asunto,
      descripcion
    } = req.body;

    if (!asunto || !descripcion) {
      return res.status(400).json({
        error: 'Asunto y descripción son obligatorios.'
      });
    }

    const identificadorCliente = clienteId ?? customerId ?? cliente;
    if (
      identificadorCliente === undefined ||
      identificadorCliente === null ||
      !String(identificadorCliente).trim()
    ) {
      return res.status(400).json({
        error:
          'Debes indicar el cliente o su número de cliente para registrar la consulta.'
      });
    }

    const nombreCli = String(identificadorCliente).trim();
    const catClean = String(categoria || 'Préstamos').trim();

    let socio = null;
    if (clienteId !== undefined || customerId !== undefined) {
      if (!/^\d+$/.test(nombreCli)) {
        return res.status(400).json({
          error: 'clienteId debe ser un identificador numérico.'
        });
      }
      socio = await prisma.customers.findUnique({
        where: { id: BigInt(nombreCli) }
      });
    }

    // Primero se busca por número exacto de cliente.
    if (!socio) {
      socio = await prisma.customers.findFirst({
        where: {
          customer_number: nombreCli
        }
      });
    }

    // Si no coincide el número, se busca por correo exacto.
    if (!socio && nombreCli.includes('@')) {
      socio = await prisma.customers.findFirst({
        where: {
          email: nombreCli.toLowerCase()
        }
      });
    }

    // No se utiliza una coincidencia parcial de nombre:
    // podría asociar la consulta a otra persona.
    if (!socio) {
      return res.status(404).json({
        error:
          'No se encontró al cliente. Utiliza su número de cliente o correo registrado.'
      });
    }

    const nombreReal = nombreCompleto(
      socio.first_name,
      socio.paternal_surname,
      socio.maternal_surname
    );

    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['ADMIN', 'SUPERVISOR']
    });
    const creado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const notification = await tx.customer_notifications.create({
        data: {
          customer_id: socio.id,
          title: `[DUDA][${catClean}][${nombreReal}] ${String(asunto).trim()}`,
          message: String(descripcion).trim(),
          notification_type: 'GENERAL',
          status: 'QUEUED'
        }
      });
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'customer_notifications',
        entityPk: notification.id,
        action: 'INSERT',
        newData: {
          customer_id: socio.id.toString(),
          title: notification.title,
          status: notification.status
        }
      });
      return notification;
    });

    res.status(201).json(
      serializeData({
        id: Number(creado.id),
        cliente: nombreReal,
        categoria: catClean,
        asunto: String(asunto).trim(),
        descripcion: String(descripcion).trim(),
        respuesta: '',
        fecha: creado.created_at.toLocaleDateString('es-MX'),
        estado: 'Pendiente'
      })
    );
  } catch (error: any) {
    const clean = sanitizeErrorMessage(error, 'No se pudo registrar la duda.');
    res.status(clean.status).json({ error: clean.message });
  }
});

/* =========================================================
   RESPONDER DUDA
   PATCH /api/admin/dudas/:id/responder
========================================================= */

adminRouter.patch(
  '/dudas/:id/responder',
  async (req: Request, res: Response) => {
    try {
      if (!esIdValido(req.params.id)) {
        return res.status(400).json({
          error: 'Identificador de consulta no válido.'
        });
      }

      const id = BigInt(req.params.id);
      const { respuesta } = req.body;

      if (!respuesta || !String(respuesta).trim()) {
        return res.status(400).json({
          error: 'La respuesta no puede estar vacía.'
        });
      }

      const registro = await prisma.customer_notifications.findUnique({
        where: { id }
      });

      if (
        !registro ||
        registro.notification_type !== 'GENERAL' ||
        !registro.title.startsWith('[DUDA]')
      ) {
        return res.status(404).json({
          error: 'Consulta no encontrada.'
        });
      }

      const partesMsg = registro.message.split(
        '\n---RESPUESTA---\n'
      );

      const descripcionOriginal = partesMsg[0] || registro.message;

      const respuestaLimpia = String(respuesta).trim();

      const nuevoMensaje =
        `${descripcionOriginal}\n---RESPUESTA---\n${respuestaLimpia}`;

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['ADMIN', 'SUPERVISOR']
      });
      await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);
        await tx.customer_notifications.update({
          where: { id },
          data: {
            message: nuevoMensaje,
            status: 'SENT',
            sent_at: new Date()
          }
        });
        await writeAuditLog({
          db: tx,
          actorUserId: actorId,
          entityName: 'customer_notifications',
          entityPk: id,
          action: 'UPDATE',
          newData: {
            estado: 'Atendida',
            respuesta: respuestaLimpia
          },
          oldData: { estado: 'Pendiente' }
        });
      });

      res.json({
        ok: true,
        id: Number(id),
        respuesta: respuestaLimpia,
        estado: 'Atendida'
      });
    } catch (error: any) {
      const clean = sanitizeErrorMessage(error, 'No se pudo responder la duda.');
      res.status(clean.status).json({ error: clean.message });
    }
  }
);
