
import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { PROJECT_PARAMETERS } from '../config/parameters.js';
import { serializeData } from '../utils/serializer.js';
import {
  isAreaCatalogAvailable,
  resolveActorUserId,
  sanitizeErrorMessage,
  setMysqlSessionActor,
  writeAuditLog
} from '../utils/systemState.js';

export const socioRouter = Router();

function separarRespuestaOficial(message: string) {
  const [consulta = '', respuesta = ''] = message.split('\n---RESPUESTA---\n', 2);
  return { consulta, respuesta };
}

function parsearDuda(notification: {
  id: bigint;
  title: string;
  message: string;
  created_at: Date;
  status: string;
}) {
  const match = notification.title.match(/^\[DUDA\]\[([^\]]+)\]\[([^\]]+)\]\s*(.*)$/);
  const { consulta, respuesta } = separarRespuestaOficial(notification.message);
  const fecha = new Date(notification.created_at);
  return {
    id: notification.id.toString(),
    asunto: match?.[3]?.trim() || 'Consulta general',
    categoria: match?.[1] || 'General',
    nombre: match?.[2] || '',
    mensaje: consulta,
    respuesta: respuesta.trim(),
    fecha: fecha.toISOString(),
    estado: respuesta.trim() ? 'Resuelta' : 'Pendiente',
    leida: notification.status === 'READ'
  };
}

async function obtenerActorSocio(req: Request, customerId: bigint) {
  const actorId = await resolveActorUserId(req);
  if (!actorId) return null;

  const usuario = await prisma.app_users.findFirst({
    where: {
      id: actorId,
      customer_id: customerId,
      is_enabled: true
    },
    select: { id: true }
  });
  return usuario?.id ?? null;
}

function parsearCitaTurno(turno: {
  id: bigint;
  status: string;
  created_at: Date;
  notes: string | null;
}) {
  const marker = 'CITA_SOLICITADA|';
  if (!turno.notes?.startsWith(marker)) return null;

  try {
    const data = JSON.parse(turno.notes.slice(marker.length)) as {
      fecha?: string;
      hora?: string;
      motivo?: string;
    };
    const estado =
      turno.status === 'COMPLETED'
        ? 'Atendida'
        : turno.status === 'CANCELLED' || turno.status === 'NO_SHOW'
          ? 'Cancelada'
          : turno.status === 'CALLED' || turno.status === 'IN_SERVICE'
            ? 'Confirmada'
            : 'Pendiente';
    return {
      id: turno.id.toString(),
      fecha: data.fecha || '',
      hora: data.hora || '',
      motivo: data.motivo || 'Asesoría',
      estado,
      fechaSolicitud: turno.created_at
    };
  } catch {
    return null;
  }
}

/**
 * Obtiene el socio correspondiente al usuario que inició sesión.
 *
 * No utiliza un cliente predeterminado ni busca el primer socio activo.
 * El correo debe corresponder a un usuario habilitado y vinculado
 * a un expediente de cliente ACTIVE.
 */
async function obtenerClienteObjetivo(req: Request) {
  const rawCustomerId = req.headers['x-customer-id'];
  const rawEmail =
    req.headers['x-customer-email'] || req.query.email || '';
  const rawUserId = req.headers['x-user-id'];

  const email = String(rawEmail).trim().toLowerCase();
  const customerIdStr = String(rawCustomerId || '').trim();
  const userIdStr = String(rawUserId || '').trim();

  if (!email && !/^\d+$/.test(customerIdStr) && !/^\d+$/.test(userIdStr)) {
    return null;
  }

  let where: any;
  if (/^\d{1,20}$/.test(userIdStr)) {
    where = {
      id: BigInt(userIdStr),
      ...( /^\d{1,20}$/.test(customerIdStr)
        ? { customer_id: BigInt(customerIdStr) }
        : {}),
      is_enabled: true
    };
  } else if (/^\d{1,20}$/.test(customerIdStr)) {
    where = { customer_id: BigInt(customerIdStr), is_enabled: true };
  } else {
    where = {
      OR: [
        { email },
        { username: email },
        { customers: { email } }
      ],
      is_enabled: true
    };
  }

  const appUser = await prisma.app_users.findFirst({
    where,
    include: {
      customers: {
        include: {
          accounts: {
            include: {
              financial_products: true
            }
          },
          loyalty_accounts: true,
          customer_income_records: true
        }
      }
    }
  });

  if (!appUser?.customers) {
    return null;
  }

  if (appUser.customers.status !== 'ACTIVE') {
    return null;
  }

  return appUser.customers;
}

/**
 * GET /api/socio/resumen
 * Resumen integral del socio para el dashboard de cliente.
 */
