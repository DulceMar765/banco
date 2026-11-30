import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';
import {
  getMysqlConnectionId,
  resolveActorUserId,
  sanitizeErrorMessage,
  setMysqlSessionActor
} from '../utils/systemState.js';

export const clientesRouter = Router();

type CuotaPendiente = {
  scheduled_principal: Prisma.Decimal;
  scheduled_interest: Prisma.Decimal;
  late_fee_due: Prisma.Decimal;
  principal_paid: Prisma.Decimal;
  interest_paid: Prisma.Decimal;
  late_fee_paid: Prisma.Decimal;
  due_date: Date;
};

type PrestamoVigente = {
  id: bigint;
  contract_number: string;
  principal_balance: Prisma.Decimal;
  annual_interest_rate: Prisma.Decimal;
  status: string;
  loan_installments: CuotaPendiente[];
};

type SolicitudConPrestamo = {
  financial_products: { name: string };
  loans: PrestamoVigente | null;
};

type EstadoCliente = 'ACTIVE' | 'PENDING' | 'REJECTED' | 'INACTIVE' | 'BLOCKED';

function resumirPrestamos(solicitudes: SolicitudConPrestamo[]) {
  const activos = solicitudes.flatMap((solicitud) =>
    solicitud.loans?.status === 'ACTIVE'
      ? [{ loan: solicitud.loans, producto: solicitud.financial_products }]
      : []
  );

  const montoCuotaPendiente = (cuota?: CuotaPendiente) => {
    if (!cuota) return new Prisma.Decimal(0);

    const saldo = new Prisma.Decimal(cuota.scheduled_principal)
      .minus(cuota.principal_paid)
      .plus(cuota.scheduled_interest)
      .minus(cuota.interest_paid)
      .plus(cuota.late_fee_due)
      .minus(cuota.late_fee_paid);

    return saldo.greaterThan(0) ? saldo : new Prisma.Decimal(0);
  };

  const saldoTotal = activos.reduce(
    (total, { loan }) => total.plus(loan.principal_balance),
    new Prisma.Decimal(0)
  );
  const compromisosMensuales = activos.reduce(
    (total, { loan }) =>
      total.plus(montoCuotaPendiente(loan.loan_installments[0])),
    new Prisma.Decimal(0)
  );

  const productos = activos.map(({ loan, producto }) => {
    const siguienteCuota = loan.loan_installments[0];
    return {
      id: loan.id.toString(),
      tipo: 'Préstamo',
      nombre: producto.name,
      numeroPrestamo: loan.contract_number,
      saldo: loan.principal_balance.toNumber(),
      pagoMensual: montoCuotaPendiente(siguienteCuota).toNumber(),
      tasa: new Prisma.Decimal(loan.annual_interest_rate).mul(100).toNumber(),
      frecuencia: 'Mensual',
      fechaPago: siguienteCuota?.due_date.toISOString().split('T')[0] || '',
      estado: loan.status
    };
  });

  return {
    saldoTotal,
    compromisosMensuales,
    productos
  };
}

