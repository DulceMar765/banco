
import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { PROJECT_PARAMETERS } from '../config/parameters.js';
import { serializeData } from '../utils/serializer.js';
import {
  resolveActorUserId,
  sanitizeErrorMessage,
  setMysqlSessionActor
} from '../utils/systemState.js';

export const prestamosRouter = Router();

function etiquetaEstadoSolicitud(status: string): string {
  const labels: Record<string, string> = {
    DRAFT: 'Borrador',
    SUBMITTED: 'Pendiente',
    UNDER_REVIEW: 'En revisión',
    IN_REVIEW: 'En revisión',
    APPROVED: 'Aprobado - Pendiente de desembolso',
    DISBURSED: 'Desembolsado',
    REJECTED: 'Rechazado',
    CANCELLED: 'Cancelado'
  };
  return labels[status] || status;
}

type CuentaAhorroActiva = {
  balance: Prisma.Decimal;
  financial_products: {
    product_type: string;
    default_annual_rate: Prisma.Decimal | null;
  };
};

function calcularDesglosePrestamo(
  capital: Prisma.Decimal,
  tasaAnual: Prisma.Decimal,
  plazoMeses: number
) {
  const tasaMensual = tasaAnual.div(12);
  const cuotaMensual =
    tasaMensual.isZero()
      ? capital.div(plazoMeses).toDecimalPlaces(2)
      : (() => {
          const factor = new Prisma.Decimal(1)
            .plus(tasaMensual)
            .pow(plazoMeses);
          return capital
            .mul(tasaMensual)
            .mul(factor)
            .div(factor.minus(1))
            .toDecimalPlaces(2);
        })();
  const interesesPrimeraCuota = capital
    .mul(tasaMensual)
    .toDecimalPlaces(2);

  return {
    cuotaMensualEstimada: cuotaMensual,
    tasaAnualPct: tasaAnual.mul(100),
    capitalTotal: capital,
    capitalPrimeraCuota: cuotaMensual
      .minus(interesesPrimeraCuota)
      .toDecimalPlaces(2),
    interesesPrimeraCuota,
    interesesTotales: cuotaMensual
      .mul(plazoMeses)
      .minus(capital)
      .toDecimalPlaces(2)
  };
}

function calcularRendimientoAhorro(cuentas: CuentaAhorroActiva[]) {
  const cuentasAhorro = cuentas.filter(
    (cuenta) =>
      cuenta.financial_products.product_type === 'DEPOSIT_ACCOUNT'
  );
  const saldoTotal = cuentasAhorro.reduce(
    (total, cuenta) => total.plus(cuenta.balance),
    new Prisma.Decimal(0)
  );
  const cuentasConTasa = cuentasAhorro.filter(
    (cuenta) => cuenta.financial_products.default_annual_rate !== null
  );
  const rendimientoMensual = cuentasConTasa.reduce(
    (total, cuenta) =>
      total.plus(
        cuenta.balance
          .mul(cuenta.financial_products.default_annual_rate!)
          .div(12)
      ),
    new Prisma.Decimal(0)
  ).toDecimalPlaces(2);

  return {
    cuentasActivas: cuentasAhorro.length,
    saldoTotal,
    tasaAnualPromedio: saldoTotal.isZero()
      ? null
      : rendimientoMensual.mul(12).div(saldoTotal).mul(100),
    rendimientoMensualEstimado:
      cuentasConTasa.length > 0 ? rendimientoMensual : null
  };
}

/**
 * Determina si una fecha corresponde al último día del mes.
 */
function esUltimoDiaDelMes(fecha: Date) {
  return (
    fecha.getUTCDate() ===
    new Date(
      Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth() + 1, 0)
    ).getUTCDate()
  );
}

/**
 * Calcula la fecha contable de autorización.
 */
export function fechaContableDeAutorizacion(fecha: Date) {
  const fechaContable = new Date(fecha);

  if (esUltimoDiaDelMes(fecha)) {
    fechaContable.setUTCDate(fechaContable.getUTCDate() + 1);
  }

  return fechaContable;
}

