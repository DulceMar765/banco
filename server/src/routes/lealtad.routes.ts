import { Router, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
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

export const lealtadRouter = Router();

/**
 * GET /api/lealtad/resumen
 * Resumen general de lealtad, equivalencia de puntos y reglas operativas (RF-28 a RF-31).
 */
lealtadRouter.get('/resumen', async (_req: Request, res: Response) => {
  try {
    await inscribirClientesConCuenta();
    await procesarPuntosPendientes();

    const [sociosConPuntos, puntos, canjesDelMes] = await Promise.all([
      prisma.loyalty_accounts.count({ where: { status: 'ACTIVE' } }),
      prisma.loyalty_accounts.aggregate({ _sum: { points_balance: true } }),
      prisma.loyalty_redemptions.count({
        where: {
          requested_at: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1)
          }
        }
      })
    ]);
    const puntosEnCirculacion = puntos._sum.points_balance ?? BigInt(0);

    res.json({
      equivalencia: {
        puntos: PROJECT_PARAMETERS.LOYALTY.POINTS_PER_PESO_REDEMPTION,
        pesosMxn: 1,
        descripcion: '100 puntos = $1.00 MXN (Regla fija central del sistema no editable)'
      },
      metricas: {
        sociosConPuntos,
        puntosEnCirculacion,
        valorEquivalenteMxn: Number(puntosEnCirculacion) / PROJECT_PARAMETERS.LOYALTY.POINTS_PER_PESO_REDEMPTION,
        canjesDelMes,
        puntosPorAhorro: PROJECT_PARAMETERS.LOYALTY.POINTS_FOR_CONSECUTIVE_SAVINGS,
        puntosPorAbono: PROJECT_PARAMETERS.LOYALTY.POINTS_PER_LOAN_PAYMENT
      }
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

lealtadRouter.get('/clientes', async (_req: Request, res: Response) => {
  try {
    await inscribirClientesConCuenta();
    const clientes = await prisma.customers.findMany({
      where: { accounts: { some: { status: 'ACTIVE' } } },
      include: { loyalty_accounts: true },
      orderBy: { created_at: 'desc' }
    });

    res.json(serializeData(clientes.map((cliente) => ({
      id: cliente.id.toString(),
      nombre: [cliente.first_name, cliente.middle_name, cliente.paternal_surname, cliente.maternal_surname]
        .filter(Boolean)
        .join(' '),
      puntos: cliente.loyalty_accounts?.points_balance ?? BigInt(0),
      estado: cliente.loyalty_accounts?.status || 'ACTIVE'
    }))));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

lealtadRouter.get('/movimientos', async (_req: Request, res: Response) => {
  try {
    const movimientos = await prisma.loyalty_movements.findMany({
      include: {
        customers: {
          select: {
            first_name: true,
            middle_name: true,
            paternal_surname: true,
            maternal_surname: true
          }
        }
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }]
    });

    res.json(serializeData(movimientos.map((movimiento) => ({
      id: movimiento.id.toString(),
      cliente: [
        movimiento.customers.first_name,
        movimiento.customers.middle_name,
        movimiento.customers.paternal_surname,
        movimiento.customers.maternal_surname
      ].filter(Boolean).join(' '),
      concepto: movimiento.description,
      puntos: movimiento.points_delta.toString(),
      tipo: movimiento.movement_type,
      fecha: movimiento.created_at
    }))));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudieron consultar los movimientos de lealtad.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

lealtadRouter.get('/catalogo/opciones', async (_req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Supervisor');
    if (!disponible) {
      return res.json({ proveedores: [], temporadas: [] });
    }

    const [proveedores, temporadas] = await Promise.all([
      prisma.suppliers.findMany({
        where: { is_active: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true }
      }),
      prisma.catalog_seasons.findMany({
        orderBy: { starts_on: 'desc' },
        select: { id: true, name: true, is_active: true }
      })
    ]);

    res.json(serializeData({
      proveedores: proveedores.map((proveedor) => ({
        id: proveedor.id.toString(),
        nombre: proveedor.name
      })),
      temporadas: temporadas.map((temporada) => ({
        id: temporada.id.toString(),
        nombre: temporada.name,
        activa: temporada.is_active
      }))
    }));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudieron consultar proveedores y temporadas.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

lealtadRouter.post('/catalogo', async (req: Request, res: Response) => {
  try {
    const disponible = await isAreaCatalogAvailable('Supervisor');
    if (!disponible) {
      return res.status(403).json({
        error:
          'El catálogo de recompensas para Supervisor se encuentra temporalmente deshabilitado por Administración.'
      });
    }

    const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
    const descripcion =
      typeof req.body?.descripcion === 'string' ? req.body.descripcion.trim() : '';
    const proveedorId = String(req.body?.proveedorId || '');
    const temporadaId = String(req.body?.temporadaId || '');
    const puntosRaw = String(req.body?.puntos || '');
    const stock = Number(req.body?.stock);

    if (
      nombre.length < 2 ||
      nombre.length > 180 ||
      descripcion.length > 500 ||
      !/^\d+$/.test(proveedorId) ||
      !/^\d+$/.test(temporadaId) ||
      !/^[1-9]\d*$/.test(puntosRaw) ||
      !Number.isSafeInteger(stock) ||
      stock < 0 ||
      stock > 4294967295
    ) {
      return res.status(400).json({
        error:
          'Nombre, proveedor, temporada, costo en puntos positivo y un inventario válido son obligatorios.'
      });
    }

    const pointsCost = BigInt(puntosRaw);
    if (pointsCost > BigInt('18446744073709551615')) {
      return res.status(400).json({ error: 'El costo en puntos excede el máximo permitido.' });
    }

    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
    });
    if (!actorId) {
      return res.status(403).json({
        error: 'No se pudo identificar al Supervisor que registra la recompensa.'
      });
    }

    const item = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);

      const [supplier, season] = await Promise.all([
        tx.suppliers.findFirst({
          where: { id: BigInt(proveedorId), is_active: true },
          select: { id: true, name: true }
        }),
        tx.catalog_seasons.findUnique({
          where: { id: BigInt(temporadaId) },
          select: { id: true, name: true }
        })
      ]);

      if (!supplier) {
        throw new Error('El proveedor no existe o se encuentra inactivo.');
      }
      if (!season) {
        throw new Error('La temporada seleccionada no existe.');
      }

      const code = `REW-${randomUUID().replace(/-/g, '').slice(0, 32)}`;
      const creado = await tx.loyalty_catalog_items.create({
        data: {
          code,
          name: nombre,
          description: descripcion || null,
          supplier_id: supplier.id,
          season_id: season.id,
          points_cost: pointsCost,
          stock_quantity: stock,
          is_active: true
        }
      });

      await writeAuditLog({
        db: tx,
        actorUserId: actorId,
        entityName: 'loyalty_catalog_items',
        entityPk: creado.id,
        action: 'INSERT',
        newData: {
          code: creado.code,
          name: creado.name,
          supplier_id: supplier.id.toString(),
          supplier_name: supplier.name,
          season_id: season.id.toString(),
          season_name: season.name,
          points_cost: creado.points_cost.toString(),
          stock_quantity: creado.stock_quantity,
          is_active: creado.is_active
        }
      });

      return creado;
    });

    return res.status(201).json(serializeData({
      id: item.id.toString(),
      nombre: item.name,
      puntosRequeridos: item.points_cost.toString(),
      stock: item.stock_quantity,
      disponible: item.is_active && item.stock_quantity > 0
    }));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo registrar la recompensa.'
    );
    return res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * GET /api/lealtad/catalogo
 * Catálogo de productos y recompensas de temporada disponibles para canje (RF-31).
 */
lealtadRouter.get('/catalogo', async (req: Request, res: Response) => {
  try {
    const rolHeader = String(req.headers['x-user-role'] || '').toLowerCase();
    const areaCheck =
      rolHeader === 'cliente'
        ? await isAreaCatalogAvailable('Clientes')
        : await isAreaCatalogAvailable('Supervisor');

    if (!areaCheck) {
      return res.json([]);
    }

    const items = await prisma.loyalty_catalog_items.findMany({
      where: { is_active: true },
      include: {
        suppliers: true,
        catalog_seasons: true
      }
    });

    const resultado = items.map((item) => ({
      id: item.id.toString(),
      nombre: item.name,
      puntosRequeridos: item.points_cost.toString(),
      valorPesos: Number(item.points_cost) / PROJECT_PARAMETERS.LOYALTY.POINTS_PER_PESO_REDEMPTION,
      proveedor: item.suppliers?.name || 'Proveedor Aliado',
      temporada: item.catalog_seasons?.name || 'Sin temporada',
      stock: item.stock_quantity,
      disponible: item.is_active && item.stock_quantity > 0
    }));

    res.json(serializeData(resultado));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/lealtad/canjear
 * Registra un canje y descuenta puntos/stock en una sola transacción.
 */
lealtadRouter.post('/canjear', async (req: Request, res: Response) => {
  try {
    const disponibleClientes = await isAreaCatalogAvailable('Clientes');
    if (!disponibleClientes) {
      return res.status(403).json({
        error:
          'El catálogo de beneficios y recompensas para Clientes se encuentra temporalmente deshabilitado por Administración.'
      });
    }

    const customerId = String(req.body.customerId || '');
    const catalogItemId = String(req.body.catalogItemId || '');
    const quantity = Number(req.body.quantity || 1);

    if (!/^\d+$/.test(customerId) || !/^\d+$/.test(catalogItemId) || !Number.isInteger(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'Cliente, producto y cantidad válidos son obligatorios.' });
    }

    const actorId = await resolveActorUserId(req);
    if (!actorId) {
      return res.status(403).json({
        error: 'No se pudo identificar al usuario que registra el canje.'
      });
    }

    const resultado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      const [cuentaPuntos, producto] = await Promise.all([
        tx.loyalty_accounts.findUnique({ where: { customer_id: BigInt(customerId) } }),
        tx.loyalty_catalog_items.findUnique({ where: { id: BigInt(catalogItemId) } })
      ]);

      if (!cuentaPuntos || cuentaPuntos.status !== 'ACTIVE') {
        throw new Error('El cliente no está inscrito en el programa de lealtad.');
      }
      if (!producto || !producto.is_active) {
        throw new Error('El producto no está disponible.');
      }
      if (producto.stock_quantity < quantity) {
        throw new Error('No hay existencias suficientes para este producto.');
      }

      const puntosTotales = producto.points_cost * BigInt(quantity);
      if (cuentaPuntos.points_balance < puntosTotales) {
        throw new Error('El cliente no tiene suficientes puntos.');
      }
      const puntosRestantes = cuentaPuntos.points_balance - puntosTotales;

      const redencion = await tx.loyalty_redemptions.create({
        data: {
          customer_id: BigInt(customerId),
          catalog_item_id: BigInt(catalogItemId),
          quantity,
          points_redeemed: puntosTotales,
          status: 'APPROVED'
        }
      });
      const [cuentaActualizada, productoActualizado] = await Promise.all([
        tx.loyalty_accounts.findUnique({
          where: { customer_id: BigInt(customerId) },
          select: { points_balance: true }
        }),
        tx.loyalty_catalog_items.findUnique({
          where: { id: BigInt(catalogItemId) },
          select: { stock_quantity: true }
        })
      ]);

      return {
        redencionId: redencion.id.toString(),
        puntosRestantes: (cuentaActualizada?.points_balance ?? puntosRestantes).toString(),
        stockRestante: productoActualizado?.stock_quantity ?? 0
      };
    });

    res.status(201).json(serializeData({ ok: true, ...resultado }));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo registrar el canje.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * Inscribe de forma idempotente a cualquier cliente que ya tenga una cuenta.
 * La inscripción no depende de saldo ni de movimientos.
 */
async function inscribirClientesConCuenta() {
  const cuentas = await prisma.accounts.findMany({
    where: { status: 'ACTIVE' },
    select: { customer_id: true },
    distinct: ['customer_id']
  });

  if (cuentas.length === 0) return;

  await prisma.$transaction(
    cuentas.map((cuenta) =>
      prisma.loyalty_accounts.upsert({
        where: { customer_id: cuenta.customer_id },
        create: {
          customer_id: cuenta.customer_id,
          points_balance: BigInt(0),
          status: 'ACTIVE'
        },
        update: {}
      })
    )
  );
}

async function procesarPuntosPendientes() {
  const operaciones = await prisma.financial_transactions.findMany({
    where: {
      status: 'POSTED',
      transaction_type: {
        in: ['ACCOUNT_DEPOSIT', 'INVESTMENT_CONTRIBUTION', 'LOAN_PAYMENT']
      },
      loyalty_movements: { none: {} }
    },
    select: {
      id: true,
      customer_id: true,
      receipt_number: true,
      transaction_type: true,
      processed_by_user_id: true
    },
    orderBy: { created_at: 'asc' }
  });

  let procesadas = 0;
  await prisma.$transaction(async (tx) => {
    for (const operacion of operaciones) {
      const yaProcesada = await tx.loyalty_movements.findFirst({
        where: { related_transaction_id: operacion.id },
        select: { id: true }
      });
      if (yaProcesada) continue;

      const puntos = operacion.transaction_type === 'LOAN_PAYMENT'
        ? PROJECT_PARAMETERS.LOYALTY.POINTS_PER_LOAN_PAYMENT
        : PROJECT_PARAMETERS.LOYALTY.POINTS_FOR_CONSECUTIVE_SAVINGS;

      // Asegurar que la cuenta de lealtad exista
      await tx.loyalty_accounts.upsert({
        where: { customer_id: operacion.customer_id },
        create: {
          customer_id: operacion.customer_id,
          points_balance: BigInt(0),
          status: 'ACTIVE'
        },
        update: {
          status: 'ACTIVE'
        }
      });

      // El trigger trg_loyalty_movements_after_insert suma automáticamente points_balance
      await tx.loyalty_movements.create({
        data: {
          customer_id: operacion.customer_id,
          points_delta: BigInt(puntos),
          movement_type: 'EARN',
          description: `${operacion.transaction_type === 'LOAN_PAYMENT' ? 'Puntos por abono' : 'Puntos por ahorro'} · Folio ${operacion.receipt_number}`,
          related_transaction_id: operacion.id,
          created_by_user_id: operacion.processed_by_user_id
        }
      });
      procesadas += 1;
    }
  });
  return procesadas;
}

/**
 * POST /api/lealtad/procesar
 * Acredita puntos por cada depósito/ahorro o abono de préstamo publicado.
 * La relación con receipt_number hace el proceso idempotente.
 */
lealtadRouter.post('/procesar', async (_req: Request, res: Response) => {
  try {
    await inscribirClientesConCuenta();
    const procesadas = await procesarPuntosPendientes();
    res.json({ procesadas });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});
