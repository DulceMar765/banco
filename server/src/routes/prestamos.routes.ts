
import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';

export const prestamosRouter = Router();

function esUltimoDiaDelMes(fecha: Date) {
  return fecha.getDate() ===
    new Date(fecha.getFullYear(), fecha.getMonth() + 1, 0).getDate();
}

function fechaContableDeAutorizacion(fecha: Date) {
  const fechaContable = new Date(fecha);

  if (esUltimoDiaDelMes(fecha)) {
    fechaContable.setDate(fechaContable.getDate() + 1);
  }

  return fechaContable;
}

/**
 * GET /api/prestamos/solicitudes
 * Bandeja de solicitudes de préstamo para evaluación del supervisor.
 *
 * Solo muestra solicitudes de clientes ACTIVE
 * y solicitudes pendientes de evaluación.
 */
prestamosRouter.get('/solicitudes', async (_req: Request, res: Response) => {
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
              orderBy: { created_at: 'desc' },
              take: 1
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

    const resultado = solicitudes.map((s) => {
      const cliente = s.customers;
      const income = cliente?.customer_income_records[0];

      const ingresoComprobado =
        income && income.verified
          ? Number(income.monthly_amount)
          : 0;

      const ingresoDeclarado =
        income && income.is_declared
          ? Number(income.monthly_amount)
          : 0;

      const gastos = 5000;

      // Un préstamo se considera dudoso si requiere aprobación
      // del supervisor o supera los $50,000.
      const esDudoso =
        s.requires_supervisor_approval ||
        Number(s.requested_amount) > 50000;

      const nombreCliente = [
        cliente?.first_name,
        cliente?.middle_name,
        cliente?.paternal_surname
      ]
        .filter(Boolean)
        .join(' ');

      return {
        id: s.id.toString(),
        folio: `SOL-${s.id}`,
        cliente: nombreCliente || 'Cliente no identificado',
        rfc: cliente?.rfc || s.rfc_snapshot || '',
        producto: s.financial_products.name,
        montoSolicitado: Number(s.requested_amount),
        plazoMeses: s.term_months,
        estado: s.status,
        esDudoso,
        ingresosComprobados:
          ingresoComprobado || ingresoDeclarado,
        gastosDeclarados: gastos,
        fechaSolicitud: s.created_at.toISOString().split('T')[0]
      };
    });

    res.json(serializeData(resultado));

  } catch (error: any) {
    console.error('Error al obtener solicitudes de préstamo:', error);

    res.status(500).json({
      error: error.message || 'Error al obtener las solicitudes de préstamo.'
    });
  }
});

/**
 * POST /api/prestamos/:id/autorizar
 * Autoriza o rechaza una solicitud de préstamo.
 *
 * Solo permite evaluar solicitudes de clientes ACTIVE.
 */
prestamosRouter.post('/:id/autorizar', async (req: Request, res: Response) => {
  try {
    const solicitudId = BigInt(req.params.id);

    const { aprobada, motivo, supervisorId } = req.body;

    if (
      typeof aprobada !== 'boolean' ||
      !motivo ||
      !String(motivo).trim()
    ) {
      return res.status(400).json({
        error: 'Se requiere resolución (aprobada: boolean) y motivo justificado.'
      });
    }

    // Buscar solicitud incluyendo los datos del cliente.
    const solicitud = await prisma.loan_applications.findUnique({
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

    // Verificar que el cliente esté aprobado y activo.
    if (solicitud.customers.status !== 'ACTIVE') {
      return res.status(400).json({
        error: 'No se puede autorizar el préstamo porque el cliente todavía no ha sido aprobado o no está activo.'
      });
    }

    // Verificar que la solicitud pueda evaluarse.
    if (
      solicitud.status !== 'SUBMITTED' &&
      solicitud.status !== 'UNDER_REVIEW'
    ) {
      return res.status(400).json({
        error: `La solicitud no puede ser evaluada porque su estado actual es ${solicitud.status}.`
      });
    }

    const appUserId = supervisorId
      ? BigInt(supervisorId)
      : BigInt(1);

    const decision = aprobada ? 'APPROVED' : 'REJECTED';
    const status = aprobada ? 'APPROVED' : 'REJECTED';
    const decisionAt = new Date();

    // Registrar la decisión del supervisor.
    const approval = await prisma.loan_approvals.create({
      data: {
        loan_application_id: solicitudId,
        supervisor_user_id: appUserId,
        decision,
        comment: String(motivo).trim()
      }
    });

    // Actualizar el estado de la solicitud.
    await prisma.loan_applications.update({
      where: {
        id: solicitudId
      },
      data: {
        status,
        decision_at: decisionAt,
        decision_comment: String(motivo).trim()
      }
    });

    // Registrar auditoría.
    await prisma.audit_logs.create({
      data: {
        actor_user_id: appUserId,
        entity_name: 'loan_applications',
        entity_pk: solicitudId.toString(),
        action: 'UPDATE',
        new_data: JSON.stringify({
          status,
          decision,
          comment: String(motivo).trim(),
          decision_at: decisionAt.toISOString()
        }),
        connection_id: BigInt(1)
      }
    });

    res.json(
      serializeData({
        mensaje: `Préstamo ${aprobada ? 'AUTORIZADO' : 'RECHAZADO'} con éxito.`,
        id: approval.id.toString(),
        estado: status,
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
    console.error('Error al evaluar solicitud de préstamo:', error);

    res.status(500).json({
      error: error.message || 'Error al procesar la solicitud de préstamo.'
    });
  }
});