/**
 * GET /api/prestamos/solicitudes
 *
 * Obtiene las solicitudes pendientes de evaluación.
 *
 * Importante:
 * - No inventa ingresos.
 * - No asigna gastos predeterminados.
 * - No asigna deudas ficticias.
 * - No genera puntajes de riesgo artificiales.
 * - Consulta el historial real de préstamos formalizados.
 * - No afirma que el RFC está verificado si no existe esa verificación.
 */
prestamosRouter.get(
  '/solicitudes',
  async (req: Request, res: Response) => {
    try {
      const incluirProductos = String(req.query.incluirProductos || '') === 'true';
      const solicitudes = await prisma.loan_applications.findMany({
        where: {
          customers: {
            is: {
              status: 'ACTIVE'
            }
          },
          status: {
            in: ['SUBMITTED', 'UNDER_REVIEW']
          }
        },

        include: {
          customers: {
            include: {
              customer_income_records: {
                orderBy: {
                  created_at: 'desc'
                }
              },

              loan_applications: {
                where: {
                  status: {
                    in: ['APPROVED', 'DISBURSED']
                  }
                },

                include: {
                  financial_products: true,
                  loans: true
                },

                orderBy: {
                  created_at: 'desc'
                }
              },
              accounts: {
                where: {
                  status: 'ACTIVE'
                },
                include: {
                  financial_products: {
                    select: {
                      product_type: true,
                      default_annual_rate: true
                    }
                  }
                }
              }
            }
          },

          financial_products: true,
          loan_approvals: true
        },

        orderBy: {
          created_at: 'desc'
        }
      });

      const resultado = solicitudes.map((solicitud) => {
        const cliente = solicitud.customers;

        const registrosIngresos =
          cliente?.customer_income_records ?? [];

        /*
         * INGRESOS
         *
         * Se identifica el último ingreso comprobado
         * y el último ingreso declarado.
         *
         * No se utiliza un ingreso ficticio cuando no existe información.
         */
        const ingresoVerificado = registrosIngresos.find(
          (registro) => registro.verified
        );

        const ingresoDeclarado = registrosIngresos.find(
          (registro) => registro.is_declared
        );

        const ingresosComprobados = ingresoVerificado
          ? Number(ingresoVerificado.monthly_amount)
          : null;

        const ingresosDeclarados = ingresoDeclarado
          ? Number(ingresoDeclarado.monthly_amount)
          : null;
        const tasaAnual = new Prisma.Decimal(
          solicitud.proposed_annual_rate
        );
        const desglosePrestamo = calcularDesglosePrestamo(
          new Prisma.Decimal(solicitud.requested_amount),
          tasaAnual,
          solicitud.term_months
        );
        const rendimientoAhorro = calcularRendimientoAhorro(
          cliente?.accounts ?? []
        );

        /*
         * HISTORIAL CREDITICIO
         *
         * Solo se muestran préstamos que tienen un registro
         * real en la tabla loans.
         *
         * Una solicitud aprobada sin desembolso no cuenta
         * como préstamo contratado.
         */
        const historialPrestamos = (
          cliente?.loan_applications ?? []
        )
          .filter(
            (anterior) =>
              anterior.id !== solicitud.id &&
              anterior.loans !== null
          )
          .map((anterior) => {
            const prestamo = anterior.loans!;

            return {
              folio: prestamo.contract_number,

              producto:
                anterior.financial_products?.name ??
                'Préstamo',

              monto: Number(prestamo.principal_amount),

              saldoPendiente: Number(
                prestamo.principal_balance
              ),

              estado: prestamo.status,

              fechaInicio: prestamo.start_date
                ? prestamo.start_date
                    .toISOString()
                    .split('T')[0]
                : null,

              fechaVencimiento: prestamo.maturity_date
                ? prestamo.maturity_date
                    .toISOString()
                    .split('T')[0]
                : null,

              comportamientoPagos:
                'No disponible en los registros consultados'
            };
          });

        /*
         * NOMBRE DEL CLIENTE
         */
        const nombreCliente = [
          cliente?.first_name,
          cliente?.middle_name,
          cliente?.paternal_surname,
          cliente?.maternal_surname
        ]
          .filter(Boolean)
          .join(' ');

        /*
         * CLASIFICACIÓN ADMINISTRATIVA
         *
         * Esto no representa un score crediticio.
         * Solo identifica solicitudes que necesitan
         * atención especial del supervisor.
         */
        const esDudoso =
          solicitud.requires_supervisor_approval ||
          Number(solicitud.requested_amount) > 50000;

        return {
          id: solicitud.id.toString(),

          folio: `SOL-${solicitud.id}`,

          cliente:
            nombreCliente || 'Cliente no identificado',

          rfc:
            cliente?.rfc ||
            solicitud.rfc_snapshot ||
            '',

          producto: solicitud.financial_products.name,

          montoSolicitado: Number(
            solicitud.requested_amount
          ),

          plazoMeses: solicitud.term_months,

          tasaPropuesta: Number(
            solicitud.proposed_annual_rate
          ),
          tasaPropuestaPct: tasaAnual.mul(100),
          desglosePrestamo,
          rendimientoAhorro,

          estado: solicitud.status,
          estadoEtiqueta: etiquetaEstadoSolicitud(solicitud.status),

          /*
           * INFORMACIÓN ECONÓMICA
           *
           * null significa que no hay información registrada.
           */
          ingresosComprobados,
          ingresosDeclarados,

          gastosDeclarados: null,
          deudasActuales: null,

          /*
           * EVALUACIÓN DE RIESGO
           *
           * No se inventa un puntaje.
           * La evaluación queda pendiente hasta implementar
           * un cálculo respaldado por datos reales.
           */
          scoreRiesgo: null,
          nivelRiesgo: 'no_evaluado',
          evaluacionRiesgoDisponible: false,

          esDudoso,

          motivoDudoso: esDudoso
            ? solicitud.requires_supervisor_approval
              ? 'La solicitud requiere autorización del supervisor.'
              : 'El monto solicitado supera los $50,000.'
            : null,

          /*
           * HISTORIAL CREDITICIO REAL
           */
          historialPrestamos,

          tieneHistorialCrediticio:
            historialPrestamos.length > 0,

          estadoHistorial:
            historialPrestamos.length > 0
              ? 'CON_HISTORIAL'
              : 'SIN_HISTORIAL',

          /*
           * VERIFICACIÓN DEL RFC
           *
           * Esta ruta no realiza consultas al SAT.
           * Por tanto, no puede declarar el RFC verificado.
           */
          verificacionRFC: {
            verificado: false,
            estado: 'NO_VERIFICADO'
          },

          fechaSolicitud: solicitud.created_at
            .toISOString()
            .split('T')[0],
          origen: 'PRESTAMO',
          rawId: solicitud.id.toString(),
          tipoProducto: 'LOAN'
        };
      });

      if (!incluirProductos) {
        return res.json(serializeData(resultado));
      }

      const productApps = await prisma.product_applications.findMany({
        where: {
          customers: {
            is: {
              status: 'ACTIVE'
            }
          },
          status: {
            in: ['SUBMITTED', 'IN_REVIEW']
          }
        },
        include: {
          customers: {
            include: {
              customer_income_records: {
                orderBy: { created_at: 'desc' }
              },
              accounts: {
                where: { status: 'ACTIVE' },
                include: {
                  financial_products: {
                    select: {
                      product_type: true,
                      default_annual_rate: true
                    }
                  }
                }
              }
            }
          },
          financial_products: true
        },
        orderBy: {
          submitted_at: 'desc'
        }
      });

      const resultadoProductos = productApps.map((pa) => {
        const cliente = pa.customers;
        const registrosIngresos = cliente?.customer_income_records ?? [];
        const ingresoVerificado = registrosIngresos.find((r) => r.verified);
        const ingresoDeclarado = registrosIngresos.find((r) => r.is_declared);
        const tasaAnual = new Prisma.Decimal(
          pa.proposed_annual_rate ?? pa.financial_products.default_annual_rate ?? 0
        );
        const appData =
          pa.application_data && typeof pa.application_data === 'object' && !Array.isArray(pa.application_data)
            ? (pa.application_data as Record<string, unknown>)
            : {};
        const plazoMeses = Number(appData.plazoMeses || 12) || 12;
        const nombreCliente = [
          cliente?.first_name,
          cliente?.middle_name,
          cliente?.paternal_surname,
          cliente?.maternal_surname
        ]
          .filter(Boolean)
          .join(' ');

        return {
          id: `prod-${pa.id.toString()}`,
          rawId: pa.id.toString(),
          origen: 'PRODUCTO',
          tipoProducto: pa.financial_products.product_type,
          folio: `SOL-PRO-${String(pa.id).padStart(4, '0')}`,
          cliente: nombreCliente || 'Cliente no identificado',
          rfc: cliente?.rfc || '',
          producto: pa.financial_products.name,
          montoSolicitado: Number(pa.requested_amount ?? 0),
          plazoMeses,
          tasaPropuesta: Number(tasaAnual),
          tasaPropuestaPct: tasaAnual.mul(100),
          desglosePrestamo: null,
          rendimientoAhorro: calcularRendimientoAhorro(cliente?.accounts ?? []),
          estado: pa.status,
          estadoEtiqueta: etiquetaEstadoSolicitud(pa.status),
          ingresosComprobados: ingresoVerificado ? Number(ingresoVerificado.monthly_amount) : null,
          ingresosDeclarados: ingresoDeclarado ? Number(ingresoDeclarado.monthly_amount) : null,
          gastosDeclarados: null,
          deudasActuales: null,
          scoreRiesgo: null,
          nivelRiesgo: 'no_evaluado',
          evaluacionRiesgoDisponible: false,
          esDudoso: false,
          motivoDudoso: null,
          historialPrestamos: [],
          tieneHistorialCrediticio: false,
          estadoHistorial: 'SIN_HISTORIAL',
          verificacionRFC: {
            verificado: false,
            estado: 'NO_VERIFICADO'
          },
          fechaSolicitud: pa.submitted_at.toISOString().split('T')[0]
        };
      });

      const combinadas = [...resultado, ...resultadoProductos].sort((a, b) =>
        b.fechaSolicitud.localeCompare(a.fechaSolicitud)
      );

      return res.json(serializeData(combinadas));

    } catch (error: any) {
      console.error(
        'Error al obtener solicitudes de préstamo:',
        error
      );

      return res.status(500).json({
        error:
          error.message ||
          'Error al obtener las solicitudes de préstamo.'
      });
    }
  }
);

