
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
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
    case 'DRAFT':
    case 'SUBMITTED':
      return 'Enviada / Pendiente';
    case 'UNDER_REVIEW':
    case 'IN_REVIEW':
      return 'En revisión';
    case 'APPROVED':
      return 'Aprobada · Pendiente de desembolso';
    case 'DISBURSED':
      return 'Desembolsada';
    case 'REJECTED':
      return 'Rechazada';
    case 'CANCELLED':
      return 'Cancelada';
    default:
      return status;
  }
}

function nombreCompleto(
  persona: {
    first_name?: string | null;
    middle_name?: string | null;
    paternal_surname?: string | null;
    maternal_surname?: string | null;
  } | null | undefined
): string {
  if (!persona) return 'Socio BANUAT';
  return [
    persona.first_name,
    persona.middle_name,
    persona.paternal_surname,
    persona.maternal_surname
  ].filter(Boolean).join(' ');
}

function actorNombre(actor: any): { realizadoPor: string; puestoActor: string } {
  const empleado = actor?.employees;
  const nombre = empleado
    ? [
        empleado.first_name,
        empleado.paternal_surname,
        empleado.maternal_surname
      ].filter(Boolean).join(' ')
    : actor?.username || 'Responsable no disponible';
  const rol = actor?.app_user_roles_app_user_roles_user_idToapp_users?.[0]?.roles;
  return {
    realizadoPor: nombre,
    puestoActor: empleado?.job_title || rol?.name || rol?.code || 'No disponible'
  };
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

    const [solicitudesPrestamoActivas, solicitudesProductoActivas] =
      await Promise.all([
        prisma.loan_applications.count({
          where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } }
        }),
        prisma.product_applications.count({
          where: { status: { in: ['SUBMITTED', 'IN_REVIEW'] } }
        })
      ]);
    const solicitudesActivas =
      solicitudesPrestamoActivas + solicitudesProductoActivas;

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
    const clean = sanitizeErrorMessage(error, 'No se pudo cargar el resumen de Escritorio.');
    res.status(clean.status).json({ error: clean.message });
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
        customerNumber: c.customer_number || `CTE-${String(c.id)}`,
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
    const clean = sanitizeErrorMessage(error, 'No se pudieron consultar los socios.');
    res.status(clean.status).json({ error: clean.message });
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
    const telefonoTrim = String(telefono || '').trim() || null;

    if (telefonoTrim && telefonoTrim.length > 25) {
      return res.status(400).json({
        error: 'El teléfono no puede exceder 25 caracteres.'
      });
    }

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

    const actorId = await resolveActorUserId(req, {
      explicitUserId: ejecutivoUserId
    });
    if (!actorId) {
      return res.status(401).json({
        error: 'No se pudo identificar al ejecutivo autenticado.'
      });
    }

    // Registro integral en una sola transacción.
    const resultadoCliente = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);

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
          phone: telefonoTrim,
          rfc: rfcTrim,
          curp: curpTrim,
          address_line: direccion?.trim() || null,
          status: 'PENDING'
        }
      });

      // 3. Crear usuario de acceso deshabilitado (username máximo 60 caracteres).
      let usernameCandidate = emailTrim.slice(0, 60);
      const usernameEnUso = await tx.app_users.findUnique({
        where: { username: usernameCandidate },
        select: { id: true }
      });
      if (usernameEnUso) {
        const sufijo = `_${nuevoCliente.id}`;
        usernameCandidate = `${emailTrim.slice(0, Math.max(1, 60 - sufijo.length))}${sufijo}`;
      }

      const nuevoUsuario = await tx.app_users.create({
        data: {
          username: usernameCandidate,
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
          assigned_by: actorId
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
            created_by: actorId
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
                uploaded_by: actorId,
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
        const productoBase = await tx.financial_products.findUnique({
          where: { code: 'CTA-AHORRO-01' }
        });
        if (productoBase && productoBase.product_type === 'DEPOSIT_ACCOUNT') {
          productoCuenta = await tx.financial_products.update({
            where: { id: productoBase.id },
            data: { is_active: true }
          });
        } else {
          const codigoFallback = productoBase
            ? `CTA-AHORRO-BASE-${Date.now()}`
            : 'CTA-AHORRO-01';
          productoCuenta = await tx.financial_products.create({
            data: {
              code: codigoFallback,
              name: 'Cuenta de Ahorro Básica',
              product_type: 'DEPOSIT_ACCOUNT',
              description: 'Cuenta básica de ahorro y operaciones',
              minimum_amount: 0.0,
              default_annual_rate: 0.02,
              is_active: true
            }
          });
        }
      }

      // 8. Generar número de cuenta único y mantener secuencia sincronizada.
      let nextSeq = BigInt(customerSequence);
      const seq = await tx.account_number_sequences.findUnique({
        where: { sequence_name: 'ACCOUNT' }
      });
      if (seq && seq.next_value > nextSeq) {
        nextSeq = seq.next_value;
      }

      const anioCorto = String(anio).substring(2);
      let numeroCuenta =
        `CTA${anioCorto}${String(nextSeq).padStart(10, '0')}`;

      while (
        await tx.accounts.findUnique({
          where: { account_number: numeroCuenta },
          select: { id: true }
        })
      ) {
        nextSeq += BigInt(1);
        numeroCuenta = `CTA${anioCorto}${String(nextSeq).padStart(10, '0')}`;
      }

      await tx.account_number_sequences.upsert({
        where: { sequence_name: 'ACCOUNT' },
        update: { next_value: nextSeq + BigInt(1) },
        create: { sequence_name: 'ACCOUNT', next_value: nextSeq + BigInt(1) }
      });

      // 9. Crear cuenta bancaria.
      const cuentaCreada = await tx.accounts.create({
        data: {
          account_number: numeroCuenta,
          customer_id: nuevoCliente.id,
          product_id: productoCuenta.id,
          balance: 0.0,
          status: 'BLOCKED',
          created_by_user_id: actorId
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
      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'customers',
        entityPk: nuevoCliente.id,
        action: 'INSERT',
        skipIfRecentTrigger: true,
        newData: {
            cliente: `${first_name} ${paternal_surname}`,
            numeroCuenta: cuentaCreada.account_number,
            usuarioId: nuevoUsuario.id.toString(),
            rol: 'CLIENTE',
            rfc: rfcTrim,
            curp: curpTrim,
            status: 'PENDING',
            usuarioHabilitado: false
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
        telefono: telefonoTrim || '',
        cuenta: cuentaCreada.account_number,
        estado: 'Pendiente',
        rfc: rfcTrim || '',
        curp: curpTrim || '',
        direccion: direccion || '',
        ingreso: ingreso ? Number(ingreso) : undefined,
        tipoIngreso: tipoIngreso || 'Declarado',
        documentos: documentos || {}
      };
    }, { maxWait: 10000, timeout: 25000 });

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
    const clean = sanitizeErrorMessage(error, 'No se pudo registrar al socio.');
    return res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/escritorio/solicitudes
 */
escritorioRouter.get('/solicitudes', async (_req: Request, res: Response) => {
  try {
    const [prestamos, productos] = await Promise.all([
      prisma.loan_applications.findMany({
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
          app_users: {
            include: {
              employees: true,
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
          }
        },
        orderBy: { created_at: 'desc' }
      }),
      prisma.product_applications.findMany({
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
          app_users: {
            include: {
              employees: true,
              app_user_roles_app_user_roles_user_idToapp_users: {
                include: { roles: true }
              }
            }
          }
        },
        orderBy: { submitted_at: 'desc' }
      })
    ]);

    const solicitudesPrestamo = prestamos.map((s) => {
      const actor = actorNombre(s.app_users);
      const ingreso = s.customers.customer_income_records[0];
      return {
        id: Number(s.id),
        origen: 'loan',
        folio: `SOL-PRE-${String(s.id).padStart(4, '0')}`,
        cliente: nombreCompleto(s.customers),
        producto: s.financial_products.name,
        monto: Number(s.requested_amount),
        plazo: `${s.term_months} meses`,
        fecha: s.created_at.toLocaleDateString('es-MX'),
        fechaEnvio: (s.submitted_at || s.created_at).toISOString(),
        estadoCodigo: s.status,
        estado: traducirEstadoSolicitud(s.status),
        tipoProducto: s.financial_products.product_type,
        ingresos: ingreso
          ? Number(ingreso.monthly_amount)
          : Number(s.declared_monthly_income_snapshot),
        motivo: s.decision_comment || 'Solicitud de financiamiento regular',
        observaciones: s.decision_comment || null,
        realizadoPor: actor.realizadoPor,
        puestoActor: actor.puestoActor
      };
    });

    const solicitudesProducto = productos.map((s) => {
      const actor = actorNombre(s.app_users);
      const income = s.customers.customer_income_records[0];
      const applicationData =
        s.application_data && typeof s.application_data === 'object'
          ? s.application_data as Record<string, unknown>
          : {};
      const plazo = applicationData.plazoMeses ?? applicationData.plazo ?? 'No especificado';
      const ingresos = income?.monthly_amount ?? applicationData.ingresos;
      const motivo =
        s.decision_comment ||
        (typeof applicationData.motivo === 'string'
          ? applicationData.motivo
          : 'Solicitud de producto financiero');

      return {
        id: Number(s.id),
        origen: 'product',
        folio: `SOL-PRO-${String(s.id).padStart(4, '0')}`,
        cliente: nombreCompleto(s.customers),
        producto: s.financial_products.name,
        monto: Number(s.requested_amount || 0),
        plazo: typeof plazo === 'number' ? `${plazo} meses` : String(plazo),
        fecha: s.submitted_at.toLocaleDateString('es-MX'),
        fechaEnvio: s.submitted_at.toISOString(),
        estadoCodigo: s.status,
        estado: traducirEstadoSolicitud(s.status),
        tipoProducto: s.financial_products.product_type,
        ingresos: ingresos === undefined || ingresos === null
          ? 0
          : Number(ingresos),
        motivo,
        observaciones: s.decision_comment || null,
        realizadoPor: actor.realizadoPor,
        puestoActor: actor.puestoActor
      };
    });

    const resultado = [...solicitudesPrestamo, ...solicitudesProducto]
      .sort((a, b) => b.fechaEnvio.localeCompare(a.fechaEnvio));
    res.json(serializeData(resultado));
  } catch (error: any) {
    console.error('Error al consultar solicitudes:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudieron consultar las solicitudes.');
    res.status(clean.status).json({ error: clean.message });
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
      ingresos: ingresosInformados,
      ejecutivoUserId
    } = req.body;

    const montoTexto = String(monto ?? '').trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(montoTexto)) {
      return res.status(400).json({
        error: 'El monto solicitado debe ser un importe válido.'
      });
    }
    const montoDecimal = new Prisma.Decimal(montoTexto);
    if (!montoDecimal.greaterThan(0)) {
      return res.status(400).json({ error: 'El monto solicitado debe ser mayor a cero.' });
    }

    let customer: any = null;

    if (clienteId) {
      if (!/^\d+$/.test(String(clienteId))) {
        return res.status(400).json({ error: 'El identificador del socio no es válido.' });
      }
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

    // Solo los socios aprobados pueden solicitar productos financieros.
    if (customer.status !== 'ACTIVE') {
      return res.status(400).json({
        error: 'El socio no se encuentra en estado ACTIVO para solicitar productos.'
      });
    }

    let product: any = null;

    if (productoId) {
      if (!/^\d+$/.test(String(productoId))) {
        return res.status(400).json({ error: 'El identificador del producto no es válido.' });
      }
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

    const productTypes = ['LOAN', 'INVESTMENT', 'DEPOSIT_ACCOUNT', 'INSURANCE'] as const;
    if (!product || !product.is_active || !productTypes.includes(product.product_type)) {
      return res.status(400).json({
        error: 'El producto seleccionado no está activo o no admite solicitudes.'
      });
    }

    const montoMinimo = product.minimum_amount
      ? new Prisma.Decimal(product.minimum_amount.toString())
      : new Prisma.Decimal(0);
    const montoMaximo = product.maximum_amount
      ? new Prisma.Decimal(product.maximum_amount.toString())
      : null;
    if (montoDecimal.lessThan(montoMinimo)) {
      return res.status(400).json({
        error:
          `El monto solicitado es menor al mínimo permitido para este producto ($${montoMinimo.toString()}).`
      });
    }

    if (montoMaximo && montoDecimal.greaterThan(montoMaximo)) {
      return res.status(400).json({
        error:
          `El monto solicitado excede el límite máximo permitido para este producto ($${montoMaximo.toString()}).`
      });
    }

    let meses = 12;

    if (typeof plazo === 'number' && Number.isFinite(plazo) && plazo > 0) {
      meses = Math.round(plazo);
    } else if (typeof plazo === 'string') {
      const match = plazo.match(/\d+/);

      if (match) {
        meses = parseInt(match[0], 10);
      } else if (
        product.product_type === 'DEPOSIT_ACCOUNT' ||
        product.product_type === 'INSURANCE'
      ) {
        meses = 12;
      }
    }

    if (
      (product.product_type === 'DEPOSIT_ACCOUNT' || product.product_type === 'INSURANCE') &&
      (!plazo || meses < 1)
    ) {
      meses = 12;
    }

    if (meses < 1 || meses > 120) {
      return res.status(400).json({
        error: 'El plazo debe ser de entre 1 y 120 meses.'
      });
    }

    const income = customer.customer_income_records[0];
    const ingresoMensual = income
      ? new Prisma.Decimal(income.monthly_amount.toString())
      : new Prisma.Decimal('0');
    const tasaAnual = product.default_annual_rate
      ? new Prisma.Decimal(product.default_annual_rate.toString())
      : new Prisma.Decimal('0');
    const tasaMensual = tasaAnual.div(12);
    const cuotaAproximada = product.product_type === 'LOAN'
      ? tasaMensual.greaterThan(0)
        ? montoDecimal.mul(tasaMensual).div(
            new Prisma.Decimal(1).minus(
              new Prisma.Decimal(1).plus(tasaMensual).pow(-meses)
            )
          )
        : montoDecimal.div(meses)
      : new Prisma.Decimal(0);
    const ratioEndeudamiento = ingresoMensual.greaterThan(0)
      ? cuotaAproximada.div(ingresoMensual)
      : new Prisma.Decimal(1);
    const requiereSupervision =
      ratioEndeudamiento.greaterThan(
        new Prisma.Decimal(String(PROJECT_PARAMETERS.LOANS.MAX_DEBT_TO_INCOME_RATIO))
      ) ||
      montoDecimal.greaterThan(
        new Prisma.Decimal(String(PROJECT_PARAMETERS.LOANS.SUPERVISOR_APPROVAL_THRESHOLD))
      );
    const actorId = await resolveActorUserId(req, {
      explicitUserId: ejecutivoUserId
    });
    if (!actorId) {
      return res.status(401).json({
        error: 'No se pudo identificar al ejecutivo autenticado.'
      });
    }

    const motivoLimpio = String(motivo || 'Solicitud generada desde Escritorio.').trim();
    const solicitud = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const documentosVerificados = await tx.customer_documents.findMany({
        where: { customer_id: customer.id, status: 'VERIFIED' },
        select: { id: true }
      });

      if (product.product_type === 'LOAN') {
        const nueva = await tx.loan_applications.create({
          data: {
            customer_id: customer.id,
            product_id: product.id,
            assigned_executive_user_id: actorId,
            requested_amount: montoDecimal,
            term_months: meses,
            proposed_annual_rate: tasaAnual,
            declared_monthly_income_snapshot: ingresoMensual,
            rfc_snapshot: customer.rfc || null,
            requires_supervisor_approval: requiereSupervision,
            status: requiereSupervision ? 'UNDER_REVIEW' : 'SUBMITTED',
            decision_comment: motivoLimpio,
            submitted_at: new Date()
          }
        });

        if (documentosVerificados.length > 0) {
          await tx.loan_application_documents.createMany({
            data: documentosVerificados.map((documento) => ({
              application_id: nueva.id,
              document_id: documento.id
            })),
            skipDuplicates: true
          });
        }

        await writeAuditLog({
          db: tx,
          actorUserId: actorId,
          entityName: 'loan_applications',
          entityPk: nueva.id,
          action: 'INSERT',
          skipIfRecentTrigger: true,
          newData: {
            customer_id: customer.id.toString(),
            product_id: product.id.toString(),
            requested_amount: montoDecimal.toString(),
            status: nueva.status,
            term_months: meses,
            motivo: motivoLimpio
          }
        });

        return {
          id: nueva.id,
          origen: 'loan',
          estadoCodigo: nueva.status,
          createdAt: nueva.created_at,
          folio: `SOL-PRE-${String(nueva.id).padStart(4, '0')}`
        };
      }

      const applicationData = {
        plazo: `${meses} meses`,
        plazoMeses: meses,
        motivo: motivoLimpio,
        ingresos: ingresoMensual.toString(),
        ingresosInformados: ingresosInformados ?? null,
        tipoIngreso: income?.is_declared ? 'DECLARADO' : 'COMPROBADO',
        productType: product.product_type
      };
      const nueva = await tx.product_applications.create({
        data: {
          customer_id: customer.id,
          product_id: product.id,
          handled_by_user_id: actorId,
          requested_amount: montoDecimal,
          proposed_annual_rate: tasaAnual,
          status: 'SUBMITTED',
          application_data: applicationData,
          decision_comment: motivoLimpio,
          submitted_at: new Date()
        }
      });

      if (documentosVerificados.length > 0) {
        await tx.product_application_documents.createMany({
          data: documentosVerificados.map((documento) => ({
            application_id: nueva.id,
            document_id: documento.id
          })),
          skipDuplicates: true
        });
      }

      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'product_applications',
        entityPk: nueva.id,
        action: 'INSERT',
        skipIfRecentTrigger: true,
        newData: {
          customer_id: customer.id.toString(),
          product_id: product.id.toString(),
          requested_amount: montoDecimal.toString(),
          proposed_annual_rate: tasaAnual.toString(),
          status: nueva.status,
          application_data: applicationData
        }
      });

      return {
        id: nueva.id,
        origen: 'product',
        estadoCodigo: nueva.status,
        createdAt: nueva.submitted_at,
        folio: `SOL-PRO-${String(nueva.id).padStart(4, '0')}`
      };
    }, { maxWait: 10000, timeout: 20000 });

    return res.status(201).json(serializeData({
      id: Number(solicitud.id),
      origen: solicitud.origen,
      estadoCodigo: solicitud.estadoCodigo,
      folio: solicitud.folio,
      cliente: nombreCompleto(customer),
      producto: product.name,
      monto: montoDecimal.toNumber(),
      plazo: `${meses} meses`,
      fecha: solicitud.createdAt.toLocaleDateString('es-MX'),
      fechaEnvio: solicitud.createdAt.toISOString(),
      estado: traducirEstadoSolicitud(solicitud.estadoCodigo),
      tipoProducto: product.product_type,
      requiereSupervision,
      ratioEndeudamiento: ratioEndeudamiento.toNumber(),
      ingresos: ingresoMensual.toNumber(),
      motivo: motivoLimpio,
      realizadoPor: actorNombre(await prisma.app_users.findUnique({
        where: { id: actorId },
        include: {
          employees: true,
          app_user_roles_app_user_roles_user_idToapp_users: {
            include: { roles: true }
          }
        }
      })).realizadoPor
    }));
  } catch (error: any) {
    console.error('Error al registrar solicitud:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudo registrar la solicitud financiera.');
    res.status(clean.status).json({ error: clean.message });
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
      orderBy: { id: 'desc' },
      include: {
        product_requirements: {
          orderBy: { display_order: 'asc' }
        }
      }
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
        destacado: p.code === 'PRE-TRAD-01',
        requisitos: p.product_requirements.map((requirement) => ({
          id: Number(requirement.id),
          nombre: requirement.requirement_name,
          descripcion: requirement.description || '',
          obligatorio: requirement.is_mandatory
        }))
      };
    });

    res.json(serializeData(mapeados));
  } catch (error: any) {
    console.error('Error al consultar productos:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudo consultar el catálogo de productos.');
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/escritorio/actividad
 */
escritorioRouter.get('/actividad', async (_req: Request, res: Response) => {
  try {
    const entityNames = [
      'customers',
      'loan_applications',
      'product_applications',
      'service_turns'
    ];
    const [clientes, prestamos, solicitudesProducto, atenciones, auditoria] =
      await Promise.all([
        prisma.customers.findMany({
          take: 100,
          orderBy: { created_at: 'desc' }
        }),
        prisma.loan_applications.findMany({
          take: 100,
          orderBy: { created_at: 'desc' },
          include: {
            customers: true,
            financial_products: true
          }
        }),
        prisma.product_applications.findMany({
          take: 100,
          orderBy: { submitted_at: 'desc' },
          include: {
            customers: true,
            financial_products: true
          }
        }),
        prisma.service_turns.findMany({
          where: {
            OR: [
              { started_at: { not: null } },
              { completed_at: { not: null } }
            ]
          },
          take: 100,
          orderBy: { created_at: 'desc' },
          include: {
            customers: true,
            turn_types: true
          }
        }),
        prisma.audit_logs.findMany({
          where: { entity_name: { in: entityNames } },
          take: 200,
          orderBy: { occurred_at: 'desc' }
        })
      ]);

    const actorIds = new Set<string>();
    for (const log of auditoria) {
      if (log.actor_user_id) actorIds.add(log.actor_user_id.toString());
    }
    for (const atencion of atenciones) {
      if (atencion.assigned_to_user_id) actorIds.add(atencion.assigned_to_user_id.toString());
    }
    for (const solicitud of prestamos) {
      if (solicitud.assigned_executive_user_id) {
        actorIds.add(solicitud.assigned_executive_user_id.toString());
      }
    }
    for (const solicitud of solicitudesProducto) {
      if (solicitud.handled_by_user_id) {
        actorIds.add(solicitud.handled_by_user_id.toString());
      }
    }
    const actors = actorIds.size > 0
      ? await prisma.app_users.findMany({
          where: { id: { in: [...actorIds].map((id) => BigInt(id)) } },
          include: {
            employees: true,
            app_user_roles_app_user_roles_user_idToapp_users: {
              include: { roles: true }
            }
          }
        })
      : [];
    const actorMap = new Map(actors.map((actor) => [actor.id.toString(), actor]));
    const logsByEntity = new Map<string, typeof auditoria>();
    for (const log of auditoria) {
      const key = `${log.entity_name}:${log.entity_pk}`;
      const entries = logsByEntity.get(key) || [];
      entries.push(log);
      logsByEntity.set(key, entries);
    }

    const porEntidad = new Map<string, { cliente: string; detalle: string }>();
    const actividades: any[] = [];
    const agregarActividad = (
      id: string,
      tipo: 'atencion' | 'registro' | 'solicitud',
      descripcion: string,
      cliente: string,
      fecha: Date,
      detalle: string,
      actorId?: bigint | null,
      auditKey?: string
    ) => {
      const entityLogs = auditKey ? logsByEntity.get(auditKey) || [] : [];
      const insertLog = entityLogs.find((log) => log.action === 'INSERT');
      const actor = actorMap.get(
        (actorId || insertLog?.actor_user_id)?.toString() || ''
      );
      const responsable = actorNombre(actor);
      actividades.push({
        id,
        tipo,
        descripcion,
        cliente,
        fecha: fecha.toISOString().slice(0, 10),
        hora: fecha.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit'
        }),
        detalle,
        realizadoPor: responsable.realizadoPor,
        puestoActor: responsable.puestoActor
      });
    };

    for (const cliente of clientes) {
      const key = `customers:${cliente.id.toString()}`;
      const nombre = nombreCompleto(cliente);
      porEntidad.set(key, {
        cliente: nombre,
        detalle: `Socio ${cliente.customer_number || `CTE-${cliente.id}`} · ${traducirEstadoCliente(cliente.status)}`
      });
      agregarActividad(
        `customer-${cliente.id}`,
        'registro',
        'Registro de nuevo socio',
        nombre,
        cliente.created_at,
        `Se registró el socio ${cliente.customer_number || `CTE-${cliente.id}`} con estado ${traducirEstadoCliente(cliente.status)}.`,
        null,
        key
      );
    }

    for (const solicitud of prestamos) {
      const key = `loan_applications:${solicitud.id.toString()}`;
      const cliente = nombreCompleto(solicitud.customers);
      const plazo = `${solicitud.term_months} meses`;
      const detalle = `Producto: ${solicitud.financial_products.name}. Monto: $${solicitud.requested_amount.toString()}. Plazo: ${plazo}. Estado: ${traducirEstadoSolicitud(solicitud.status)}.`;
      porEntidad.set(key, { cliente, detalle });
      agregarActividad(
        `loan-${solicitud.id}`,
        'solicitud',
        'Solicitud de préstamo enviada',
        cliente,
        solicitud.created_at,
        detalle,
        solicitud.assigned_executive_user_id,
        key
      );
    }

    for (const solicitud of solicitudesProducto) {
      const key = `product_applications:${solicitud.id.toString()}`;
      const cliente = nombreCompleto(solicitud.customers);
      const detalle = `Producto: ${solicitud.financial_products.name}. Monto: $${solicitud.requested_amount?.toString() || '0'}. Estado: ${traducirEstadoSolicitud(solicitud.status)}.`;
      porEntidad.set(key, { cliente, detalle });
      agregarActividad(
        `product-${solicitud.id}`,
        'solicitud',
        'Solicitud de producto financiero enviada',
        cliente,
        solicitud.submitted_at,
        detalle,
        solicitud.handled_by_user_id,
        key
      );
    }

    for (const atencion of atenciones) {
      const key = `service_turns:${atencion.id.toString()}`;
      const cliente = nombreCompleto(atencion.customers);
      const atencionFecha = atencion.completed_at || atencion.started_at || atencion.created_at;
      const detalle = `Atención ${atencion.turn_types.name} · Turno #${atencion.id.toString()} · Estado ${atencion.status}.`;
      porEntidad.set(key, { cliente, detalle });
      agregarActividad(
        `turn-${atencion.id}`,
        'atencion',
        `Atención de ${atencion.turn_types.name}`,
        cliente,
        atencionFecha,
        detalle,
        atencion.assigned_to_user_id,
        key
      );
    }

    for (const log of auditoria) {
      if (log.action === 'INSERT') continue;
      const key = `${log.entity_name}:${log.entity_pk}`;
      const relacion = porEntidad.get(key);
      if (!relacion) continue;
      const actor = actorNombre(
        log.actor_user_id ? actorMap.get(log.actor_user_id.toString()) : null
      );
      const tipo = log.entity_name === 'customers'
        ? 'registro'
        : log.entity_name === 'service_turns'
          ? 'atencion'
          : 'solicitud';
      actividades.push({
        id: `audit-${log.id}`,
        tipo,
        descripcion: `Actualización de ${log.entity_name.replace(/_/g, ' ')}`,
        cliente: relacion.cliente,
        fecha: log.occurred_at.toISOString().slice(0, 10),
        hora: log.occurred_at.toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit'
        }),
        detalle: `${relacion.detalle} Acción auditada: ${log.action}.`,
        realizadoPor: actor.realizadoPor,
        puestoActor: actor.puestoActor
      });
    }

    actividades.sort((a, b) =>
      `${b.fecha} ${b.hora}`.localeCompare(`${a.fecha} ${a.hora}`)
    );
    res.json(serializeData(actividades));
  } catch (error: any) {
    console.error('Error al consultar actividad:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudo consultar la actividad.');
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/escritorio/notificaciones
 */
escritorioRouter.get('/notificaciones', async (_req: Request, res: Response) => {
  try {
    const fechaLimite = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [dudas, prestamos, solicitudesProducto] = await Promise.all([
      prisma.customer_notifications.findMany({
        where: {
          notification_type: 'GENERAL',
          title: { startsWith: '[DUDA]' },
          status: 'QUEUED'
        },
        include: { customers: true },
        take: 20,
        orderBy: { created_at: 'desc' }
      }),
      prisma.loan_applications.findMany({
        where: {
          status: { in: ['APPROVED', 'DISBURSED', 'REJECTED'] },
          decision_at: { gte: fechaLimite }
        },
        include: { customers: true, financial_products: true },
        take: 20,
        orderBy: { decision_at: 'desc' }
      }),
      prisma.product_applications.findMany({
        where: {
          status: { in: ['APPROVED', 'REJECTED', 'CANCELLED'] },
          decided_at: { gte: fechaLimite }
        },
        include: { customers: true, financial_products: true },
        take: 20,
        orderBy: { decided_at: 'desc' }
      })
    ]);

    const avisos = [
      ...dudas.map((duda) => ({
        id: `duda-${duda.id}`,
        tipo: 'duda',
        modulo: 'Mensajes de duda',
        titulo: 'Duda pendiente de respuesta',
        cliente: nombreCompleto(duda.customers),
        detalle: duda.title.replace(/^\[DUDA\](?:\[[^\]]+\]){0,2}\s*/, ''),
        fecha: duda.created_at.toISOString()
      })),
      ...prestamos.map((solicitud) => ({
        id: `loan-${solicitud.id}`,
        tipo: 'dictamen',
        modulo: 'Solicitudes',
        titulo: `Solicitud ${traducirEstadoSolicitud(solicitud.status)}`,
        cliente: nombreCompleto(solicitud.customers),
        detalle: `${solicitud.financial_products.name} · ${solicitud.decision_comment || 'Resolución de supervisión registrada.'}`,
        fecha: (solicitud.decision_at || solicitud.created_at).toISOString()
      })),
      ...solicitudesProducto.map((solicitud) => ({
        id: `product-${solicitud.id}`,
        tipo: 'dictamen',
        modulo: 'Solicitudes',
        titulo: `Solicitud ${traducirEstadoSolicitud(solicitud.status)}`,
        cliente: nombreCompleto(solicitud.customers),
        detalle: `${solicitud.financial_products.name} · ${solicitud.decision_comment || 'Resolución de supervisión registrada.'}`,
        fecha: (solicitud.decided_at || solicitud.submitted_at).toISOString()
      }))
    ].sort((a, b) => b.fecha.localeCompare(a.fecha));

    res.json(serializeData(avisos));
  } catch (error: any) {
    console.error('Error al consultar notificaciones de Escritorio:', error);
    const clean = sanitizeErrorMessage(error, 'No se pudieron consultar las notificaciones.');
    res.status(clean.status).json({ error: clean.message });
  }
});
