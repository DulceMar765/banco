import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';
import {
  resolveActorUserId,
  sanitizeErrorMessage,
  setMysqlSessionActor,
  writeAuditLog
} from '../utils/systemState.js';

export const cobranzaRouter = Router();

function parseAuditData(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (Buffer.isBuffer(value)) {
    return parseAuditData(value.toString('utf8'));
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === 'string') {
        return JSON.parse(parsed) as Record<string, unknown>;
      }
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {};
    }
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/**
 * GET /api/cobranza
 * Listado de casos de cartera vencida calculada en días hábiles.
 * Clasifica en Recuperable (1-2 meses / 20-40 días) vs. Vencida no recuperable (> 60 días hábiles).
 */
cobranzaRouter.get('/', async (req: Request, res: Response) => {
  try {
    const { clasificacion } = req.query;

    const whereClause: any = {};
    if (clasificacion && clasificacion !== 'todas') {
      whereClause.classification = clasificacion === 'Recuperable' ? 'RECOVERABLE' : 'NON_RECOVERABLE';
    }

    const casos = await prisma.collection_cases.findMany({
      where: whereClause,
      include: {
        loans: {
          include: {
            loan_applications: {
              include: {
                customers: true
              }
            }
          }
        }
      },
      orderBy: { business_days_overdue: 'desc' }
    });

    const resultado = casos.map((c) => {
      const loan = c.loans;
      const cliente = loan?.loan_applications?.customers;
      const nombreCliente = cliente
        ? [cliente.first_name, cliente.middle_name, cliente.paternal_surname].filter(Boolean).join(' ')
        : 'Cliente no identificado';
      const rfcCliente = cliente?.rfc || '';

      const esVencida = c.classification === 'NON_RECOVERABLE' || c.business_days_overdue > 60;
      const susceptibleVenta = c.sale_eligibility === 'ELIGIBLE' || c.business_days_overdue > 60;
      const decision = c.classification === 'SOLD'
        ? 'Venta autorizada'
        : c.sale_eligibility === 'NOT_ELIGIBLE'
          ? 'No autorizada'
          : c.next_action_at
            ? 'Plazo concedido'
            : 'Pendiente';

      return {
        id: c.id.toString(),
        prestamoId: loan?.id.toString(),
        cliente: nombreCliente,
        rfc: rfcCliente,
        prestamo: loan?.contract_number || `PRE-${c.id}`,
        saldo: Number(loan?.principal_balance || 0),
        fechaVencimiento: loan?.maturity_date ? loan.maturity_date.toISOString().split('T')[0] : '',
        ultimoPago: c.last_contact_at ? c.last_contact_at.toISOString().split('T')[0] : 'Sin registro',
        diasHabilesAtraso: c.business_days_overdue,
        clasificacion: esVencida ? 'Vencida' : 'Recuperable',
        susceptibleVenta,
        decision,
        fechaPlazo: c.next_action_at ? c.next_action_at.toISOString().split('T')[0] : '',
        observaciones: c.notes || `Caso en gestión de cobranza (${c.business_days_overdue} días hábiles en mora).`
      };
    });

    res.json(serializeData(resultado));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/cobranza/historial
 * Historial inmutable de decisiones registradas en audit_logs.
 */
cobranzaRouter.get('/historial', async (_req: Request, res: Response) => {
  try {
    const registros = await prisma.$queryRaw<Array<{
      log_id: bigint;
      case_id: string;
      action: string;
      new_data: unknown;
      occurred_at: Date;
      responsable: string | null;
      cliente: string | null;
      prestamo: string | null;
    }>>`
      SELECT
        al.id AS log_id,
        al.entity_pk AS case_id,
        al.action AS action,
        al.new_data AS new_data,
        al.occurred_at AS occurred_at,
        COALESCE(
          NULLIF(TRIM(CONCAT_WS(' ', e.first_name, e.paternal_surname, e.maternal_surname)), ''),
          NULLIF(au.username, ''),
          au.email,
          'Sistema BANUAT'
        ) AS responsable,
        NULLIF(TRIM(CONCAT_WS(' ', c.first_name, c.paternal_surname, c.maternal_surname)), '') AS cliente,
        l.contract_number AS prestamo
      FROM audit_logs al
      LEFT JOIN app_users au ON au.id = al.actor_user_id
      LEFT JOIN employees e ON e.id = au.employee_id
      LEFT JOIN collection_cases cc
        ON cc.id = CAST(al.entity_pk AS UNSIGNED)
      LEFT JOIN loans l ON l.id = cc.loan_id
      LEFT JOIN loan_applications la ON la.id = l.loan_application_id
      LEFT JOIN customers c ON c.id = la.customer_id
      WHERE al.entity_name = 'collection_cases'
        AND al.action IN ('AUTHORIZE', 'REJECT')
      ORDER BY al.occurred_at DESC, al.id DESC
      LIMIT 1000
    `;

    res.json(serializeData(registros.map((registro) => {
      const newData = parseAuditData(registro.new_data);
      return {
        id: registro.log_id.toString(),
        casoId: registro.case_id,
        fecha: registro.occurred_at,
        responsable: registro.responsable || 'Usuario no identificado',
        cliente: registro.cliente || `Caso #${registro.case_id}`,
        prestamo: registro.prestamo || `Caso #${registro.case_id}`,
        decision: String(
          newData.decision ||
          (registro.action === 'REJECT' ? 'No autorizada' : 'Autorizada')
        ),
        motivo: String(newData.motivo || 'Motivo no disponible en el registro.')
      };
    })));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo consultar el historial de cobranza.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * POST /api/cobranza/:id/decision
 * Registra una resolución o acuerdo del supervisor (concesión de plazo o venta de cartera).
 */
cobranzaRouter.post('/:id/decision', async (req: Request, res: Response) => {
  try {
    if (!/^\d+$/.test(req.params.id) || BigInt(req.params.id) <= BigInt(0)) {
      return res.status(400).json({ error: 'El identificador del caso no es válido.' });
    }

    const casoId = BigInt(req.params.id);
    const { decision, fechaPlazo, motivo } = req.body;
    const motivoLimpio = typeof motivo === 'string' ? motivo.trim() : '';

    if (
      !['Plazo concedido', 'Venta autorizada', 'No autorizada'].includes(decision) ||
      !motivoLimpio
    ) {
      return res.status(400).json({ error: 'Se requiere decisión y motivo justificado.' });
    }
    if (decision === 'Plazo concedido' && !fechaPlazo) {
      return res.status(400).json({ error: 'Se requiere una fecha límite para conceder el plazo.' });
    }

    const actorId = await resolveActorUserId(req);
    if (!actorId) {
      return res.status(403).json({ error: 'No se pudo identificar al supervisor que registra la decisión.' });
    }

    const accionAuditoria = decision === 'No autorizada' ? 'REJECT' : 'AUTHORIZE';
    const actualizado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const caso = await tx.collection_cases.findUnique({ where: { id: casoId } });
      if (!caso) {
        return false;
      }

      await tx.collection_cases.update({
        where: { id: casoId },
        data: {
          classification: decision === 'Venta autorizada'
            ? 'SOLD'
            : decision === 'No autorizada'
              ? 'NON_RECOVERABLE'
              : caso.classification,
          sale_eligibility: decision === 'Venta autorizada'
            ? 'ELIGIBLE'
            : decision === 'No autorizada'
              ? 'NOT_ELIGIBLE'
              : caso.sale_eligibility,
          next_action_at: fechaPlazo ? new Date(fechaPlazo) : null,
          notes: motivoLimpio
        }
      });

      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'collection_cases',
        entityPk: casoId,
        action: accionAuditoria,
        oldData: {
          classification: caso.classification,
          sale_eligibility: caso.sale_eligibility,
          next_action_at: caso.next_action_at,
          notes: caso.notes
        },
        newData: {
          decision,
          fechaPlazo: fechaPlazo || null,
          motivo: motivoLimpio
        }
      });
      return true;
    });

    if (!actualizado) {
      return res.status(404).json({ error: 'Caso de cobranza no encontrado.' });
    }

    res.json({
      status: 'ok',
      mensaje: `Resolución de cobranza registrada: ${decision}`
    });
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo registrar la decisión de cobranza.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/cobranza/exportar
 * Genera el paquete de datos para exportación mensual de cartera vencida a despacho externo (RF-26).
 */
cobranzaRouter.get('/exportar', async (_req: Request, res: Response) => {
  try {
    const casos = await prisma.collection_cases.findMany({
      where: { classification: { in: ['NON_RECOVERABLE', 'SOLD'] } },
      include: {
        loans: {
          include: {
            loan_applications: { include: { customers: true } }
          }
        }
      },
      orderBy: { business_days_overdue: 'desc' }
    });

    res.json({
      periodo: new Date().toISOString().substring(0, 7),
      fechaGeneracion: new Date().toISOString(),
      formato: 'XLSX_COMPLIANT',
      registros: casos.map((caso) => {
        const customer = caso.loans.loan_applications.customers;
        return {
          folio: caso.loans.contract_number,
          titular: [customer.first_name, customer.middle_name, customer.paternal_surname].filter(Boolean).join(' '),
          rfc: customer.rfc,
          diasMoraHabiles: caso.business_days_overdue,
          capitalVencido: caso.loans.principal_balance,
          calificacion: caso.classification === 'SOLD' ? 'VENDIDA' : 'NO_RECUPERABLE',
          estatusCesion: caso.sale_eligibility === 'ELIGIBLE' ? 'APTO_VENTA' : 'EN_REVISION'
        };
      })
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});
