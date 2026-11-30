
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma.js';
import { PROJECT_PARAMETERS } from '../config/parameters.js';
import { serializeData } from '../utils/serializer.js';
import {
  isAreaCatalogAvailable,
  resolveActorUserId,
  setMysqlSessionActor
} from '../utils/systemState.js';

export const escritorioRouter = Router();

/**
 * Normaliza nombres en partes.
 */
function parseNombreCompleto(nombre: string) {
  const partes = nombre.trim().split(/\s+/).filter(Boolean);

  if (partes.length === 1) {
    return {
      first_name: partes[0],
      paternal_surname: 'Pendiente',
      maternal_surname: null
    };
  }

  if (partes.length === 2) {
    return {
      first_name: partes[0],
      paternal_surname: partes[1],
      maternal_surname: null
    };
  }

  if (partes.length === 3) {
    return {
      first_name: partes[0],
      paternal_surname: partes[1],
      maternal_surname: partes[2]
    };
  }

  return {
    first_name: partes.slice(0, partes.length - 2).join(' '),
    paternal_surname: partes[partes.length - 2],
    maternal_surname: partes[partes.length - 1]
  };
}

/**
 * Traduce el estado interno de la solicitud.
 */
function traducirEstadoSolicitud(status: string): string {
  switch (status) {
    case 'SUBMITTED':
      return 'Enviada a supervisión';
    case 'UNDER_REVIEW':
      return 'En revisión';
    case 'APPROVED':
      return 'Aprobada';
    case 'REJECTED':
      return 'Rechazada';
    case 'DRAFT':
      return 'Pendientes';
    default:
      return status;
  }
}

/**
 * Traduce el estado interno del cliente.
 */
function traducirEstadoCliente(status: string): string {
  switch (status) {
    case 'ACTIVE':
      return 'Activo';
    case 'PENDING':
      return 'Pendiente';
    case 'REJECTED':
      return 'Rechazado';
    case 'BLOCKED':
      return 'Suspendido';
    case 'INACTIVE':
      return 'Inactivo';
    default:
      return 'Inactivo';
  }
}

/**
 * GET /api/escritorio/resumen
 */
