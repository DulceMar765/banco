import 'dotenv/config';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { fechaContableDeAutorizacion } from '../src/routes/prestamos.routes.js';
import { setMysqlSessionActor } from '../src/utils/systemState.js';

const BASE_URL = process.env.API_BASE_URL || 'http://localhost:3001/api';
const SUPERVISOR_EMAIL =
  process.env.SUPERVISOR_TEST_EMAIL || 'supervisor@banuat.local';
const SUPERVISOR_PASSWORD =
  process.env.SUPERVISOR_TEST_PASSWORD || 'Banuat123!';
const MARKER = `PRUEBA SUPERVISOR ${new Date().toISOString()}`;

type JsonRecord = Record<string, unknown>;

type ApiResult = {
  ok: boolean;
  status: number;
  data: unknown;
};

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, details?: unknown) {
  if (condition) {
    passed += 1;
    console.log(`✅ [PASS] ${name}`);
    return;
  }

  failed += 1;
  console.error(`❌ [FAIL] ${name}`, details ?? '');
}

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

async function request(
  path: string,
  headers: Record<string, string> = {},
  options: { method?: string; body?: string } = {}
): Promise<ApiResult> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    },
    body: options.body
  });
  const data = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

function dateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function auditJson(value: unknown): JsonRecord {
  if (typeof value === 'string') {
    try {
      return asRecord(JSON.parse(value)) || {};
    } catch {
      return {};
    }
  }
  return asRecord(value) || {};
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL no está configurada.');
  }
  const databaseName = new URL(databaseUrl).pathname.replace(/^\//, '');
  if (databaseName !== 'cooperativa_financiera') {
    throw new Error(
      `Prueba cancelada: la BD configurada no es cooperativa_financiera (${databaseName || 'sin nombre'}).`
    );
  }

  const login = await request('/auth/login', {}, {
    method: 'POST',
    body: JSON.stringify({
      correo: SUPERVISOR_EMAIL,
      contrasena: SUPERVISOR_PASSWORD
    })
  });
  const session = asRecord(login.data);
  if (
    !login.ok ||
    !session ||
    session.rol !== 'SUPERVISOR' ||
    !/^\d+$/.test(String(session.id || ''))
  ) {
    throw new Error(
      `No se pudo autenticar una cuenta real de Supervisor (${login.status}).`
    );
  }

  const actorId = BigInt(String(session.id));
  const actorHeaders = {
    'x-user-id': actorId.toString(),
    'x-user-email': String(session.correo || SUPERVISOR_EMAIL),
    'x-user-role': 'supervisor'
  };
  const supervisor = await prisma.app_users.findUnique({
    where: { id: actorId },
    include: {
      app_user_roles_app_user_roles_user_idToapp_users: {
        include: { roles: true }
      }
    }
  });
  const actorIsRealSupervisor = Boolean(
    supervisor?.is_enabled &&
    supervisor.app_user_roles_app_user_roles_user_idToapp_users.some(
      (role) => role.roles.code === 'SUPERVISOR'
    )
  );
  check('Login y actor pertenecen a un Supervisor real de MySQL', actorIsRealSupervisor);
  if (!actorIsRealSupervisor) {
    throw new Error('El actor autenticado no tiene rol Supervisor activo en MySQL.');
  }

  const health = await request('/health');
  check(
    'Express responde y Prisma conecta con MySQL',
    health.ok && asRecord(health.data)?.status === 'ok',
    health.data
  );

  const customer = await prisma.customers.findFirst({
    where: {
      status: 'ACTIVE',
      loan_applications: {
        some: { loans: { is: { status: 'ACTIVE' } } }
      }
    },
    orderBy: { customer_number: 'asc' }
  });
  if (!customer) {
    throw new Error('No hay socio activo con un préstamo activo para probar compromisos reales.');
  }

  const activeApplications = await prisma.loan_applications.findMany({
    where: {
      customer_id: customer.id,
      loans: { is: { status: 'ACTIVE' } }
    },
    include: {
      financial_products: true,
      loans: {
        include: {
          loan_installments: {
            where: { status: { in: ['OPEN', 'PARTIAL'] } },
            orderBy: { due_date: 'asc' },
            take: 1
          }
        }
      }
    }
  });
  const expectedBalance = activeApplications.reduce(
    (total, application) =>
      application.loans
        ? total.plus(application.loans.principal_balance)
        : total,
    new Prisma.Decimal(0)
  );
  const expectedCommitment = activeApplications.reduce((total, application) => {
    const installment = application.loans?.loan_installments[0];
    if (!installment) return total;

    const due = new Prisma.Decimal(installment.scheduled_principal)
      .minus(installment.principal_paid)
      .plus(installment.scheduled_interest)
      .minus(installment.interest_paid)
      .plus(installment.late_fee_due)
      .minus(installment.late_fee_paid);
    return total.plus(due.greaterThan(0) ? due : 0);
  }, new Prisma.Decimal(0));

  const customersResponse = await request('/clientes', actorHeaders);
  const customers = Array.isArray(customersResponse.data)
    ? customersResponse.data.map(asRecord).filter((value): value is JsonRecord => Boolean(value))
    : [];
  const customerSummary = customers.find(
    (item) => item.id === customer.id.toString()
  );
  check(
    'GET /api/clientes devuelve compromisos y saldo de préstamos activos reales',
    customersResponse.ok &&
      Boolean(customerSummary) &&
      Number(customerSummary?.gastos) === expectedCommitment.toNumber() &&
      Number(customerSummary?.otrasDeudas) === expectedBalance.toNumber(),
    customerSummary
  );

  const customerDetail = await request(`/clientes/${customer.id}`, actorHeaders);
  const detail = asRecord(customerDetail.data);
  check(
    'GET /api/clientes/:id expone los compromisos del mismo préstamo',
    customerDetail.ok &&
      Number(detail?.gastos) === expectedCommitment.toNumber() &&
      Number(detail?.otrasDeudas) === expectedBalance.toNumber(),
    detail
  );

  const originalPhone = customer.phone || '';
  const temporaryPhone = `555${Date.now().toString().slice(-7)}`;
  let phoneChanged = false;
  try {
    const modification = await request(
      `/clientes/${customer.id}/modificaciones`,
      actorHeaders,
      {
        method: 'POST',
        body: JSON.stringify({
          campo: 'telefono',
          nuevo: temporaryPhone,
          motivo: `${MARKER}: validar actualización reversible de teléfono`,
          supervisorNombre: String(session.nombre || 'Supervisor de prueba')
        })
      }
    );
    const modificationData = asRecord(modification.data);
    phoneChanged = modification.ok && Boolean(modificationData?.id);
    check(
      'POST /api/clientes/:id/modificaciones actualiza el campo real',
      phoneChanged,
      modification.data
    );

    if (phoneChanged) {
      const modificationId = BigInt(String(modificationData?.id));
      const [updatedCustomer, audit] = await Promise.all([
        prisma.customers.findUnique({ where: { id: customer.id } }),
        prisma.audit_logs.findUnique({ where: { id: modificationId } })
      ]);
      check(
        'La modificación conserva el valor y actor_user_id reales en audit_logs',
        updatedCustomer?.phone === temporaryPhone &&
          audit?.actor_user_id === actorId &&
          audit.entity_name === 'customers' &&
          audit.entity_pk === customer.id.toString(),
        { customerUpdated: updatedCustomer?.phone === temporaryPhone, auditActorMatches: audit?.actor_user_id === actorId }
      );

      const history = await request(
        `/clientes/${customer.id}/modificaciones`,
        actorHeaders
      );
      const historyRows = Array.isArray(history.data)
        ? history.data.map(asRecord).filter((value): value is JsonRecord => Boolean(value))
        : [];
      check(
        'GET /api/clientes/:id/modificaciones devuelve el registro creado',
        history.ok &&
          historyRows.some((row) => String(row.id) === modificationId.toString()),
        history.data
      );
    }
  } finally {
    if (phoneChanged) {
      const restored = await request(
        `/clientes/${customer.id}/modificaciones`,
        actorHeaders,
        {
          method: 'POST',
          body: JSON.stringify({
            campo: 'telefono',
            nuevo: originalPhone,
            motivo: `${MARKER}: restauración automática del dato probado`,
            supervisorNombre: String(session.nombre || 'Supervisor de prueba')
          })
        }
      );
      const currentCustomer = await prisma.customers.findUnique({
        where: { id: customer.id },
        select: { phone: true }
      });
      check(
        'El teléfono del socio se restaura al valor original',
        restored.ok && (currentCustomer?.phone || '') === originalPhone,
        restored.data
      );
    }
  }

  const loanProduct = await prisma.financial_products.findFirst({
    where: { product_type: 'LOAN', is_active: true }
  });
  if (!loanProduct) {
    throw new Error('No hay un producto de préstamo activo para probar autorización.');
  }

  const loanApplication = await prisma.$transaction(async (tx) => {
    await setMysqlSessionActor(tx, actorId);
    const draft = await tx.loan_applications.create({
      data: {
        customer_id: customer.id,
        product_id: loanProduct.id,
        requested_amount: new Prisma.Decimal('1234.56'),
        term_months: 6,
        proposed_annual_rate: new Prisma.Decimal('0.12'),
        requires_supervisor_approval: true,
        status: 'DRAFT'
      }
    });
    return tx.loan_applications.update({
      where: { id: draft.id },
      data: { status: 'SUBMITTED', submitted_at: new Date() }
    });
  });

  const approvalReason = `${MARKER}: autorización sin desembolso`;
  const approvalResponse = await request(
    `/prestamos/${loanApplication.id}/autorizar`,
    actorHeaders,
    {
      method: 'POST',
      body: JSON.stringify({ aprobada: true, motivo: approvalReason })
    }
  );
  const approvalData = asRecord(approvalResponse.data);
  const currentDate = new Date();
  const expectedCurrentAccountingDate = dateOnly(
    fechaContableDeAutorizacion(currentDate)
  );
  check(
    'POST /api/prestamos/:id/autorizar reconoce actor, fecha contable y desembolso deshabilitado',
    approvalResponse.ok &&
      approvalData?.estado === 'APPROVED' &&
      approvalData.desembolsoHabilitado === false &&
      approvalData.estadoDesembolso === 'Autorizado - Pendiente de Desembolso' &&
      approvalData.fechaAplicacionContable === expectedCurrentAccountingDate,
    approvalResponse.data
  );
  const monthEnd = fechaContableDeAutorizacion(
    new Date(Date.UTC(2026, 10, 30, 12))
  );
  check(
    'La fecha contable del último día de mes cae el día 1 del mes siguiente',
    dateOnly(monthEnd) === '2026-12-01',
    dateOnly(monthEnd)
  );
  if (approvalData?.id) {
    const approvalId = BigInt(String(approvalData.id));
    const auditRows = await prisma.audit_logs.findMany({
      where: {
        entity_name: 'loan_approvals',
        entity_pk: approvalId.toString()
      },
      orderBy: { id: 'desc' }
    });
    const approval = await prisma.loan_approvals.findUnique({
      where: { id: approvalId }
    });
    check(
      'La aprobación y su auditoría identifican al Supervisor autenticado',
      approval?.supervisor_user_id === actorId &&
        auditRows.length === 1 &&
        auditRows[0].actor_user_id === actorId &&
        auditRows[0].action === 'AUTHORIZE',
      { approvalActorMatches: approval?.supervisor_user_id === actorId, auditCount: auditRows.length }
    );
  }

  const movements = await request('/lealtad/movimientos', actorHeaders);
  check(
    'GET /api/lealtad/movimientos devuelve movimientos persistidos',
    movements.ok && Array.isArray(movements.data),
    movements.data
  );

  let rewardId: bigint | null = null;
  try {
    const optionsResponse = await request(
      '/lealtad/catalogo/opciones',
      actorHeaders
    );
    const options = asRecord(optionsResponse.data);
    const suppliers = Array.isArray(options?.proveedores)
      ? options.proveedores.map(asRecord).filter((value): value is JsonRecord => Boolean(value))
      : [];
    const seasons = Array.isArray(options?.temporadas)
      ? options.temporadas.map(asRecord).filter((value): value is JsonRecord => Boolean(value))
      : [];
    if (!optionsResponse.ok || suppliers.length === 0 || seasons.length === 0) {
      check(
        'GET /api/lealtad/catalogo/opciones ofrece proveedor y temporada activos',
        false,
        optionsResponse.data
      );
    } else {
      const rewardResponse = await request(
        '/lealtad/catalogo',
        actorHeaders,
        {
          method: 'POST',
          body: JSON.stringify({
            nombre: `Prueba Supervisor ${Date.now()}`,
            descripcion: 'Recompensa temporal de prueba de integración.',
            proveedorId: String(suppliers[0].id),
            temporadaId: String(seasons[0].id),
            puntos: '10',
            stock: 1
          })
        }
      );
      const reward = asRecord(rewardResponse.data);
      rewardId = reward?.id ? BigInt(String(reward.id)) : null;
      check(
        'POST /api/lealtad/catalogo crea una recompensa con relaciones MySQL reales',
        rewardResponse.status === 201 &&
          Boolean(rewardId) &&
          String(reward?.puntosRequeridos) === '10',
        rewardResponse.data
      );

      if (rewardId) {
        const [createdReward, audit] = await Promise.all([
          prisma.loyalty_catalog_items.findUnique({ where: { id: rewardId } }),
          prisma.audit_logs.findFirst({
            where: {
              entity_name: 'loyalty_catalog_items',
              entity_pk: rewardId.toString(),
              action: 'INSERT'
            },
            orderBy: { id: 'desc' }
          })
        ]);
        check(
          'La recompensa enlaza proveedor/temporada y audita al actor real',
          createdReward?.supplier_id === BigInt(String(suppliers[0].id)) &&
            createdReward.season_id === BigInt(String(seasons[0].id)) &&
            audit?.actor_user_id === actorId,
          { rewardCreated: Boolean(createdReward), auditActorMatches: audit?.actor_user_id === actorId }
        );
      }
    }
  } finally {
    if (rewardId) {
      await prisma.loyalty_catalog_items.update({
        where: { id: rewardId },
        data: { is_active: false }
      });
    }
  }

  const collectionCase = await prisma.collection_cases.findFirst({
    orderBy: { id: 'asc' }
  });
  if (!collectionCase) {
    throw new Error('No hay un caso de cobranza en MySQL para probar decisiones.');
  }

  let collectionUpdated = false;
  try {
    const caseReason = `${MARKER}: acuerdo temporal de prueba`;
    const followUpDate = new Date();
    followUpDate.setUTCDate(followUpDate.getUTCDate() + 7);
    const decisionResponse = await request(
      `/cobranza/${collectionCase.id}/decision`,
      actorHeaders,
      {
        method: 'POST',
        body: JSON.stringify({
          decision: 'Plazo concedido',
          fechaPlazo: dateOnly(followUpDate),
          motivo: caseReason
        })
      }
    );
    collectionUpdated = decisionResponse.ok;
    check(
      'POST /api/cobranza/:id/decision persiste una decisión con actor real',
      collectionUpdated,
      decisionResponse.data
    );

    if (collectionUpdated) {
      const [audit, historyResponse, exportResponse] = await Promise.all([
        prisma.audit_logs.findFirst({
          where: {
            entity_name: 'collection_cases',
            entity_pk: collectionCase.id.toString(),
            action: 'AUTHORIZE',
            actor_user_id: actorId
          },
          orderBy: { id: 'desc' }
        }),
        request('/cobranza/historial', actorHeaders),
        request('/cobranza/exportar', actorHeaders)
      ]);
      const historyRows = Array.isArray(historyResponse.data)
        ? historyResponse.data.map(asRecord).filter((value): value is JsonRecord => Boolean(value))
        : [];
      const exported = asRecord(exportResponse.data);
      const historyEntry = historyRows.find(
        (row) => String(row.casoId) === collectionCase.id.toString()
      );
      check(
        'GET /api/cobranza/historial devuelve caso, motivo y responsable reales',
        historyResponse.ok &&
          audit?.actor_user_id === actorId &&
          Boolean(historyEntry) &&
          String(historyEntry?.motivo).includes(caseReason) &&
          String(historyEntry?.responsable).trim().length > 0,
        historyEntry
      );
      check(
        'GET /api/cobranza/exportar devuelve el paquete mensual',
        exportResponse.ok &&
          Array.isArray(exported?.registros) &&
          typeof exported?.periodo === 'string',
        exportResponse.data
      );
    }
  } finally {
    if (collectionUpdated) {
      await prisma.$transaction(async (tx) => {
        await setMysqlSessionActor(tx, actorId);
        await tx.collection_cases.update({
          where: { id: collectionCase.id },
          data: {
            classification: collectionCase.classification,
            sale_eligibility: collectionCase.sale_eligibility,
            next_action_at: collectionCase.next_action_at,
            notes: collectionCase.notes
          }
        });
      });
    }
  }

  const filterParams = new URLSearchParams({
    fechaInicio: '2000-01-01',
    fechaFin: dateOnly(new Date()),
    puesto: 'Escritorio',
    empleado: String(session.nombre)
  });
  const [summaryResponse, operationsResponse] = await Promise.all([
    request(`/reportes/resumen?${filterParams}`, actorHeaders),
    request(`/reportes/operaciones?${filterParams}`, actorHeaders)
  ]);
  const summary = asRecord(summaryResponse.data);
  const operations = Array.isArray(operationsResponse.data)
    ? operationsResponse.data.map(asRecord).filter((value): value is JsonRecord => Boolean(value))
    : [];
  check(
    'GET /api/reportes/resumen acepta los filtros y devuelve métricas por puesto',
    summaryResponse.ok &&
      Boolean(asRecord(summary?.general)) &&
      Boolean(asRecord(summary?.escritorio)) &&
      Boolean(asRecord(summary?.caja)),
    summaryResponse.data
  );
  check(
    'GET /api/reportes/operaciones aplica fecha, puesto y empleado',
    operationsResponse.ok &&
      operations.every(
        (operation) =>
          operation.puesto === 'Escritorio' &&
          String(operation.empleado).toLowerCase().includes(String(session.nombre).toLowerCase()) &&
          String(operation.fecha) >= '2000-01-01' &&
          String(operation.fecha) <= dateOnly(new Date())
      ),
    { status: operationsResponse.status, count: operations.length }
  );

  console.log(`\nResultado supervisor: ${passed} aprobadas, ${failed} fallidas.`);
  console.log(
    'La prueba conserva audit_logs, restaura teléfono/caso, inactiva la recompensa y deja una solicitud aprobada de prueba sin desembolsar.'
  );
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(
      'No se pudo completar la batería de Supervisor:',
      error instanceof Error ? error.message : error
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