socioRouter.get('/resumen', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);

    if (!cliente) {
      return res.status(404).json({
        error: 'No se encontró un expediente activo asociado a esta sesión.'
      });
    }

    const cuentaPrincipal = cliente.accounts[0];
    const saldoCuenta = cuentaPrincipal
      ? Number(cuentaPrincipal.balance)
      : 0;

    const loyalty = cliente.loyalty_accounts;
    const saldoPuntos = loyalty
      ? Number(loyalty.points_balance)
      : 0;

    const valorPuntosMxn =
      saldoPuntos /
      PROJECT_PARAMETERS.LOYALTY.POINTS_PER_PESO_REDEMPTION;

    const prestamos = await prisma.loans.findMany({
      where: {
        loan_applications: {
          customer_id: cliente.id
        }
      },
      include: {
        loan_applications: {
          include: {
            financial_products: true
          }
        }
      }
    });

    const prestamosActivos = prestamos.filter(
      (prestamo) => prestamo.status === 'ACTIVE'
    );

    const deudaTotal = prestamosActivos.reduce(
      (acumulado, prestamo) =>
        acumulado + Number(prestamo.principal_balance),
      0
    );

    // Se utiliza la tasa del producto de la cuenta, si está disponible.
    const tasaAnual = cuentaPrincipal?.financial_products?.default_annual_rate != null
      ? Number(cuentaPrincipal.financial_products.default_annual_rate)
      : 0;

    const rendimientoEstimadoMes =
      Math.round(((saldoCuenta * tasaAnual) / 12) * 100) / 100;

    return res.json(
      serializeData({
        id: cliente.id.toString(),
        numeroSocio: cliente.customer_number,
        nombre: `${cliente.first_name} ${cliente.paternal_surname} ${cliente.maternal_surname || ''}`.trim(),
        correo: cliente.email || '',
        telefono: cliente.phone || '',
        cuentaPrincipal: cuentaPrincipal
          ? {
              numero: cuentaPrincipal.account_number,
              producto:
                cuentaPrincipal.financial_products?.name ||
                'Cuenta de Ahorro',
              saldo: saldoCuenta
            }
          : null,
        puntos: {
          saldo: saldoPuntos,
          equivalenciaMxn: valorPuntosMxn,
          tasaConversion: '100 pts = $1.00 MXN'
        },
        prestamosActivos: prestamosActivos.length,
        deudaTotal,
        rendimientoEstimadoMes,
        estado: cliente.status
      })
    );
  } catch (error: any) {
    console.error('Error en /socio/resumen:', error);

    return res.status(500).json({
      error: 'Error al consultar resumen de socio: ' + error.message
    });
  }
});

/**
 * GET /api/socio/perfil
 * Información del expediente y datos de contacto del socio.
 */
socioRouter.get('/perfil', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);

    if (!cliente) {
      return res.status(404).json({
        error: 'Socio no localizado.'
      });
    }

    const ingresos = cliente.customer_income_records[0];

    return res.json(
      serializeData({
        id: cliente.id.toString(),
        numeroSocio: cliente.customer_number,
        nombre: cliente.first_name,
        apellidoPaterno: cliente.paternal_surname,
        apellidoMaterno: cliente.maternal_surname || '',
        nombreCompleto: `${cliente.first_name} ${cliente.paternal_surname} ${cliente.maternal_surname || ''}`.trim(),
        rfc: cliente.rfc || '',
        curp: cliente.curp || '',
        correo: cliente.email || '',
        telefono: cliente.phone || '',
        direccion: cliente.address_line || '',
        colonia: cliente.neighborhood || '',
        municipio: cliente.municipality || '',
        estado: cliente.state_name || '',
        codigoPostal: cliente.postal_code || '',
        ingresoMensual: ingresos
          ? Number(ingresos.monthly_amount)
          : 0,
        fuenteIngreso: ingresos
          ? ingresos.income_source
          : 'No especificada',
        miembroDesde: cliente.created_at
      })
    );
  } catch (error: any) {
    console.error('Error en /socio/perfil:', error);

    return res.status(500).json({
      error: 'Error al consultar perfil: ' + error.message
    });
  }
});

/**
 * GET /api/socio/movimientos
 * Historial de movimientos bancarios y transacciones del socio.
 */