escritorioRouter.get('/resumen', async (_req: Request, res: Response) => {
  try {
    const totalClientes = await prisma.customers.count();

    const solicitudesActivas = await prisma.loan_applications.count({
      where: {
        status: {
          in: ['SUBMITTED', 'UNDER_REVIEW']
        }
      }
    });

    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    const atencionesHoy = await prisma.service_turns.count({
      where: {
        created_at: { gte: hoy }
      }
    });

    const productosColocados = await prisma.accounts.count({
      where: { status: 'ACTIVE' }
    });

    const solicitudesRecientesRaw =
      await prisma.loan_applications.findMany({
        take: 5,
        orderBy: { created_at: 'desc' },
        include: {
          customers: true,
          financial_products: true
        }
      });

    const solicitudesRecientes = solicitudesRecientesRaw.map((s) => ({
      id: Number(s.id),
      cliente: `${s.customers.first_name} ${s.customers.paternal_surname}`,
      producto: s.financial_products.name,
      monto: Number(s.requested_amount),
      plazo: `${s.term_months} meses`,
      fecha: s.created_at.toLocaleDateString('es-MX'),
      estado: traducirEstadoSolicitud(s.status)
    }));

    const clientesRecientesRaw = await prisma.customers.findMany({
      take: 5,
      orderBy: { created_at: 'desc' },
      include: {
        accounts: { take: 1 }
      }
    });

    const clientesRecientes = clientesRecientesRaw.map((c) => ({
      id: Number(c.id),
      nombre: [
        c.first_name,
        c.middle_name,
        c.paternal_surname,
        c.maternal_surname
      ].filter(Boolean).join(' '),
      correo: c.email || 'Sin correo',
      telefono: c.phone || 'Sin teléfono',
      cuenta: c.accounts[0]?.account_number || `CTE-${c.id}`,
      estado: traducirEstadoCliente(c.status)
    }));

    res.json(
      serializeData({
        totalClientes,
        solicitudesActivas,
        atencionesHoy,
        productosColocados,
        solicitudesRecientes,
        clientesRecientes
      })
    );
  } catch (error: any) {
    console.error('Error al cargar resumen de escritorio:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/escritorio/clientes
 */
escritorioRouter.get('/clientes', async (req: Request, res: Response) => {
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
          orderBy: { created_at: 'desc' },
          take: 1
        },
        accounts: {
          take: 1,
          orderBy: { opened_at: 'desc' }
        },
        customer_documents: true
      },
      orderBy: { created_at: 'desc' }
    });

    const resultado = clientes.map((c) => {
      const income = c.customer_income_records[0];

      const cuenta =
        c.accounts[0]?.account_number ||
        `BAN-${String(c.id).padStart(4, '0')}`;

      const nombreCompleto = [
        c.first_name,
        c.middle_name,
        c.paternal_surname,
        c.maternal_surname
      ].filter(Boolean).join(' ');

      const docs: Record<string, string> = {};

      c.customer_documents.forEach((doc) => {
        if (doc.document_type === 'INE') {
          docs.ine = 'Identificación oficial (INE)';
        }

        if (doc.document_type === 'PROOF_OF_ADDRESS') {
          docs.domicilio = 'Comprobante de domicilio';
        }

        if (doc.document_type === 'RFC') {
          docs.rfc = 'Documento de RFC';
        }

        if (doc.document_type === 'TAX_STATUS') {
          docs.fiscal = 'Constancia de situación fiscal';
        }
      });

      return {
        id: Number(c.id),
        nombre: nombreCompleto,
        correo: c.email || '',
        telefono: c.phone || '',
        cuenta,
        estado: traducirEstadoCliente(c.status),
        rfc: c.rfc || '',
        curp: c.curp || '',
        direccion: [
          c.address_line,
          c.neighborhood,
          c.municipality,
          c.state_name
        ].filter(Boolean).join(', ') || 'No registrada',
        ingreso: income
          ? Number(income.monthly_amount)
          : undefined,
        tipoIngreso: income
          ? income.is_declared
            ? 'Declarado'
            : 'Comprobable'
          : undefined,
        documentos: docs
      };
    });

    res.json(serializeData(resultado));
  } catch (error: any) {
    console.error('Error al consultar clientes de escritorio:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/escritorio/clientes
 *
 * Registra:
 * 1. Cliente con estado PENDING.
 * 2. Usuario de acceso deshabilitado.
 * 3. Contraseña cifrada.
 * 4. Asignación automática del rol CLIENTE.
 * 5. Ingresos.
 * 6. Documentos.
 * 7. Cuenta bancaria.
 * 8. Programa de lealtad.
 * 9. Auditoría.
 *
 * El administrador deberá aprobar el registro para habilitar
 * el acceso del cliente.
 */
escritorioRouter.post('/clientes', async (req: Request, res: Response) => {
  try {
    const {
      nombre,
      correo,
      contrasena,
      telefono,
      rfc,
      curp,
      direccion,
      ingreso,
      tipoIngreso,
      documentos,
      ejecutivoUserId
    } = req.body;

    // Validar nombre.
    if (!nombre || typeof nombre !== 'string' || !nombre.trim()) {
      return res.status(400).json({
        error: 'El nombre del cliente es obligatorio.'
      });
    }

    // Validar correo y contraseña.
    const emailTrim = String(correo || '').trim().toLowerCase();
    const tieneContrasenaExplicita =
      contrasena !== undefined && contrasena !== null && String(contrasena) !== '';
    const password = tieneContrasenaExplicita ? String(contrasena) : 'Socio123!';

    if (!emailTrim) {
      return res.status(400).json({
        error: 'El correo electrónico es obligatorio para crear el acceso del cliente.'
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
      return res.status(400).json({
        error: 'El formato de correo electrónico no es válido.'
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        error: 'La contraseña debe tener al menos 8 caracteres.'
      });
    }

    const rfcTrim = String(rfc || '').trim().toUpperCase() || null;
    const curpTrim = String(curp || '').trim().toUpperCase() || null;

    // Validar RFC.
    if (rfcTrim && (rfcTrim.length < 12 || rfcTrim.length > 13)) {
      return res.status(400).json({
        error: 'El RFC debe tener entre 12 y 13 caracteres.'
      });
    }

    // Validar CURP.
    if (curpTrim && curpTrim.length !== 18) {
      return res.status(400).json({
        error: 'La CURP debe tener exactamente 18 caracteres.'
      });
    }

    // Validar ingresos.
    if (ingreso !== undefined && ingreso !== null && ingreso !== '') {
      const numIngreso = Number(ingreso);

      if (!Number.isFinite(numIngreso) || numIngreso < 0) {
        return res.status(400).json({
          error: 'El ingreso mensual debe ser un valor numérico positivo.'
        });
      }
    }

    // Validar documentos.
    if (
      documentos !== undefined &&
      documentos !== null &&
      (typeof documentos !== 'object' || Array.isArray(documentos))
    ) {
      return res.status(400).json({
        error: 'El formato de los documentos no es válido.'
      });
    }

    // Verificar correo duplicado en clientes.
    const existeEmailCliente = await prisma.customers.findFirst({
      where: { email: emailTrim }
    });

    if (existeEmailCliente) {
      return res.status(409).json({
        error: 'Ya existe un socio registrado con este correo electrónico.'
      });
    }

    // Verificar correo duplicado en usuarios.
    const existeEmailUsuario = await prisma.app_users.findFirst({
      where: {
        OR: [
          { email: emailTrim },
          { username: emailTrim }
        ]
      }
    });

    if (existeEmailUsuario) {
      return res.status(409).json({
        error: 'Este correo electrónico ya tiene una cuenta de acceso.'
      });
    }

    // Verificar RFC duplicado.
    if (rfcTrim) {
      const existeRfc = await prisma.customers.findFirst({
        where: { rfc: rfcTrim }
      });

      if (existeRfc) {
        return res.status(409).json({
          error: 'Ya existe un socio registrado con este RFC.'
        });
      }
    }

    // Verificar CURP duplicada.
    if (curpTrim) {
      const existeCurp = await prisma.customers.findFirst({
        where: { curp: curpTrim }
      });

      if (existeCurp) {
        return res.status(409).json({
          error: 'Ya existe un socio registrado con esta CURP.'
        });
      }
    }

    // Cifrar contraseña antes de almacenarla.
    const passwordHash = await bcrypt.hash(password, 12);

    const {
      first_name,
      paternal_surname,
      maternal_surname
    } = parseNombreCompleto(nombre);

    let userId = ejecutivoUserId
      ? BigInt(ejecutivoUserId)
      : null;

    if (!userId) {
      const execUser = await prisma.app_users.findFirst({
        where: { username: 'ejecutivo' }
      });

      userId = execUser ? execUser.id : BigInt(2);
    }

    // Registro integral en una sola transacción.
    const resultadoCliente = await prisma.$transaction(async (tx) => {
      // 1. Generar número consecutivo de cliente.
      const anio = new Date().getFullYear();
      const countTotal = await tx.customers.count();

      let customerSequence = countTotal + 1;

      let customerNumber =
        `CTE-${anio}-${String(customerSequence).padStart(4, '0')}`;

      while (
        await tx.customers.findUnique({
          where: { customer_number: customerNumber },
          select: { id: true }
        })
      ) {
        customerSequence++;

        customerNumber =
          `CTE-${anio}-${String(customerSequence).padStart(4, '0')}`;
      }

      // 2. Crear cliente como PENDING.
      const nuevoCliente = await tx.customers.create({
        data: {
          customer_number: customerNumber,
          first_name,
          paternal_surname,
          maternal_surname,
          email: emailTrim,
          phone: telefono?.trim() || null,
          rfc: rfcTrim,
          curp: curpTrim,
          address_line: direccion?.trim() || null,
          status: 'PENDING'
        }
      });

      // 3. Crear usuario de acceso deshabilitado.
      const nuevoUsuario = await tx.app_users.create({
        data: {
          username: emailTrim,
          email: emailTrim,
          password_hash: passwordHash,
          customer_id: nuevoCliente.id,
          is_enabled: false
        }
      });

      // 4. Asignar automáticamente el rol CUSTOMER / CLIENTE.
      const rolCliente = await tx.roles.findFirst({
        where: {
          code: { in: ['CUSTOMER', 'CLIENTE'] }
        },
        select: {
          id: true
        }
      });

      if (!rolCliente) {
        throw new Error(
          'No existe el rol CUSTOMER en la tabla roles. No se pudo crear la cuenta.'
        );
      }

      await tx.app_user_roles.create({
        data: {
          user_id: nuevoUsuario.id,
          role_id: rolCliente.id,
          assigned_by: userId
        }
      });

      // 5. Registrar ingresos.
      if (
        ingreso !== undefined &&
        ingreso !== null &&
        Number(ingreso) > 0
      ) {
        await tx.customer_income_records.create({
          data: {
            customer_id: nuevoCliente.id,
            monthly_amount: Number(ingreso),
            is_declared: tipoIngreso !== 'Comprobable',
            income_source:
              tipoIngreso === 'Comprobable'
                ? 'Ingresos Comprobables'
                : 'Ingresos Declarados',
            verified: tipoIngreso === 'Comprobable',
            valid_from: new Date(),
            created_by: userId
          }
        });
      }

      // 6. Registrar documentos.
      if (documentos && typeof documentos === 'object') {
        const docEntries = [
          { key: 'ine', type: 'INE' as const },
          { key: 'domicilio', type: 'PROOF_OF_ADDRESS' as const },
          { key: 'rfc', type: 'RFC' as const },
          { key: 'fiscal', type: 'TAX_STATUS' as const }
        ];

        for (const item of docEntries) {
          if (documentos[item.key]) {
            await tx.customer_documents.create({
              data: {
                customer_id: nuevoCliente.id,
                document_type: item.type,
                storage_uri:
                  `vault://expedientes/${nuevoCliente.id}/${item.key}_${Date.now()}.pdf`,
                sha256_hash:
                  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                encrypted: true,
                uploaded_by: userId,
                status: 'VERIFIED',
                notes: documentos[item.key]
              }
            });
          }
        }
      }

      // 7. Localizar producto de depósito.
      let productoCuenta = await tx.financial_products.findFirst({
        where: {
          product_type: 'DEPOSIT_ACCOUNT',
          is_active: true
        }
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

      // 8. Generar número de cuenta.
      let nextSeq = BigInt(customerSequence);

      try {
        const seq = await tx.account_number_sequences.findUnique({
          where: { sequence_name: 'ACCOUNT' }
        });

        if (seq) {
          nextSeq = seq.next_value;

          await tx.account_number_sequences.update({
            where: { sequence_name: 'ACCOUNT' },
            data: {
              next_value: nextSeq + BigInt(1)
            }
          });
        }
      } catch {
        // Se conserva el valor alternativo si no existe la secuencia.
      }

      const anioCorto = String(anio).substring(2);

      const numeroCuenta =
        `CTA${anioCorto}${String(nextSeq).padStart(10, '0')}`;

      // 9. Crear cuenta bancaria.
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

      // 10. Inscribir al programa de lealtad.
      await tx.loyalty_accounts.upsert({
        where: {
          customer_id: nuevoCliente.id
        },
        update: {},
        create: {
          customer_id: nuevoCliente.id,
          points_balance: BigInt(0),
          status: 'ACTIVE'
        }
      });

      // 11. Auditoría.
      await tx.audit_logs.create({
        data: {
          actor_user_id: userId,
          entity_name: 'customers',
          entity_pk: nuevoCliente.id.toString(),
          action: 'INSERT',
          new_data: JSON.stringify({
            cliente: `${first_name} ${paternal_surname}`,
            numeroCuenta: cuentaCreada.account_number,
            usuarioId: nuevoUsuario.id.toString(),
            rol: 'CLIENTE',
            rfc: rfcTrim,
            curp: curpTrim,
            status: 'PENDING',
            usuarioHabilitado: false
          }),
          connection_id: BigInt(1)
        }
      });

      // Devolver únicamente datos públicos.
      return {
        id: Number(nuevoCliente.id),
        nombre: [
          first_name,
          maternal_surname
            ? `${paternal_surname} ${maternal_surname}`
            : paternal_surname
        ].join(' '),
        correo: emailTrim,
        telefono: telefono || '',
        cuenta: cuentaCreada.account_number,
        estado: 'Pendiente',
        rfc: rfcTrim || '',
        curp: curpTrim || '',
        direccion: direccion || '',
        ingreso: ingreso ? Number(ingreso) : undefined,
        tipoIngreso: tipoIngreso || 'Declarado',
        documentos: documentos || {}
      };
    });

    return res.status(201).json(
      serializeData({
        ...resultadoCliente,
        ok: true,
        mensaje: 'Cliente registrado correctamente. Su cuenta está pendiente de aprobación administrativa.',
        cliente: resultadoCliente
      })
    );

  } catch (error: any) {
    console.error('Error al registrar cliente:', error);

    if (error?.code === 'P2002') {
      return res.status(409).json({
        error: 'El correo, RFC o CURP ya se encuentra registrado.'
      });
    }

    return res.status(500).json({
      error: error.message || 'Error al registrar el cliente.'
    });
  }
});

/**
 * GET /api/escritorio/solicitudes
 */
escritorioRouter.get('/solicitudes', async (_req: Request, res: Response) => {
  try {
    const solicitudes = await prisma.loan_applications.findMany({
      include: {
        customers: {
          include: {
            customer_income_records: {
              orderBy: { created_at: 'desc' },
              take: 1
            }
          }
        },
        financial_products: true
      },
      orderBy: { created_at: 'desc' }
    });

    const resultado = solicitudes.map((s) => {
      const clienteNombre = [
        s.customers.first_name,
        s.customers.middle_name,
        s.customers.paternal_surname,
        s.customers.maternal_surname
      ].filter(Boolean).join(' ');

      const income = s.customers.customer_income_records[0];

      return {
        id: Number(s.id),
        folio: `SOL-${String(s.id).padStart(4, '0')}`,
        cliente: clienteNombre,
        producto: s.financial_products.name,
        monto: Number(s.requested_amount),
        plazo: `${s.term_months} meses`,
        fecha: s.created_at.toLocaleDateString('es-MX'),
        fechaEnvio: s.created_at.toISOString(),
        estado: traducirEstadoSolicitud(s.status),
        ingresos: income
          ? Number(income.monthly_amount)
          : Number(s.declared_monthly_income_snapshot),
        motivo:
          s.decision_comment ||
          'Solicitud de financiamiento regular',
        observaciones: s.decision_comment || null
      };
    });

    res.json(serializeData(resultado));
  } catch (error: any) {
    console.error('Error al consultar solicitudes:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/escritorio/solicitudes
 */
escritorioRouter.post('/solicitudes', async (req: Request, res: Response) => {
  try {
    const catalogoDisponible = await isAreaCatalogAvailable('Escritorio');
    if (!catalogoDisponible) {
      return res.status(403).json({
        error:
          'El catálogo de productos para Escritorio se encuentra temporalmente deshabilitado por Administración.'
      });
    }

    const {
      clienteId,
      clienteNombre,
      productoId,
      monto,
      plazo,
      motivo,
      ejecutivoUserId
    } = req.body;

    const montoNum = Number(monto);

    if (!montoNum || montoNum <= 0) {
      return res.status(400).json({
        error: 'El monto solicitado debe ser mayor a cero.'
      });
    }

    let customer: any = null;

    if (clienteId) {
      customer = await prisma.customers.findUnique({
        where: { id: BigInt(clienteId) },
        include: {
          customer_income_records: {
            orderBy: { created_at: 'desc' },
            take: 1
          }
        }
      });
    } else if (clienteNombre) {
      customer = await prisma.customers.findFirst({
        where: {
          OR: [
            { first_name: { contains: clienteNombre } },
            { paternal_surname: { contains: clienteNombre } }
          ]
        },
        include: {
          customer_income_records: {
            orderBy: { created_at: 'desc' },
            take: 1
          }
        }
      });
    }

    if (!customer) {
      return res.status(404).json({
        error: 'Cliente no encontrado para vincular la solicitud.'
      });
    }

    // Solo los clientes aprobados pueden solicitar préstamos.
    if (customer.status !== 'ACTIVE') {
      return res.status(400).json({
        error: 'El socio no se encuentra en estado ACTIVO para solicitar créditos.'
      });
    }

    let product: any = null;

    if (productoId) {
      product = await prisma.financial_products.findUnique({
        where: { id: BigInt(productoId) }
      });
    } else {
      product = await prisma.financial_products.findFirst({
        where: {
          product_type: 'LOAN',
          is_active: true
        }
      });
    }

    if (!product || product.product_type !== 'LOAN') {
      return res.status(400).json({
        error: 'El producto seleccionado no es un préstamo activo.'
      });
    }

    if (
      product.minimum_amount &&
      montoNum < Number(product.minimum_amount)
    ) {
      return res.status(400).json({
        error:
          `El monto solicitado ($${montoNum}) es menor al mínimo permitido para este producto ($${Number(product.minimum_amount)}).`
      });
    }

    if (
      product.maximum_amount &&
      montoNum > Number(product.maximum_amount)
    ) {
      return res.status(400).json({
        error:
          `El monto solicitado ($${montoNum}) excede el límite máximo permitido para este producto ($${Number(product.maximum_amount)}).`
      });
    }

    let meses = 12;

    if (typeof plazo === 'number') {
      meses = plazo;
    } else if (typeof plazo === 'string') {
      const match = plazo.match(/\d+/);

      if (match) {
        meses = parseInt(match[0], 10);
      }
    }

    if (meses < 1 || meses > 120) {
      return res.status(400).json({
        error: 'El plazo debe ser de entre 1 y 120 meses.'
      });
    }

    const income = customer.customer_income_records[0];

    const ingresoMensual = income
      ? Number(income.monthly_amount)
      : 15000;

    const tasaAnual = Number(product.default_annual_rate);
    const tasaMensual = tasaAnual / 12;

    const cuotaAproximada =
      tasaMensual > 0
        ? (montoNum * tasaMensual) /
          (1 - Math.pow(1 + tasaMensual, -meses))
        : montoNum / meses;

    const ratioEndeudamiento =
      ingresoMensual > 0
        ? cuotaAproximada / ingresoMensual
        : 1.0;

    const requiereSupervision =
      ratioEndeudamiento >
        PROJECT_PARAMETERS.LOANS.MAX_DEBT_TO_INCOME_RATIO ||
      montoNum >
        PROJECT_PARAMETERS.LOANS.SUPERVISOR_APPROVAL_THRESHOLD;

    let userId = ejecutivoUserId
      ? BigInt(ejecutivoUserId)
      : null;

    if (!userId) {
      const execUser = await prisma.app_users.findFirst({
        where: { username: 'ejecutivo' }
      });

      userId = execUser ? execUser.id : BigInt(2);
    }

    const nuevaSolicitud = await prisma.loan_applications.create({
      data: {
        customer_id: customer.id,
        product_id: product.id,
        assigned_executive_user_id: userId,
        requested_amount: montoNum,
        term_months: meses,
        proposed_annual_rate: tasaAnual,
        declared_monthly_income_snapshot: ingresoMensual,
        rfc_snapshot: customer.rfc || null,
        requires_supervisor_approval: requiereSupervision,
        status: requiereSupervision
          ? 'UNDER_REVIEW'
          : 'SUBMITTED',
        decision_comment:
          motivo || 'Solicitud generada desde módulo de escritorio.',
        submitted_at: new Date()
      }
    });

    res.status(201).json(
      serializeData({
        id: Number(nuevaSolicitud.id),
        folio: `SOL-${String(nuevaSolicitud.id).padStart(4, '0')}`,
        cliente:
          `${customer.first_name} ${customer.paternal_surname}`,
        producto: product.name,
        monto: montoNum,
        plazo: `${meses} meses`,
        fecha: nuevaSolicitud.created_at.toLocaleDateString('es-MX'),
        estado: traducirEstadoSolicitud(nuevaSolicitud.status),
        requires_supervisor_approval: requiereSupervision,
        ratioEndeudamiento:
          Number(ratioEndeudamiento.toFixed(4)),
        ingresos: ingresoMensual,
        motivo: motivo || 'Solicitud de financiamiento'
      })
    );
  } catch (error: any) {
    console.error('Error al registrar solicitud:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/escritorio/productos
 */
escritorioRouter.get('/productos', async (_req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Escritorio');
    if (!disponible) {
      return res.json([]);
    }

    const productos = await prisma.financial_products.findMany({
      where: { is_active: true },
      orderBy: { id: 'desc' }
    });

    const mapeados = productos.map((p) => {
      let categoria: 'Préstamos' | 'Inversiones' | 'Ahorro' | 'Servicios' =
        'Préstamos';

      if (p.product_type === 'DEPOSIT_ACCOUNT') {
        categoria = 'Ahorro';
      } else if (p.product_type === 'INVESTMENT') {
        categoria = 'Inversiones';
      } else if (p.product_type === 'INSURANCE') {
        categoria = 'Servicios';
      }

      const tasaPct = Number((Number(p.default_annual_rate || 0) * 100).toFixed(2));
      const maxDias = p.maximum_term_days || 0;
      let plazoTexto = 'Disponible';
      if (maxDias > 0) {
        if (maxDias <= 35) {
          plazoTexto = 'Mensual (1 mes)';
        } else if (maxDias <= 190) {
          plazoTexto = 'Semestral (6 meses)';
        } else if (p.product_type === 'LOAN') {
          plazoTexto = `Hasta ${Math.max(1, Math.round(maxDias / 30))} meses`;
        } else {
          plazoTexto = 'Anual (12 meses)';
        }
      } else if (p.product_type === 'LOAN') {
        plazoTexto = '6 a 36 meses';
      }

      return {
        id: Number(p.id),
        codigo: p.code,
        nombre: p.name,
        categoria,
        productTypeRaw: p.product_type,
        descripcion: p.description || 'Producto financiero vigente de BANUAT.',
        montoMinimo: Number(p.minimum_amount || 0),
        montoMaximo: Number(p.maximum_amount || 150000),
        tasa: `${tasaPct}% anual`,
        plazo: plazoTexto,
        beneficios: [
          'Sin comisiones ocultas',
          'Atención personalizada en sucursal',
          'Generación de puntos de lealtad'
        ],
        destacado: p.code === 'PRE-TRAD-01'
      };
    });

    res.json(serializeData(mapeados));
  } catch (error: any) {
    console.error('Error al consultar productos:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/escritorio/actividad
 */
escritorioRouter.get('/actividad', async (_req: Request, res: Response) => {
  try {
    const clientesRecientes = await prisma.customers.findMany({
      take: 10,
      orderBy: { created_at: 'desc' }
    });

    const solicitudesRecientes =
      await prisma.loan_applications.findMany({
        take: 10,
        orderBy: { created_at: 'desc' },
        include: {
          customers: true,
          financial_products: true
        }
      });

    const actividades: any[] = [];

    clientesRecientes.forEach((c) => {
      actividades.push({
        id: `cliente-${c.id}`,
        tipo: 'registro',
        descripcion: 'Registro de nuevo cliente',
        cliente: `${c.first_name} ${c.paternal_surname}`,
        fecha: c.created_at.toISOString().split('T')[0],
        hora: c.created_at.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit'
        }),
        detalle:
          `Se registró un nuevo socio en el sistema. Folio: ${c.customer_number || `CTE-${c.id}`}.`,
        estado: traducirEstadoCliente(c.status)
      });
    });

    solicitudesRecientes.forEach((s) => {
      actividades.push({
        id: `solicitud-${s.id}`,
        tipo: 'solicitud',
        descripcion: 'Solicitud enviada a supervisión',
        cliente:
          `${s.customers.first_name} ${s.customers.paternal_surname}`,
        fecha: s.created_at.toISOString().split('T')[0],
        hora: s.created_at.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit'
        }),
        detalle:
          `Producto: ${s.financial_products.name}. Monto: $${Number(s.requested_amount).toLocaleString('es-MX')}. Plazo: ${s.term_months} meses.`
      });
    });

    actividades.sort((a, b) =>
      `${b.fecha} ${b.hora}`.localeCompare(`${a.fecha} ${a.hora}`)
    );

    res.json(serializeData(actividades));
  } catch (error: any) {
    console.error('Error al consultar actividad:', error);
    res.status(500).json({ error: error.message });
  }
});
