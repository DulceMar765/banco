
import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { PROJECT_PARAMETERS } from '../config/parameters.js';
import { serializeData } from '../utils/serializer.js';
import {
  isAreaCatalogAvailable,
  resolveActorUserId,
  setMysqlSessionActor,
  writeAuditLog
} from '../utils/systemState.js';

export const socioRouter = Router();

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

  const email = String(rawEmail).trim().toLowerCase();
  const customerIdStr = String(rawCustomerId || '').trim();

  if (!email && !/^\d+$/.test(customerIdStr)) {
    return null;
  }

  const orConditions: any[] = [];
  if (email) {
    orConditions.push(
      { email },
      { username: email },
      { customers: { email } }
    );
  }
  if (/^\d+$/.test(customerIdStr)) {
    orConditions.push({ customer_id: BigInt(customerIdStr) });
  }

  const appUser = await prisma.app_users.findFirst({
    where: {
      OR: orConditions,
      is_enabled: true
    },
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
 * 3. Solicitudes de préstamo enviadas, en revisión o aprobadas.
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

    // SOLICITUDES QUE TODAVÍA NO SON CONTRATOS DE PRÉSTAMO
    const solicitudesRaw = await prisma.loan_applications.findMany({
      where: {
        customer_id: cliente.id,
        status: {
          in: [
            'SUBMITTED',
            'UNDER_REVIEW',
            'APPROVED'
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
        solicitudes,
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

    const formateadas = notificaciones.map((notificacion) => ({
      id: notificacion.id.toString(),
      titulo: notificacion.title,
      mensaje: notificacion.message,
      tipo: notificacion.notification_type,
      fecha: notificacion.created_at.toISOString().slice(0, 10),
      hora: new Date(
        notificacion.created_at
      ).toLocaleTimeString('es-MX', {
        hour: '2-digit',
        minute: '2-digit'
      }),
      leida: notificacion.status === 'READ'
    }));

    return res.json(serializeData(formateadas));
  } catch (error: any) {
    console.error('Error en /socio/notificaciones:', error);

    return res.status(500).json({
      error: 'Error al consultar notificaciones: ' + error.message
    });
  }
});