socioRouter.get('/movimientos', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);

    if (!cliente) {
      return res.status(404).json({
        error: 'Socio no localizado.'
      });
    }

    const accountIds = cliente.accounts.map((cuenta) => cuenta.id);

    const movimientosCuenta = await prisma.account_movements.findMany({
      where: {
        account_id: {
          in: accountIds
        }
      },
      include: {
        financial_transactions: true,
        accounts: true
      },
      orderBy: {
        created_at: 'desc'
      },
      take: 30
    });

    const pagosPrestamo = await prisma.financial_transactions.findMany({
      where: {
        customer_id: cliente.id,
        transaction_type: 'LOAN_PAYMENT',
        status: 'POSTED'
      },
      include: {
        loan_payments: {
          include: {
            loans: true
          }
        }
      },
      orderBy: {
        created_at: 'desc'
      },
      take: 30
    });

    const cuentaPrincipal = cliente.accounts[0];

    const movimientosFormateados = movimientosCuenta.map((movimiento) => {
      const esEntrada = movimiento.direction === 'CREDIT';
      const fechaObj = new Date(movimiento.created_at);

      return {
        id: movimiento.id.toString(),
        tipo: movimiento.movement_type,
        tipoLabel:
          movimiento.movement_type === 'DEPOSIT'
            ? 'Depósito en efectivo'
            : movimiento.movement_type === 'WITHDRAWAL'
              ? 'Retiro de efectivo'
              : movimiento.movement_type === 'INTEREST_CREDIT'
                ? 'Rendimiento devengado'
                : 'Movimiento bancario',
        monto: Number(movimiento.amount),
        esEntrada,
        cuenta: movimiento.accounts.account_number,
        referencia:
          movimiento.financial_transactions?.receipt_number ||
          `MOV-${movimiento.id}`,
        fecha: fechaObj.toISOString().slice(0, 10),
        hora: fechaObj.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit'
        }),
        createdAt: fechaObj.getTime()
      };
    });

    const pagosFormateados = pagosPrestamo.map((pago) => {
      const fechaObj = new Date(pago.created_at);

      const contrato =
        pago.loan_payments?.loans.contract_number || 'Préstamo';

      return {
        id: pago.id.toString(),
        tipo: 'LOAN_PAYMENT',
        tipoLabel: `Pago de préstamo ${contrato}`,
        monto: Number(pago.amount),
        esEntrada: false,
        cuenta: cuentaPrincipal?.account_number || 'Cuenta no asociada',
        referencia: pago.receipt_number,
        fecha: fechaObj.toISOString().slice(0, 10),
        hora: fechaObj.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit'
        }),
        createdAt: fechaObj.getTime()
      };
    });

    const formateados = [
      ...movimientosFormateados,
      ...pagosFormateados
    ]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 30)
      .map(({ createdAt: _createdAt, ...movimiento }) => movimiento);

    return res.json(serializeData(formateados));
  } catch (error: any) {
    console.error('Error en /socio/movimientos:', error);

    return res.status(500).json({
      error: 'Error al consultar movimientos: ' + error.message
    });
  }
});

/**
 * GET /api/socio/productos
 *
 * Devuelve por separado:
 * 1. Cuentas de ahorro del socio.
 * 2. Préstamos que ya fueron desembolsados y existen en loans.
 * 3. Todas las solicitudes de préstamo y producto del socio.
 *
 * Una solicitud aprobada todavía no es un préstamo contratado.
 */
socioRouter.get('/productos', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);

    if (!cliente) {
      return res.status(404).json({
        error: 'Socio no localizado.'
      });
    }

    // CUENTAS DEL SOCIO
    const cuentas = cliente.accounts.map((cuenta) => ({
      tipo: 'DEPOSITO',
      id: cuenta.id.toString(),
      numero: cuenta.account_number,
      nombre:
        cuenta.financial_products?.name ||
        'Cuenta de Ahorro',
      saldo: Number(cuenta.balance),
      tasa: cuenta.financial_products?.default_annual_rate != null
        ? `${(
            Number(cuenta.financial_products.default_annual_rate) * 100
          ).toFixed(2)}% anual`
        : 'No disponible',
      estado: cuenta.status
    }));

    // PRÉSTAMOS QUE YA EXISTEN COMO CONTRATOS DESEMBOLSADOS
    const prestamosRaw = await prisma.loans.findMany({
      where: {
        loan_applications: {
          customer_id: cliente.id
        }
      },
      include: {
        loan_applications: {
          include: {
            financial_products: true
          }
        }
      },
      orderBy: {
        created_at: 'desc'
      }
    });

    const prestamos = prestamosRaw.map((prestamo) => ({
      tipo: 'PRESTAMO',
      id: prestamo.id.toString(),
      numero: prestamo.contract_number,
      nombre: prestamo.loan_applications.financial_products.name,
      montoOriginal: Number(prestamo.principal_amount),
      saldoPendiente: Number(prestamo.principal_balance),
      tasa: `${(
        Number(prestamo.annual_interest_rate) * 100
      ).toFixed(2)}% anual`,
      plazoMeses: prestamo.term_months,
      estado: prestamo.status
    }));

    // Solicitudes conservadas en loan_applications, incluidos rechazos y desembolsos.
    const solicitudesRaw = await prisma.loan_applications.findMany({
      where: {
        customer_id: cliente.id,
        status: {
          in: [
            'DRAFT',
            'SUBMITTED',
            'UNDER_REVIEW',
            'APPROVED',
            'DISBURSED',
            'REJECTED',
            'CANCELLED'
          ]
        }
      },
      include: {
        financial_products: true
      },
      orderBy: {
        created_at: 'desc'
      }
    });

    const solicitudes = solicitudesRaw.map((solicitud) => ({
      id: solicitud.id.toString(),
      folio: `SOL-${solicitud.id.toString()}`,
      nombre: solicitud.financial_products.name,
      tipoProducto: solicitud.financial_products.product_type,
      montoSolicitado: Number(solicitud.requested_amount),
      plazoMeses: solicitud.term_months,
      tasa: `${(
        Number(solicitud.proposed_annual_rate) * 100
      ).toFixed(2)}% anual`,
      estado: solicitud.status,
      fechaSolicitud:
        solicitud.submitted_at || solicitud.created_at,
      fechaDecision: solicitud.decision_at,
      comentario: solicitud.decision_comment
    }));

    const solicitudesProductoRaw = await prisma.product_applications.findMany({
      where: { customer_id: cliente.id },
      include: { financial_products: true },
      orderBy: { submitted_at: 'desc' }
    });

    const solicitudesProducto = solicitudesProductoRaw.map((solicitud) => {
      const datos =
        solicitud.application_data &&
        typeof solicitud.application_data === 'object' &&
        !Array.isArray(solicitud.application_data)
          ? solicitud.application_data as Record<string, unknown>
          : {};
      const plazo = Number(datos.plazoMeses ?? datos.plazo_meses ?? 0);
      return {
        id: `PRODUCT-${solicitud.id.toString()}`,
        folio: `PROD-${solicitud.id.toString()}`,
        nombre: solicitud.financial_products.name,
        tipoProducto: solicitud.financial_products.product_type,
        montoSolicitado: Number(solicitud.requested_amount || 0),
        plazoMeses: Number.isSafeInteger(plazo) && plazo > 0 ? plazo : null,
        tasa: solicitud.proposed_annual_rate == null
          ? 'No disponible'
          : `${(Number(solicitud.proposed_annual_rate) * 100).toFixed(2)}% anual`,
        estado: solicitud.status,
        fechaSolicitud: solicitud.submitted_at,
        fechaDecision: solicitud.decided_at,
        comentario: solicitud.decision_comment
      };
    });

    // CATÁLOGO OFICIAL DE PRODUCTOS VIGENTES CONFIGURADOS EN ADMINISTRACIÓN
    const catalogoActivoClientes = await isAreaCatalogAvailable('Clientes');
    const catalogoProductosRaw = catalogoActivoClientes
      ? await prisma.financial_products.findMany({
          where: { is_active: true },
          orderBy: { id: 'desc' }
        })
      : [];

    const catalogoDisponible = catalogoProductosRaw.map((p) => ({
      id: p.id.toString(),
      codigo: p.code,
      nombre: p.name,
      tipo:
        p.product_type === 'LOAN'
          ? 'Crédito'
          : p.product_type === 'INVESTMENT'
          ? 'Inversión'
          : p.product_type === 'INSURANCE'
          ? 'Servicios'
          : 'Ahorro',
      descripcion: p.description || 'Producto financiero oficial de BANUAT.',
      montoMinimo: Number(p.minimum_amount || 0),
      montoMaximo: Number(p.maximum_amount || 150000),
      tasa: `${Number((Number(p.default_annual_rate || 0) * 100).toFixed(2))}% anual`
    }));

    return res.json(
      serializeData({
        cuentas,
        prestamos,
        solicitudes: [...solicitudes, ...solicitudesProducto].sort(
          (a, b) =>
            (b.fechaSolicitud?.getTime() ?? 0) -
            (a.fechaSolicitud?.getTime() ?? 0)
        ),
        catalogoDisponible,
        catalogoHabilitado: catalogoActivoClientes
      })
    );
  } catch (error: any) {
    console.error('Error en /socio/productos:', error);

    return res.status(500).json({
      error: 'Error al consultar productos: ' + error.message
    });
  }
});