function normalizarCampo(campo: unknown) {
  if (typeof campo !== 'string') return null;
  const clave = campo
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '');

  const campos: Record<string, { columna: string; etiqueta: string }> = {
    telefono: { columna: 'phone', etiqueta: 'Teléfono' },
    phone: { columna: 'phone', etiqueta: 'Teléfono' },
    correo: { columna: 'email', etiqueta: 'Correo electrónico' },
    correoelectronico: { columna: 'email', etiqueta: 'Correo electrónico' },
    email: { columna: 'email', etiqueta: 'Correo electrónico' },
    direccion: { columna: 'address_line', etiqueta: 'Dirección' },
    address: { columna: 'address_line', etiqueta: 'Dirección' },
    address_line: { columna: 'address_line', etiqueta: 'Dirección' },
    ingresos: { columna: 'income', etiqueta: 'Ingresos mensuales' },
    ingresosmensuales: { columna: 'income', etiqueta: 'Ingresos mensuales' },
    income: { columna: 'income', etiqueta: 'Ingresos mensuales' },
    estado: { columna: 'status', etiqueta: 'Estado' },
    status: { columna: 'status', etiqueta: 'Estado' },
    tasadeinteresanual: { columna: 'audit_only', etiqueta: 'Tasa de Interés Anual' },
    tasadeinteres: { columna: 'audit_only', etiqueta: 'Tasa de Interés' },
    tasa: { columna: 'audit_only', etiqueta: 'Tasa de Interés Anual' },
    frecuenciadepago: { columna: 'audit_only', etiqueta: 'Frecuencia de pago' },
    frecuencia: { columna: 'audit_only', etiqueta: 'Frecuencia de pago' },
    fechalimitedepago: { columna: 'audit_only', etiqueta: 'Fecha límite de pago' },
    fechalimite: { columna: 'audit_only', etiqueta: 'Fecha límite de pago' },
    montodecuota: { columna: 'audit_only', etiqueta: 'Monto de cuota' },
    cuota: { columna: 'audit_only', etiqueta: 'Monto de cuota' },
    plazo: { columna: 'audit_only', etiqueta: 'Plazo' }
  };

  return campos[clave] || null;
}

/**
 * GET /api/clientes
 * Directorio general de clientes con búsqueda por nombre, RFC, CURP o número de cuenta.
 * Retorna datos generales, capacidad de pago y resumen de productos financieros.
 */