/**
 * POST /api/prestamos/:id/autorizar
 *
 * Autoriza o rechaza una solicitud.
 *
 * Importante:
 * - Verifica que el cliente esté activo.
 * - Verifica que la solicitud siga pendiente.
 * - Exige un supervisor válido.
 * - Guarda la decisión y la auditoría en una transacción.
 * - No realiza el desembolso.
 */
prestamosRouter.post(
  '/:id/autorizar',
  async (req: Request, res: Response) => {
    try {
      if (
        !/^\d+$/.test(req.params.id) ||
        BigInt(req.params.id) <= BigInt(0)
      ) {
        return res.status(400).json({
          error: 'El identificador de la solicitud no es válido.'
        });
      }

      const solicitudId = BigInt(req.params.id);

      const {
        aprobada,
        motivo,
        tasaPropuesta
      } = req.body;

      /*
       * VALIDACIÓN DE DATOS
       */
      if (
        typeof aprobada !== 'boolean' ||
        !motivo ||
        !String(motivo).trim()
      ) {
        return res.status(400).json({
          error:
            'Se requiere resolución (aprobada: boolean) y motivo justificado.'
        });
      }

      const motivoLimpio = String(motivo).trim();
      if (motivoLimpio.length > 700) {
        return res.status(400).json({
          error:
            'La justificación no puede exceder 700 caracteres.'
        });
      }

      /*
       * BUSCAR SOLICITUD
       */
      const solicitud =
        await prisma.loan_applications.findUnique({
          where: {
            id: solicitudId
          },

          include: {
            customers: true
          }
        });

      if (!solicitud) {
        return res.status(404).json({
          error: 'Solicitud de préstamo no encontrada.'
        });
      }

      /*
       * VERIFICAR ESTADO DEL CLIENTE
       */
      if (solicitud.customers.status !== 'ACTIVE') {
        return res.status(400).json({
          error:
            'No se puede autorizar el préstamo porque el cliente todavía no ha sido aprobado o no está activo.'
        });
      }

      /*
       * VERIFICAR ESTADO DE LA SOLICITUD
       */
      if (
        solicitud.status !== 'SUBMITTED' &&
        solicitud.status !== 'UNDER_REVIEW'
      ) {
        return res.status(400).json({
          error:
            `La solicitud no puede ser evaluada porque su estado actual es ${solicitud.status}.`
        });
      }

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
      });

      if (!actorId) {
        return res.status(403).json({
          error:
            'No fue posible identificar a un supervisor o administrador para registrar la resolución.'
        });
      }

      const decision = aprobada
        ? 'APPROVED'
        : 'REJECTED';
      const decisionAt = new Date();
      const fechaContable = aprobada
        ? fechaContableDeAutorizacion(decisionAt)
        : null;
      const tasaOriginal = new Prisma.Decimal(
        solicitud.proposed_annual_rate
      ).mul(100);

      let tasaAutorizada = tasaOriginal;
      if (aprobada && tasaPropuesta !== undefined && tasaPropuesta !== null) {
        const tasaTexto = String(tasaPropuesta).trim();
        if (!/^\d+(?:\.\d{1,4})?$/.test(tasaTexto)) {
          return res.status(400).json({
            error: 'La tasa ajustada debe ser un porcentaje numérico válido.'
          });
        }

        tasaAutorizada = new Prisma.Decimal(tasaTexto);
        if (
          tasaAutorizada.lessThan(5) ||
          tasaAutorizada.greaterThan(50)
        ) {
          return res.status(400).json({
            error: 'La tasa anual autorizada debe estar entre 5% y 50%.'
          });
        }
      }

      const tasaAjustada =
        aprobada && !tasaAutorizada.equals(tasaOriginal);
      const comentarioAprobacion = aprobada
        ? [
            `Justificación: ${motivoLimpio}`,
            `Tasa solicitada: ${tasaOriginal.toFixed(2)}% anual.`,
            `Tasa autorizada: ${tasaAutorizada.toFixed(2)}% anual.`,
            tasaAjustada
              ? 'La tasa aprobada difiere de la solicitud; los términos enviados permanecen inmutables.'
              : null,
            fechaContable
              ? `Fecha contable prevista: ${fechaContable.toISOString().split('T')[0]}.`
              : null
          ]
            .filter(Boolean)
            .join(' ')
        : motivoLimpio;

      if (comentarioAprobacion.length > 1000) {
        return res.status(400).json({
          error:
            'La justificación y los datos de trazabilidad exceden el límite permitido.'
        });
      }

      /*
       * REGISTRAR DECISIÓN
       *
       * trg_loan_approval_after_insert actualiza la solicitud y genera
       * las entradas de audit_logs; no se repite esa escritura aquí.
       */
      const approval = await prisma.$transaction(
        async (tx) => {
          await setMysqlSessionActor(tx, actorId);

          const registro =
            await tx.loan_approvals.create({
              data: {
                loan_application_id: solicitudId,
                supervisor_user_id: actorId,
                decision,
                decided_at: decisionAt,
                comment: comentarioAprobacion
              }
            });

          return registro;
        }
      );

      /*
       * RESPUESTA
       */
      return res.json(
        serializeData({
          mensaje:
            `Préstamo ${aprobada ? 'AUTORIZADO' : 'RECHAZADO'} con éxito.`,

          id: approval.id.toString(),

          estado: decision,
          estadoEtiqueta: etiquetaEstadoSolicitud(decision),

          tasaAutorizadaPct: tasaAutorizada,
          desembolsoHabilitado:
            PROJECT_PARAMETERS.LOANS.DISBURSEMENTS_ENABLED,
          estadoDesembolso:
            aprobada && !PROJECT_PARAMETERS.LOANS.DISBURSEMENTS_ENABLED
              ? 'Autorizado - Pendiente de Desembolso'
              : null,

          fechaAplicacionContable: fechaContable
            ? fechaContable
                .toISOString()
                .split('T')[0]
            : null,

          mensajeDesembolso:
            aprobada && !PROJECT_PARAMETERS.LOANS.DISBURSEMENTS_ENABLED
            ? 'Autorizado - Pendiente de Desembolso. Los desembolsos físicos están temporalmente restringidos.'
            : null
        })
      );

    } catch (error: any) {
      console.error(
        'Error al evaluar solicitud de préstamo:',
        error
      );

      const clean = sanitizeErrorMessage(
        error,
        'No se pudo procesar la resolución del préstamo.'
      );
      return res.status(clean.status).json({
        error: clean.message
      });
    }
  }
);