/**
 * GET /api/socio/pagos
 * Desglose de cuotas de los préstamos activos.
 */
socioRouter.get('/pagos', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);

    if (!cliente) {
      return res.status(404).json({
        error: 'Socio no localizado.'
      });
    }

    const prestamos = await prisma.loans.findMany({
      where: {
        loan_applications: {
          customer_id: cliente.id
        }
      },
      include: {
        loan_applications: {
          include: {
            financial_products: true
          }
        }
      }
    });

    const prestamosActivos = prestamos.filter(
      (prestamo) => prestamo.status === 'ACTIVE'
    );

    const desglosePagos = prestamosActivos.map((prestamo) => {
      const cuotaMensual =
        (
          Number(prestamo.principal_amount) *
          (1 + Number(prestamo.annual_interest_rate))
        ) / prestamo.term_months;

      const amortizacionCapital =
        Number(prestamo.principal_amount) /
        prestamo.term_months;

      const interesMensual =
        cuotaMensual - amortizacionCapital;

      return {
        prestamoId: prestamo.id.toString(),
        folioPrestamo: prestamo.contract_number,
        producto: prestamo.loan_applications.financial_products.name,
        cuotaMensual: Math.round(cuotaMensual * 100) / 100,
        amortizacionCapital:
          Math.round(amortizacionCapital * 100) / 100,
        interesesDevengados:
          Math.round(interesMensual * 100) / 100,
        saldoRestante: Number(prestamo.principal_balance),
        proximaFechaPago: new Date(
          Date.now() + 15 * 86400000
        ).toISOString().slice(0, 10),
        puntosPorPago: 500
      };
    });

    return res.json(serializeData(desglosePagos));
  } catch (error: any) {
    console.error('Error en /socio/pagos:', error);

    return res.status(500).json({
      error: 'Error al consultar pagos: ' + error.message
    });
  }
});

/**
 * GET /api/socio/beneficios
 * Información del programa de puntos y beneficios cooperativos.
 */