clientesRouter.get('/', async (req: Request, res: Response) => {
  try {
    const q = String(req.query.q || '').trim();

    const whereClause: any = q
      ? {
          OR: [
            { first_name: { contains: q } },
            { paternal_surname: { contains: q } },
            { rfc: { contains: q } },
            { curp: { contains: q } },
            { email: { contains: q } },
            {
              accounts: {
                some: {
                  account_number: { contains: q }
                }
              }
            }
          ]
        }
      : {};

    const clientes = await prisma.customers.findMany({
      where: whereClause,
      include: {
        customer_income_records: {
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          take: 1
        },
        accounts: {
          include: {
            financial_products: true
          }
        },
        loan_applications: {
          include: {
            financial_products: true,
            loans: {
              include: {
                loan_installments: {
                  where: { status: { in: ['OPEN', 'PARTIAL'] } },
                  orderBy: { due_date: 'asc' }
                }
              }
            }
          }
        }
      },
      orderBy: { created_at: 'desc' }
    });

    const resultado = clientes.map((c) => {
      const income = c.customer_income_records[0];
      const ingresos = income ? Number(income.monthly_amount) : 0;
      const resumenPrestamos = resumirPrestamos(c.loan_applications);
      const gastos = resumenPrestamos.compromisosMensuales.toNumber();
      const otrasDeudas = resumenPrestamos.saldoTotal.toNumber();

      const productos = [
        ...c.accounts.map((a) => ({
          id: a.id.toString(),
          tipo: a.financial_products.product_type === 'DEPOSIT_ACCOUNT' ? 'Cuenta bancaria' : 'Ahorro',
          nombre: a.financial_products.name,
          numeroCuenta: a.account_number,
          saldo: Number(a.balance),
          estado: a.status
        })),
        ...resumenPrestamos.productos
      ];

      const nombreCompleto = [c.first_name, c.middle_name, c.paternal_surname, c.maternal_surname]
        .filter(Boolean)
        .join(' ');

      const estadoLegible =
        c.status === 'ACTIVE'
          ? 'Activo'
          : c.status === 'BLOCKED'
          ? 'Suspendido'
          : c.status === 'REJECTED'
          ? 'Rechazado'
          : 'En revisión';

      return {
        id: c.id.toString(),
        nombre: nombreCompleto,
        rfc: c.rfc || '',
        curp: c.curp || '',
        correo: c.email || '',
        telefono: c.phone || '',
        fechaRegistro: c.created_at.toISOString().split('T')[0],
        ingresos,
        gastos,
        otrasDeudas,
        estado: estadoLegible,
        statusRaw: c.status,
        direccion: c.address_line || '',
        productos
      };
    });

    res.json(serializeData(resultado));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/clientes
 * Alta de un nuevo socio en el sistema.
 */
clientesRouter.post('/', async (req: Request, res: Response) => {
  try {
    const {
      nombre,
      primerNombre,
      apellidoPaterno,
      apellidoMaterno,
      correo,
      telefono,
      rfc,
      curp,
      direccion,
      ingresos,
      ingreso,
      tipoIngreso,
      documentos,
      ejecutivoUserId
    } = req.body;

    const nombreCompleto = nombre || [primerNombre, apellidoPaterno, apellidoMaterno].filter(Boolean).join(' ');
    if (!nombreCompleto.trim()) {
      return res.status(400).json({ error: 'El nombre del cliente es obligatorio.' });
    }

    const emailTrim = (correo || '').trim().toLowerCase() || null;
    const rfcTrim = (rfc || '').trim().toUpperCase() || null;
    const curpTrim = (curp || '').trim().toUpperCase() || null;

    if (emailTrim) {
      const existeEmail = await prisma.customers.findFirst({ where: { email: emailTrim } });
      if (existeEmail) {
        return res.status(409).json({ error: 'Ya existe un socio registrado con este correo electrónico.' });
      }
    }
    if (rfcTrim) {
      const existeRfc = await prisma.customers.findFirst({ where: { rfc: rfcTrim } });
      if (existeRfc) {
        return res.status(409).json({ error: 'Ya existe un socio registrado con este RFC.' });
      }
    }
    if (curpTrim) {
      const existeCurp = await prisma.customers.findFirst({ where: { curp: curpTrim } });
      if (existeCurp) {
        return res.status(409).json({ error: 'Ya existe un socio registrado con esta CURP.' });
      }
    }

    const partes = nombreCompleto.trim().split(/\s+/).filter(Boolean);
    const fName = primerNombre || (partes.length > 2 ? partes.slice(0, partes.length - 2).join(' ') : partes[0]);
    const pSurname = apellidoPaterno || (partes.length >= 2 ? partes[partes.length - (partes.length > 2 ? 2 : 1)] : 'Pendiente');
    const mSurname = apellidoMaterno || (partes.length > 2 ? partes[partes.length - 1] : null);

    const userId = ejecutivoUserId ? BigInt(ejecutivoUserId) : BigInt(1);
    const montoIngreso = Number(ingreso || ingresos || 0);

    const resultadoCliente = await prisma.$transaction(async (tx) => {
      const anio = new Date().getFullYear();
      const countTotal = await tx.customers.count();
      const customerNumber = `CTE-${anio}-${String(countTotal + 1).padStart(4, '0')}`;

      const nuevoCliente = await tx.customers.create({
        data: {
          customer_number: customerNumber,
          first_name: fName,
          paternal_surname: pSurname,
          maternal_surname: mSurname,
          email: emailTrim,
          phone: telefono?.trim() || null,
          rfc: rfcTrim,
          curp: curpTrim,
          address_line: direccion?.trim() || null,
          status: 'ACTIVE'
        }
      });

      if (montoIngreso > 0) {
        await tx.customer_income_records.create({
          data: {
            customer_id: nuevoCliente.id,
            monthly_amount: montoIngreso,
            is_declared: tipoIngreso !== 'Comprobable',
            income_source: tipoIngreso === 'Comprobable' ? 'Ingresos Comprobables' : 'Ingresos Declarados',
            verified: tipoIngreso === 'Comprobable',
            valid_from: new Date(),
            created_by: userId
          }
        });
      }

      let productoCuenta = await tx.financial_products.findFirst({
        where: { product_type: 'DEPOSIT_ACCOUNT', is_active: true }
      });

      if (!productoCuenta) {
        productoCuenta = await tx.financial_products.create({
          data: {
            code: 'CTA-AHORRO-01',
            name: 'Cuenta de Ahorro Básica',
            product_type: 'DEPOSIT_ACCOUNT',
            description: 'Cuenta básica de ahorro y operaciones',
            minimum_amount: 0.0,
            default_annual_rate: 0.02,
            is_active: true
          }
        });
      }

      let nextSeq = BigInt(countTotal + 1);
      try {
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
      } catch {
        // Fallback
      }

      const anioCorto = String(anio).substring(2);
      const numeroCuenta = `CTA${anioCorto}${String(nextSeq).padStart(10, '0')}`;

      const cuentaCreada = await tx.accounts.create({
        data: {
          account_number: numeroCuenta,
          customer_id: nuevoCliente.id,
          product_id: productoCuenta.id,
          balance: 0.0,
          status: 'ACTIVE',
          created_by_user_id: userId
        }
      });

      // Inscripción automática a lealtad
      await tx.loyalty_accounts.upsert({
        where: { customer_id: nuevoCliente.id },
        update: {},
        create: {
          customer_id: nuevoCliente.id,
          points_balance: BigInt(0),
          status: 'ACTIVE'
        }
      });

      return {
        id: nuevoCliente.id.toString(),
        nombre: [fName, pSurname, mSurname].filter(Boolean).join(' '),
        correo: emailTrim || '',
        telefono: telefono || '',
        cuenta: cuentaCreada.account_number,
        estado: 'Activo',
        rfc: rfcTrim || '',
        curp: curpTrim || '',
        direccion: direccion || '',
        ingresos: montoIngreso,
        documentos: documentos || {}
      };
    });

    res.status(201).json(serializeData(resultadoCliente));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/clientes/:id
 * Detalle completo de un socio: información financiera, cuentas y solicitudes de préstamo.
 */
clientesRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const clienteId = BigInt(req.params.id);

    const c = await prisma.customers.findUnique({
      where: { id: clienteId },
      include: {
        customer_income_records: {
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          take: 1
        },
        accounts: {
          include: {
            financial_products: true
          }
        },
        loan_applications: {
          include: {
            financial_products: true,
            loans: {
              include: {
                loan_installments: {
                  where: { status: { in: ['OPEN', 'PARTIAL'] } },
                  orderBy: { due_date: 'asc' }
                }
              }
            }
          }
        }
      }
    });

    if (!c) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    const income = c.customer_income_records[0];
    const ingresos = income ? Number(income.monthly_amount) : 0;
    const resumenPrestamos = resumirPrestamos(c.loan_applications);
    const gastos = resumenPrestamos.compromisosMensuales.toNumber();
    const otrasDeudas = resumenPrestamos.saldoTotal.toNumber();

    const nombreCompleto = [c.first_name, c.middle_name, c.paternal_surname, c.maternal_surname]
      .filter(Boolean)
      .join(' ');

    res.json(
      serializeData({
        id: c.id.toString(),
        nombre: nombreCompleto,
        rfc: c.rfc || '',
        curp: c.curp || '',
        correo: c.email || '',
        telefono: c.phone || '',
        direccion: c.address_line || '',
        fechaRegistro: c.created_at.toISOString().split('T')[0],
        ingresos,
        gastos,
        otrasDeudas,
        estado: c.status,
        statusRaw: c.status,
        productos: [
          ...c.accounts.map((account) => ({
            id: account.id.toString(),
            tipo:
              account.financial_products.product_type === 'DEPOSIT_ACCOUNT'
                ? 'Cuenta bancaria'
                : 'Ahorro',
            nombre: account.financial_products.name,
            numeroCuenta: account.account_number,
            saldo: Number(account.balance),
            estado: account.status
          })),
          ...resumenPrestamos.productos
        ],
        cuentas: c.accounts,
        solicitudesPrestamo: c.loan_applications
      })
    );
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/clientes/:id/modificaciones
 * Bitácora acumulativa e inmutable de modificaciones realizadas por supervisores
 * a las condiciones de pago y datos financieros del socio (Sección 5.1 de AGENTS.md).
 */
clientesRouter.get('/:id/modificaciones', async (req: Request, res: Response) => {
  try {
    const clienteId = BigInt(req.params.id);

    const logs = await prisma.audit_logs.findMany({
      where: {
        entity_name: 'customers',
        entity_pk: clienteId.toString()
      },
      orderBy: { occurred_at: 'desc' }
    });

    const historial = logs.map((log) => {
      let supervisorNombre = 'Supervisor de Sucursal';
      let motivo = 'Ajuste de condiciones de socio';
      let campo = 'Modificación de condición';
      let anterior = '';
      let nuevo = '';

      try {
        const parsedNew = typeof log.new_data === 'string' ? JSON.parse(log.new_data) : log.new_data;
        const parsedOld = typeof log.old_data === 'string' ? JSON.parse(log.old_data) : log.old_data;
        if (parsedNew) {
          campo = parsedNew.campo || campo;
          nuevo = parsedNew.nuevo || '';
          motivo = parsedNew.motivo || motivo;
          supervisorNombre = parsedNew.supervisor || supervisorNombre;
        }
        if (parsedOld) {
          anterior = parsedOld.anterior || '';
        }
      } catch {
        // Fallback
      }

      return {
        id: log.id.toString(),
        clienteId: clienteId.toString(),
        campo,
        anterior,
        nuevo,
        supervisor: supervisorNombre,
        fecha: log.occurred_at.toISOString().replace('T', ' ').substring(0, 19),
        motivo
      };
    });

    res.json(serializeData(historial));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/clientes/:id/modificaciones
 * Registro inmutable de una nueva modificación por parte del supervisor.
 * Aplica regla estricta: acumulativo, no borra ni sobreescribe registros previos.
 */
clientesRouter.post('/:id/modificaciones', async (req: Request, res: Response) => {
  try {
    const clienteId = BigInt(req.params.id);
    const { campo, anterior, nuevo, motivo, supervisorNombre } = req.body;
    const campoModificado = normalizarCampo(campo);

    if (!campoModificado || nuevo === undefined || nuevo === null ||
      typeof motivo !== 'string' || !motivo.trim()) {
      return res.status(400).json({
        error: 'Campo no permitido o datos incompletos. Se requiere un valor y motivo obligatorio.'
      });
    }

    let valorNuevo: string | null = null;
    let ingresoNuevo: Prisma.Decimal | null = null;
    let estadoNuevo: EstadoCliente | null = null;

    if (campoModificado.columna === 'status') {
      const estados: EstadoCliente[] = [
        'ACTIVE',
        'PENDING',
        'REJECTED',
        'INACTIVE',
        'BLOCKED'
      ];
      const estado = estados.find(
        (valor) => valor === String(nuevo).trim().toUpperCase()
      );
      if (!estado) {
        return res.status(400).json({ error: 'El estado del cliente no es válido.' });
      }
      estadoNuevo = estado;
      valorNuevo = estado;
    } else if (campoModificado.columna === 'income') {
      try {
        ingresoNuevo = new Prisma.Decimal(String(nuevo));
      } catch {
        return res.status(400).json({ error: 'El ingreso mensual debe ser un monto válido.' });
      }
      if (
        !ingresoNuevo.isFinite() ||
        ingresoNuevo.isNegative() ||
        ingresoNuevo.decimalPlaces() > 2
      ) {
        return res.status(400).json({
          error: 'El ingreso mensual debe ser un monto no negativo con hasta dos decimales.'
        });
      }
      valorNuevo = ingresoNuevo.toFixed(2);
    } else {
      valorNuevo = String(nuevo).trim();
      if (campoModificado.columna === 'audit_only' && !valorNuevo) {
        return res.status(400).json({ error: 'El nuevo valor contractual es obligatorio.' });
      }
      if (campoModificado.columna === 'email') {
        valorNuevo = valorNuevo.toLowerCase();
        if (valorNuevo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valorNuevo)) {
          return res.status(400).json({ error: 'El correo electrónico no es válido.' });
        }
      }
    }

    const actorId = await resolveActorUserId(req);
    const resultado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);

      const cliente = await tx.customers.findUnique({
        where: { id: clienteId },
        include: {
          customer_income_records: {
            orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
            take: 1
          }
        }
      });
      if (!cliente) return { noEncontrado: true as const };

      let valorAnterior: string;
      switch (campoModificado.columna) {
        case 'phone':
          valorAnterior = cliente.phone || '';
          break;
        case 'email':
          valorAnterior = cliente.email || '';
          break;
        case 'address_line':
          valorAnterior = cliente.address_line || '';
          break;
        case 'status':
          valorAnterior = cliente.status;
          break;
        case 'audit_only':
          valorAnterior =
            typeof anterior === 'string' && anterior.trim() ? anterior.trim() : 'Valor previo';
          break;
        default:
          valorAnterior =
            cliente.customer_income_records[0]?.monthly_amount.toFixed(2) || '0.00';
      }

      const valorAnteriorNormalizado =
        campoModificado.columna === 'email'
          ? valorAnterior.toLowerCase()
          : valorAnterior;
      if (campoModificado.columna !== 'audit_only' && valorAnteriorNormalizado === valorNuevo) {
        return { sinCambios: true as const };
      }
      if (
        campoModificado.columna === 'audit_only' &&
        typeof anterior === 'string' &&
        anterior.trim() === valorNuevo
      ) {
        return { sinCambios: true as const };
      }

      switch (campoModificado.columna) {
        case 'phone':
          await tx.customers.update({
            where: { id: clienteId },
            data: { phone: valorNuevo || null }
          });
          break;
        case 'email':
          await tx.customers.update({
            where: { id: clienteId },
            data: { email: valorNuevo || null }
          });
          break;
        case 'address_line':
          await tx.customers.update({
            where: { id: clienteId },
            data: { address_line: valorNuevo || null }
          });
          break;
        case 'status':
          if (!estadoNuevo) {
            throw new Error('No se pudo validar el estado solicitado.');
          }
          await tx.customers.update({
            where: { id: clienteId },
            data: { status: estadoNuevo }
          });
          break;
        case 'income':
          if (!ingresoNuevo) {
            throw new Error('No se pudo validar el ingreso solicitado.');
          }
          await tx.customer_income_records.create({
            data: {
              customer_id: clienteId,
              monthly_amount: ingresoNuevo,
              is_declared: true,
              income_source: 'Actualización de ingresos del socio',
              verified: false,
              valid_from: new Date(),
              created_by: actorId
            }
          });
          break;
        case 'audit_only':
          break;
      }

      const connectionId = await getMysqlConnectionId(tx);
      const auditRecord = await tx.audit_logs.create({
        data: {
          actor_user_id: actorId,
          entity_name: 'customers',
          entity_pk: clienteId.toString(),
          action: 'UPDATE',
          old_data: JSON.stringify({
            campo: campoModificado.etiqueta,
            anterior: valorAnterior
          }),
          new_data: JSON.stringify({
            campo: campoModificado.etiqueta,
            nuevo: valorNuevo,
            motivo: motivo.trim(),
            supervisor: typeof supervisorNombre === 'string' && supervisorNombre.trim()
              ? supervisorNombre.trim()
              : 'Supervisor'
          }),
          connection_id: connectionId
        }
      });

      return {
        auditRecord,
        noEncontrado: false as const,
        sinCambios: false as const
      };
    });

    if ('noEncontrado' in resultado && resultado.noEncontrado) {
      return res.status(404).json({ error: 'Cliente no encontrado.' });
    }
    if ('sinCambios' in resultado && resultado.sinCambios) {
      return res.status(400).json({ error: 'No se detectaron cambios en el campo seleccionado.' });
    }

    const auditRecord = resultado.auditRecord;
    res.status(201).json(
      serializeData({
        mensaje: 'Modificación registrada exitosamente en el historial acumulativo.',
        id: auditRecord.id.toString(),
        fecha: auditRecord.occurred_at
      })
    );
  } catch (error: any) {
    console.error('Error al aplicar modificación del cliente:', error);
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo aplicar la modificación del cliente.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});