/**
 * PATCH /api/prestamos/solicitudes-producto/:id/resolver
 * Resuelve una solicitud de producto con actor Supervisor/Admin trazable.
 */
prestamosRouter.patch(
  '/solicitudes-producto/:id/resolver',
  async (req: Request, res: Response) => {
    try {
      if (!/^\d+$/.test(req.params.id) || BigInt(req.params.id) <= 0n) {
        return res.status(400).json({
          error: 'El identificador de la solicitud no es válido.'
        });
      }

      const { aprobada, motivo } = req.body;
      if (typeof aprobada !== 'boolean' || !String(motivo || '').trim()) {
        return res.status(400).json({
          error: 'Se requiere una resolución y una justificación.'
        });
      }
      const comentario = String(motivo).trim();
      if (comentario.length > 1000) {
        return res.status(400).json({
          error: 'La justificación no puede exceder 1000 caracteres.'
        });
      }

      const applicationId = BigInt(req.params.id);
      const application = await prisma.product_applications.findUnique({
        where: { id: applicationId },
        include: { financial_products: true }
      });
      if (!application) {
        return res.status(404).json({
          error: 'Solicitud de producto no encontrada.'
        });
      }
      if (
        application.status !== 'SUBMITTED' &&
        application.status !== 'IN_REVIEW'
      ) {
        return res.status(409).json({
          error: `La solicitud no puede resolverse porque su estado actual es ${application.status}.`
        });
      }

      const actorId = await resolveActorUserId(req, {
        fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
      });
      if (!actorId) {
        return res.status(403).json({
          error: 'No fue posible identificar al supervisor o administrador responsable.'
        });
      }

      const actorRoles = await prisma.app_user_roles.findMany({
        where: { user_id: actorId },
        include: { roles: true }
      });
      if (!actorRoles.some(({ roles }) =>
        roles.code === 'SUPERVISOR' || roles.code === 'ADMIN'
      )) {
        return res.status(403).json({
          error: 'Solo Supervisor o Admin puede resolver solicitudes de producto.'
        });
      }

      const status = aprobada ? 'APPROVED' : 'REJECTED';
      const decidedAt = new Date();
      const updated = await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);
        return tx.product_applications.update({
          where: { id: applicationId },
          data: {
            status,
            handled_by_user_id: actorId,
            decision_comment: comentario,
            decided_at: decidedAt
          },
          include: {
            customers: true,
            financial_products: true
          }
        });
      });

      const esPrestamo =
        updated.financial_products.product_type === 'LOAN';
      return res.json(serializeData({
        id: updated.id.toString(),
        estado: updated.status,
        estadoEtiqueta: etiquetaEstadoSolicitud(updated.status),
        comentario: updated.decision_comment,
        fechaResolucion: updated.decided_at,
        realizadoPor: actorId.toString(),
        desembolsoHabilitado: PROJECT_PARAMETERS.LOANS.DISBURSEMENTS_ENABLED,
        estadoDesembolso:
          aprobada && esPrestamo &&
          !PROJECT_PARAMETERS.LOANS.DISBURSEMENTS_ENABLED
            ? 'Autorizado - Pendiente de Desembolso'
            : null
      }));
    } catch (error: any) {
      const clean = sanitizeErrorMessage(
        error,
        'No se pudo resolver la solicitud de producto.'
      );
      return res.status(clean.status).json({ error: clean.message });
    }
  }
);