socioRouter.get('/beneficios', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);

    if (!cliente) {
      return res.status(404).json({
        error: 'Socio no localizado.'
      });
    }

    const loyalty = cliente.loyalty_accounts;

    const puntos = loyalty?.points_balance ?? BigInt(0);
    const divisorPuntos = BigInt(PROJECT_PARAMETERS.LOYALTY.POINTS_PER_PESO_REDEMPTION);
    const valorMxn =
      `${(puntos / divisorPuntos).toString()}.` +
      (puntos % divisorPuntos).toString().padStart(2, '0');

    const segmentosRendimiento = [
      {
        segmento: 'Nivel Semilla',
        rango: '$0 – $5,000 MXN',
        rendimientoAnual: '2.5% anual'
      },
      {
        segmento: 'Nivel Bronce',
        rango: '$5,001 – $20,000 MXN',
        rendimientoAnual: '4.0% anual'
      },
      {
        segmento: 'Nivel Plata',
        rango: '$20,001 – $50,000 MXN',
        rendimientoAnual: '5.5% anual'
      },
      {
        segmento: 'Nivel Oro',
        rango: '$50,001 – $100,000 MXN',
        rendimientoAnual: '7.0% anual'
      },
      {
        segmento: 'Nivel Platino',
        rango: 'Más de $100,000 MXN',
        rendimientoAnual: '8.5% anual'
      }
    ];

    const beneficiosCooperativa = [
      'Rendimientos crecientes y devengo diario de intereses sobre tus ahorros.',
      'Programa de Puntos de Lealtad (100 puntos = $1.00 MXN).',
      'Puntos extra por cada abono puntual realizado a tus préstamos.',
      'Acceso a préstamos personales con tasa fija y sin penalización por pronto pago.',
      'Talleres y eventos gratuitos de educación financiera cooperativa.'
    ];

    const catalogoHabilitado = await isAreaCatalogAvailable('Clientes');
    const promocionesVigentesRaw = catalogoHabilitado
      ? await prisma.promotions.findMany({
          where: { status: 'ACTIVE' },
          orderBy: { starts_at: 'desc' }
        })
      : [];

    const promocionesVigentes = promocionesVigentesRaw.map((p) => ({
      id: p.id.toString(),
      titulo: p.title,
      descripcion: p.message,
      inicio: p.starts_at.toISOString().split('T')[0],
      fin: p.ends_at.toISOString().split('T')[0]
    }));

    // Obtener historial detallado de movimientos de puntos del socio
    const movimientosPuntos = await prisma.loyalty_movements.findMany({
      where: { customer_id: cliente.id },
      orderBy: { created_at: 'desc' },
      take: 20
    });

    const historialPuntos = movimientosPuntos.map((m) => {
      const fechaObj = new Date(m.created_at);
      return {
        id: m.id.toString(),
        concepto: m.description,
        puntos: m.points_delta.toString(),
        tipo: m.movement_type,
        fecha: fechaObj.toISOString().slice(0, 10),
        hora: fechaObj.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
      };
    });

    return res.json(
      serializeData({
        puntosActuales: puntos.toString(),
        valorEnEfectivoMxn: valorMxn,
        reglaConversion: '100 puntos = $1.00 MXN',
        segmentosRendimiento,
        beneficiosCooperativa,
        promocionesVigentes,
        catalogoHabilitado,
        historialPuntos
      })
    );
  } catch (error: any) {
    console.error('Error en /socio/beneficios:', error);

    return res.status(500).json({
      error: 'Error al consultar beneficios: ' + error.message
    });
  }
});

/**
 * Registra solicitudes de uso de puntos que requieren revisión del personal.
 * La solicitud no reserva ni descuenta puntos.
 */
