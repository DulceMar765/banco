
import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';

export const prestamosRouter = Router();

/**
 * Determina si una fecha corresponde al último día del mes.
 */
function esUltimoDiaDelMes(fecha: Date) {
  return (
    fecha.getDate() ===
    new Date(
      fecha.getFullYear(),
      fecha.getMonth() + 1,
      0
    ).getDate()
  );
}

/**
 * Calcula la fecha contable de autorización.
 */
function fechaContableDeAutorizacion(fecha: Date) {
  const fechaContable = new Date(fecha);

  if (esUltimoDiaDelMes(fecha)) {
    fechaContable.setDate(fechaContable.getDate() + 1);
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
  async (_req: Request, res: Response) => {
    try {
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

          estado: solicitud.status,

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
            .split('T')[0]
        };
      });

      return res.json(serializeData(resultado));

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
      const solicitudId = BigInt(req.params.id);

      const {
        aprobada,
        motivo,
        supervisorId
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

      if (
        !supervisorId ||
        !/^\d+$/.test(String(supervisorId))
      ) {
        return res.status(400).json({
          error:
            'No se recibió un identificador válido del supervisor.'
        });
      }

      const appUserId = BigInt(supervisorId);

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

      const decision = aprobada
        ? 'APPROVED'
        : 'REJECTED';

      const decisionAt = new Date();

      /*
       * REGISTRAR DECISIÓN Y AUDITORÍA
       *
       * Todas las operaciones se ejecutan juntas.
       * Si alguna falla, se revierte la transacción.
       */
      const approval = await prisma.$transaction(
        async (tx) => {
          const registro =
            await tx.loan_approvals.create({
              data: {
                loan_application_id: solicitudId,
                supervisor_user_id: appUserId,
                decision,
                comment: String(motivo).trim()
              }
            });

          await tx.loan_applications.update({
            where: {
              id: solicitudId
            },

            data: {
              status: decision,
              decision_at: decisionAt,
              decision_comment: String(motivo).trim()
            }
          });

          await tx.audit_logs.create({
            data: {
              actor_user_id: appUserId,
              entity_name: 'loan_applications',
              entity_pk: solicitudId.toString(),
              action: 'UPDATE',

              new_data: JSON.stringify({
                status: decision,
                decision,
                comment: String(motivo).trim(),
                decision_at: decisionAt.toISOString()
              }),

              connection_id: BigInt(1)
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

          desembolsoHabilitado: false,

          fechaAplicacionContable: aprobada
            ? fechaContableDeAutorizacion(decisionAt)
                .toISOString()
                .split('T')[0]
            : null,

          mensajeDesembolso: aprobada
            ? 'Autorizado - Pendiente de Desembolso. Los desembolsos físicos están temporalmente restringidos.'
            : null
        })
      );

    } catch (error: any) {
      console.error(
        'Error al evaluar solicitud de préstamo:',
        error
      );

      return res.status(500).json({
        error:
          error.message ||
          'Error al procesar la solicitud de préstamo.'
      });
    }
  }
);