socioRouter.post('/solicitudes-puntos', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);
    if (!cliente) {
      return res.status(404).json({ error: 'Socio no localizado.' });
    }

    const actorId = await resolveActorUserId(req);
    if (!actorId) {
      return res.status(403).json({
        error: 'No se pudo identificar al usuario que registra la solicitud.'
      });
    }

    const tipo = req.body?.tipo;
    if (tipo !== 'REDUCCION_INTERESES' && tipo !== 'ABONO_CUENTA') {
      return res.status(400).json({ error: 'El tipo de solicitud no es válido.' });
    }

    const nombreCliente = [
      cliente.first_name,
      cliente.paternal_surname,
      cliente.maternal_surname
    ].filter(Boolean).join(' ');

    let asunto: string;
    let descripcion: string;
    let datosSolicitud: Record<string, string>;

    if (tipo === 'REDUCCION_INTERESES') {
      const prestamoIdRaw = String(req.body?.prestamoId || '');
      const cuentaPuntos = await prisma.loyalty_accounts.findUnique({
        where: { customer_id: cliente.id },
        select: { points_balance: true, status: true }
      });

      if (!cuentaPuntos || cuentaPuntos.status !== 'ACTIVE' || cuentaPuntos.points_balance <= 0) {
        return res.status(400).json({
          error: 'Necesitas tener puntos disponibles para solicitar la reducción de intereses.'
        });
      }

      let referenciaPrestamo = 'Próximo crédito personal';
      if (prestamoIdRaw) {
        if (!/^\d{1,20}$/.test(prestamoIdRaw)) {
          return res.status(400).json({ error: 'El préstamo seleccionado no es válido.' });
        }

        const prestamo = await prisma.loans.findFirst({
          where: {
            id: BigInt(prestamoIdRaw),
            status: 'ACTIVE',
            loan_applications: { customer_id: cliente.id }
          },
          select: { contract_number: true }
        });
        if (!prestamo) {
          return res.status(404).json({
            error: 'No se encontró el préstamo activo seleccionado.'
          });
        }
        referenciaPrestamo = prestamo.contract_number;
      }

      asunto = 'Solicitud de reducción de intereses con puntos';
      descripcion = [
        `El socio solicita revisar una reducción de tasa para: ${referenciaPrestamo}.`,
        `Saldo actual de puntos: ${cuentaPuntos.points_balance.toString()}.`,
        'La equivalencia de puntos por reducción de tasa debe definirse y aprobarse antes de descontar puntos.'
      ].join('\n');
      datosSolicitud = {
        tipo,
        prestamo: referenciaPrestamo,
        puntosDisponibles: cuentaPuntos.points_balance.toString()
      };
    } else {
      const puntosRaw = String(req.body?.puntos || '');
      const cuentaIdRaw = String(req.body?.cuentaId || '');

      if (
        !/^[1-9]\d{0,18}$/.test(puntosRaw) ||
        !/^\d{1,20}$/.test(cuentaIdRaw)
      ) {
        return res.status(400).json({
          error: 'Selecciona una cuenta e indica una cantidad válida de puntos.'
        });
      }

      const puntosSolicitados = BigInt(puntosRaw);
      const [cuentaPuntos, cuentaDestino] = await Promise.all([
        prisma.loyalty_accounts.findUnique({
          where: { customer_id: cliente.id },
          select: { points_balance: true, status: true }
        }),
        prisma.accounts.findFirst({
          where: {
            id: BigInt(cuentaIdRaw),
            customer_id: cliente.id,
            status: 'ACTIVE'
          },
          select: { id: true, account_number: true }
        })
      ]);

      if (!cuentaPuntos || cuentaPuntos.status !== 'ACTIVE') {
        return res.status(400).json({ error: 'No tienes una cuenta de puntos activa.' });
      }
      if (puntosSolicitados > cuentaPuntos.points_balance) {
        return res.status(400).json({ error: 'No tienes suficientes puntos para esa solicitud.' });
      }
      if (!cuentaDestino) {
        return res.status(404).json({ error: 'La cuenta de abono no está disponible.' });
      }

      const pesos = puntosSolicitados / BigInt(PROJECT_PARAMETERS.LOYALTY.POINTS_PER_PESO_REDEMPTION);
      const centavos = (puntosSolicitados % BigInt(PROJECT_PARAMETERS.LOYALTY.POINTS_PER_PESO_REDEMPTION))
        .toString()
        .padStart(2, '0');
      const valorMxn = `${pesos.toString()}.${centavos}`;

      asunto = 'Solicitud de abono de puntos a cuenta';
      descripcion = [
        `El socio solicita abonar ${puntosSolicitados.toString()} puntos (${valorMxn} MXN) a la cuenta ${cuentaDestino.account_number}.`,
        'El abono requiere aprobación del supervisor. Los puntos no se reservan ni se descuentan al registrar esta solicitud.',
        `Saldo de puntos al solicitar: ${cuentaPuntos.points_balance.toString()}.`
      ].join('\n');
      datosSolicitud = {
        tipo,
        cuenta: cuentaDestino.account_number,
        puntosSolicitados: puntosSolicitados.toString(),
        valorMxn
      };
    }

    const notificacion = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const creada = await tx.customer_notifications.create({
        data: {
          customer_id: cliente.id,
          title: `[DUDA][Beneficios y promociones][${nombreCliente}] ${asunto}`,
          message: descripcion,
          notification_type: 'GENERAL',
          status: 'QUEUED'
        }
      });

      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'customer_notifications',
        entityPk: creada.id,
        action: 'INSERT',
        newData: {
          customer_id: cliente.id.toString(),
          title: creada.title,
          ...datosSolicitud
        }
      });

      return creada;
    });

    return res.status(201).json({
      ok: true,
      solicitudId: notificacion.id.toString(),
      estado: 'PENDIENTE',
      puntosDescontados: '0',
      mensaje: 'La solicitud se envió al supervisor. No se descontaron puntos.'
    });
  } catch (error: any) {
    console.error('Error al registrar solicitud de puntos:', error);
    return res.status(500).json({
      error: 'No se pudo registrar la solicitud de puntos.'
    });
  }
});

/**
 * GET /api/socio/notificaciones
 * Consulta de notificaciones del socio.
 */
socioRouter.get('/notificaciones', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);

    if (!cliente) {
      return res.status(404).json({
        error: 'Socio no localizado.'
      });
    }

    const notificaciones = await prisma.customer_notifications.findMany({
      where: {
        customer_id: cliente.id
      },
      orderBy: {
        created_at: 'desc'
      }
    });

    const formateadas = notificaciones.map((notificacion) => {
      const duda = parsearDuda(notificacion);
      const esDuda = notificacion.title.startsWith('[DUDA]');
      const titleSinPrefijo = notificacion.title.replace(
        /^\[DUDA\]\[[^\]]+\]\[[^\]]+\]\s*/,
        ''
      );
      const fecha = new Date(notificacion.created_at);
      return {
        id: notificacion.id.toString(),
        titulo: esDuda ? duda.asunto : titleSinPrefijo,
        mensaje: esDuda ? duda.mensaje : notificacion.message,
        respuesta: esDuda ? duda.respuesta : '',
        categoria: esDuda ? duda.categoria : '',
        tipo: notificacion.notification_type,
        fecha: fecha.toISOString().slice(0, 10),
        hora: fecha.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit'
        }),
        leida: notificacion.status === 'READ'
      };
    });

    return res.json(serializeData(formateadas));
  } catch (error: any) {
    console.error('Error en /socio/notificaciones:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudieron consultar tus notificaciones.');
    return res.status(clean.status).json({ error: clean.message });
  }
});

socioRouter.patch('/notificaciones/leer-todas', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);
    if (!cliente) {
      return res.status(404).json({ error: 'Socio no localizado.' });
    }

    const actorId = await obtenerActorSocio(req, cliente.id);
    if (!actorId) {
      return res.status(403).json({ error: 'No se pudo validar la sesión del socio.' });
    }

    const actualizadas = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const pendientes = await tx.customer_notifications.findMany({
        where: {
          customer_id: cliente.id,
          status: { in: ['QUEUED', 'SENT', 'FAILED'] }
        },
        select: { id: true, title: true, status: true }
      });
      const ahora = new Date();

      for (const notificacion of pendientes) {
        await tx.customer_notifications.update({
          where: { id: notificacion.id },
          data: {
            status: 'READ',
            read_at: ahora,
            ...(notificacion.status === 'QUEUED' ? { sent_at: ahora } : {})
          }
        });
        await writeAuditLog({
          db: tx,
          actorUserId: actorId,
          entityName: 'customer_notifications',
          entityPk: notificacion.id,
          action: 'UPDATE',
          oldData: { status: notificacion.status },
          newData: { status: 'READ', customer_id: cliente.id.toString() }
        });
      }

      return pendientes.length;
    });

    return res.json({ ok: true, actualizadas });
  } catch (error: any) {
    console.error('Error al marcar notificaciones como leídas:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudieron actualizar tus notificaciones.');
    return res.status(clean.status).json({ error: clean.message });
  }
});

socioRouter.patch('/notificaciones/:id/leer', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);
    if (!cliente) {
      return res.status(404).json({ error: 'Socio no localizado.' });
    }

    const notificationId = String(req.params.id || '');
    if (!/^\d{1,20}$/.test(notificationId)) {
      return res.status(400).json({ error: 'El identificador de notificación no es válido.' });
    }

    const actorId = await obtenerActorSocio(req, cliente.id);
    if (!actorId) {
      return res.status(403).json({ error: 'No se pudo validar la sesión del socio.' });
    }

    const actualizada = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const notificacion = await tx.customer_notifications.findFirst({
        where: {
          id: BigInt(notificationId),
          customer_id: cliente.id
        }
      });
      if (!notificacion) return null;
      if (notificacion.status === 'READ') return notificacion;

      const ahora = new Date();
      const cambio = await tx.customer_notifications.update({
        where: { id: notificacion.id },
        data: {
          status: 'READ',
          read_at: ahora,
          ...(notificacion.status === 'QUEUED' ? { sent_at: ahora } : {})
        }
      });
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'customer_notifications',
        entityPk: notificacion.id,
        action: 'UPDATE',
        oldData: { status: notificacion.status },
        newData: { status: 'READ', customer_id: cliente.id.toString() }
      });
      return cambio;
    });

    if (!actualizada) {
      return res.status(404).json({ error: 'No se encontró la notificación del socio.' });
    }
    return res.json({ ok: true, id: actualizada.id.toString(), leida: true });
  } catch (error: any) {
    console.error('Error al marcar notificación como leída:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudo actualizar la notificación.');
    return res.status(clean.status).json({ error: clean.message });
  }
});

socioRouter.get('/dudas', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);
    if (!cliente) {
      return res.status(404).json({ error: 'Socio no localizado.' });
    }

    const dudas = await prisma.customer_notifications.findMany({
      where: {
        customer_id: cliente.id,
        title: { startsWith: '[DUDA]' }
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }]
    });
    return res.json(serializeData(dudas.map(parsearDuda)));
  } catch (error: any) {
    console.error('Error al consultar dudas del socio:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudieron consultar tus dudas.');
    return res.status(clean.status).json({ error: clean.message });
  }
});

socioRouter.post('/dudas', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);
    if (!cliente) {
      return res.status(404).json({ error: 'Socio no localizado.' });
    }

    const categoria = typeof req.body?.categoria === 'string' ? req.body.categoria.trim() : '';
    const asunto = typeof req.body?.asunto === 'string' ? req.body.asunto.trim() : '';
    const mensaje = typeof req.body?.descripcion === 'string'
      ? req.body.descripcion.trim()
      : typeof req.body?.mensaje === 'string'
        ? req.body.mensaje.trim()
        : '';
    if (
      categoria.length < 2 ||
      categoria.length > 50 ||
      /[\[\]]/.test(categoria) ||
      asunto.length < 3 ||
      asunto.length > 100 ||
      !mensaje ||
      mensaje.length > 1800 ||
      mensaje.includes('---RESPUESTA---')
    ) {
      return res.status(400).json({ error: 'Categoría, asunto y mensaje válidos son obligatorios.' });
    }

    const actorId = await obtenerActorSocio(req, cliente.id);
    if (!actorId) {
      return res.status(403).json({ error: 'No se pudo validar la sesión del socio.' });
    }

    const nombre = [
      cliente.first_name,
      cliente.paternal_surname,
      cliente.maternal_surname
    ].filter(Boolean).join(' ');
    const titulo = `[DUDA][${categoria}][${nombre}] ${asunto}`;
    if (titulo.length > 180) {
      return res.status(400).json({ error: 'El asunto y la categoría exceden el límite permitido.' });
    }

    const duda = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const creada = await tx.customer_notifications.create({
        data: {
          customer_id: cliente.id,
          title: titulo,
          message: mensaje,
          notification_type: 'GENERAL',
          status: 'QUEUED'
        }
      });
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'customer_notifications',
        entityPk: creada.id,
        action: 'INSERT',
        newData: {
          customer_id: cliente.id.toString(),
          title: creada.title,
          message: creada.message
        }
      });
      return creada;
    });

    return res.status(201).json(serializeData(parsearDuda(duda)));
  } catch (error: any) {
    console.error('Error al registrar duda del socio:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudo registrar tu consulta.');
    return res.status(clean.status).json({ error: clean.message });
  }
});

socioRouter.get('/citas', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);
    if (!cliente) {
      return res.status(404).json({ error: 'Socio no localizado.' });
    }

    const turnos = await prisma.service_turns.findMany({
      where: {
        customer_id: cliente.id,
        notes: { startsWith: 'CITA_SOLICITADA|' }
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }]
    });
    return res.json(serializeData(
      turnos.map(parsearCitaTurno).filter((cita) => cita !== null)
    ));
  } catch (error: any) {
    console.error('Error al consultar citas del socio:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudieron consultar tus citas.');
    return res.status(clean.status).json({ error: clean.message });
  }
});

socioRouter.post('/citas', async (req: Request, res: Response) => {
  try {
    const cliente = await obtenerClienteObjetivo(req);
    if (!cliente) {
      return res.status(404).json({ error: 'Socio no localizado.' });
    }

    const fecha = typeof req.body?.fecha === 'string' ? req.body.fecha.trim() : '';
    const hora = typeof req.body?.hora === 'string' ? req.body.hora.trim() : '';
    const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo.trim() : '';
    const fechaParsed = /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? new Date(`${fecha}T00:00:00.000Z`) : null;
    if (
      !fechaParsed ||
      Number.isNaN(fechaParsed.getTime()) ||
      fechaParsed.toISOString().slice(0, 10) !== fecha ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hora) ||
      motivo.length < 2 ||
      motivo.length > 220
    ) {
      return res.status(400).json({ error: 'Motivo, fecha y hora de cita válidos son obligatorios.' });
    }

    const actorId = await obtenerActorSocio(req, cliente.id);
    if (!actorId) {
      return res.status(403).json({ error: 'No se pudo validar la sesión del socio.' });
    }
    const [branch, turnType] = await Promise.all([
      prisma.branches.findFirst({
        where: { is_active: true },
        orderBy: { id: 'asc' }
      }),
      prisma.turn_types.findFirst({
        where: { code: 'TRAM-CONSULTA', service_area: 'DESK', is_active: true }
      })
    ]);
    if (!branch || !turnType) {
      return res.status(503).json({ error: 'El servicio de citas no está disponible en este momento.' });
    }

    const nombre = [
      cliente.first_name,
      cliente.paternal_surname,
      cliente.maternal_surname
    ].filter(Boolean).join(' ');
    const datosCita = { fecha, hora, motivo };
    const nota = `CITA_SOLICITADA|${JSON.stringify(datosCita)}`;
    if (nota.length > 500) {
      return res.status(400).json({ error: 'El motivo de la cita es demasiado extenso.' });
    }

    const cita = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const turno = await tx.service_turns.create({
        data: {
          branch_id: branch.id,
          customer_id: cliente.id,
          turn_type_id: turnType.id,
          priority_snapshot: turnType.priority,
          service_area_snapshot: 'DESK',
          status: 'WAITING',
          notes: nota
        }
      });
      const notificacion = await tx.customer_notifications.create({
        data: {
          customer_id: cliente.id,
          title: 'Cita de asesoría solicitada',
          message: `Tu solicitud de cita para el ${fecha} a las ${hora} fue recibida. Motivo: ${motivo}`,
          notification_type: 'GENERAL',
          status: 'QUEUED'
        }
      });
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'service_turns',
        entityPk: turno.id,
        action: 'INSERT',
        newData: {
          customer_id: cliente.id.toString(),
          branch_id: branch.id,
          turn_type_id: turnType.id,
          service_area_snapshot: 'DESK',
          notes: nota
        }
      });
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'customer_notifications',
        entityPk: notificacion.id,
        action: 'INSERT',
        newData: {
          customer_id: cliente.id.toString(),
          title: notificacion.title
        }
      });
      return turno;
    });

    return res.status(201).json(serializeData({
      id: cita.id.toString(),
      ...datosCita,
      estado: 'Pendiente',
      fechaSolicitud: cita.created_at
    }));
  } catch (error: any) {
    console.error('Error al registrar cita del socio:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudo registrar tu cita.');
    return res.status(clean.status).json({ error: clean.message });
  }
});
