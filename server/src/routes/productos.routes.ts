import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeData } from '../utils/serializer.js';
import {
  isAreaCatalogAvailable,
  resolveActorUserId,
  sanitizeErrorMessage,
  setMysqlSessionActor
} from '../utils/systemState.js';

export const productosRouter = Router();

function mapDbTypeToUI(
  productType: string
): 'Ahorro' | 'Inversión' | 'Crédito' | 'Servicios' {
  if (productType === 'DEPOSIT_ACCOUNT') return 'Ahorro';
  if (productType === 'INVESTMENT') return 'Inversión';
  if (productType === 'LOAN') return 'Crédito';
  return 'Servicios';
}

function mapUITypeToDb(
  tipoRaw: unknown
): 'DEPOSIT_ACCOUNT' | 'INVESTMENT' | 'LOAN' | 'INSURANCE' {
  const t = String(tipoRaw || '').trim();
  if (t === 'Inversión' || t === 'Inversion') return 'INVESTMENT';
  if (t === 'Crédito' || t === 'Credito' || t === 'Préstamo') return 'LOAN';
  if (t === 'Servicios' || t === 'Otro') return 'INSURANCE';
  return 'DEPOSIT_ACCOUNT';
}

/**
 * GET /api/productos
 * Catálogo unificado de productos financieros visible para Supervisor y áreas autorizadas.
 */
productosRouter.get('/', async (req: Request, res: Response) => {
  try {
    const rolHeader = String(req.headers['x-user-role'] || '').toLowerCase();
    const areaQuery = String(req.query.area || '');

    if (rolHeader === 'supervisor' || areaQuery === 'Supervisor') {
      const disponible = await isAreaCatalogAvailable('Supervisor');
      if (!disponible) {
        return res.json([]);
      }
    }

    const productos = await prisma.financial_products.findMany({
      include: {
        product_requirements: true
      },
      orderBy: { id: 'desc' }
    });

    const resultado = productos.map((p) => {
      const tipo = mapDbTypeToUI(p.product_type);
      const tasaInteres =
        p.default_annual_rate != null
          ? Number((Number(p.default_annual_rate) * 100).toFixed(2))
          : 0;
      const montoMinimo = p.minimum_amount ? Number(p.minimum_amount) : 0;
      const montoMaximo = p.maximum_amount ? Number(p.maximum_amount) : 150000;
      const plazoDias = p.maximum_term_days || p.minimum_term_days || 0;

      const requisitos =
        p.product_requirements.map((r) => r.requirement_name).join(', ') ||
        'Identificación oficial vigente y comprobante de domicilio.';

      return {
        id: p.id.toString(),
        codigo: p.code,
        nombre: p.name,
        tipo,
        productTypeRaw: p.product_type,
        descripcion:
          p.description || 'Producto financiero oficial de la cooperativa.',
        tasaInteres,
        montoMinimo,
        montoMaximo,
        plazoMeses: plazoDias > 0 ? Math.max(1, Math.round(plazoDias / 30)) : 0,
        comision: 0,
        requisitos,
        estado: p.is_active ? 'Activo' : 'Inactivo'
      };
    });

    res.json(serializeData(resultado));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo consultar el catálogo de productos.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * POST /api/productos
 * Crea un nuevo producto financiero o convocatoria especial.
 */
productosRouter.post('/', async (req: Request, res: Response) => {
  try {
    const {
      nombre,
      tipo,
      descripcion,
      tasaInteres,
      montoMinimo,
      montoMaximo,
      plazoMeses
    } = req.body;

    const nombreTrim = String(nombre || '').trim();
    if (
      nombreTrim.length < 3 ||
      nombreTrim.length > 160 ||
      !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{3,}/.test(nombreTrim)
    ) {
      return res.status(400).json({
        error:
          'El nombre del producto es obligatorio y debe tener entre 3 y 160 caracteres alfabéticos.'
      });
    }

    const tasaNum =
      tasaInteres !== undefined && tasaInteres !== null && tasaInteres !== ''
        ? Number(tasaInteres)
        : 4.5;
    const minNum =
      montoMinimo !== undefined && montoMinimo !== null && montoMinimo !== ''
        ? Number(montoMinimo)
        : 500;
    const maxNum =
      montoMaximo !== undefined && montoMaximo !== null && montoMaximo !== ''
        ? Number(montoMaximo)
        : Math.max(minNum, 150000);

    if (
      !Number.isFinite(tasaNum) ||
      tasaNum < 0 ||
      tasaNum > 100 ||
      !Number.isFinite(minNum) ||
      minNum < 0 ||
      !Number.isFinite(maxNum) ||
      maxNum < minNum
    ) {
      return res.status(400).json({
        error: 'Verifica los importes y la tasa anual del producto.'
      });
    }

    const codigoGenerado = `PRD-${Date.now()}-${Math.floor(Math.random() * 100)}`;
    const productType = mapUITypeToDb(tipo);
    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
    });

    const termDays =
      Number(plazoMeses) > 0 ? Math.round(Number(plazoMeses) * 30) : 365;

    const nuevo = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      return tx.financial_products.create({
        data: {
          code: codigoGenerado,
          name: nombreTrim,
          product_type: productType,
          description: String(descripcion || '').trim() || 'Producto financiero de la cooperativa.',
          minimum_amount: minNum,
          maximum_amount: maxNum,
          minimum_term_days: 30,
          maximum_term_days: termDays,
          default_annual_rate: Number((tasaNum / 100).toFixed(6)),
          is_active: true
        }
      });
    });

    res.status(201).json(
      serializeData({
        ...nuevo,
        id: nuevo.id.toString(),
        codigo: nuevo.code,
        nombre: nuevo.name,
        tipo: mapDbTypeToUI(nuevo.product_type),
        descripcion: nuevo.description || '',
        tasaInteres: tasaNum,
        montoMinimo: minNum,
        montoMaximo: maxNum,
        plazoMeses: Math.round(termDays / 30),
        comision: 0,
        requisitos: 'Identificación oficial vigente y comprobante de domicilio.',
        estado: nuevo.is_active ? 'Activo' : 'Inactivo'
      })
    );
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo crear el producto financiero.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * PATCH /api/productos/:id/estado
 * Alterna el estado activo / inactivo de un producto financiero.
 */
productosRouter.patch('/:id/estado', async (req: Request, res: Response) => {
  try {
    if (!/^\d+$/.test(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Identificador inválido.' });
    }
    const id = BigInt(req.params.id);
    const prod = await prisma.financial_products.findUnique({ where: { id } });

    if (!prod) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
    });

    const actualizado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      return tx.financial_products.update({
        where: { id },
        data: { is_active: !prod.is_active }
      });
    });

    res.json(serializeData(actualizado));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo actualizar el estado del producto.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});

/**
 * PATCH /api/productos/:id
 * Actualiza datos generales de un producto financiero respetando restricciones de uso.
 */
productosRouter.patch('/:id', async (req: Request, res: Response) => {
  try {
    if (!/^\d+$/.test(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Identificador inválido.' });
    }
    const id = BigInt(req.params.id);
    const existente = await prisma.financial_products.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            accounts: true,
            loan_applications: true,
            product_applications: true
          }
        }
      }
    });

    if (!existente) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }

    const { nombre, tipo, descripcion, tasaInteres, montoMinimo, plazoMeses } =
      req.body;
    const nombreTrim = String(nombre || '').trim();
    if (nombreTrim.length < 3) {
      return res.status(400).json({
        error: 'El nombre del producto es obligatorio (mínimo 3 caracteres).'
      });
    }

    const yaUtilizado =
      existente._count.accounts > 0 ||
      existente._count.loan_applications > 0 ||
      existente._count.product_applications > 0;

    const nuevoTipo = tipo ? mapUITypeToDb(tipo) : existente.product_type;
    const actorId = await resolveActorUserId(req, {
      fallbackRoleCodes: ['SUPERVISOR', 'ADMIN']
    });

    const actualizado = await prisma.$transaction(async (tx) => {
      await setMysqlSessionActor(tx, actorId);
      return tx.financial_products.update({
        where: { id },
        data: {
          name: nombreTrim,
          product_type: yaUtilizado ? existente.product_type : nuevoTipo,
          description:
            descripcion !== undefined ? String(descripcion).trim() : undefined,
          minimum_amount:
            montoMinimo === undefined ? undefined : Number(montoMinimo),
          maximum_term_days:
            plazoMeses !== undefined && Number(plazoMeses) > 0
              ? Math.round(Number(plazoMeses) * 30)
              : undefined,
          default_annual_rate:
            tasaInteres === undefined
              ? undefined
              : Number((Number(tasaInteres) / 100).toFixed(6))
        }
      });
    });

    res.json(serializeData(actualizado));
  } catch (error: any) {
    const clean = sanitizeErrorMessage(
      error,
      'No se pudo actualizar el producto financiero.'
    );
    res.status(clean.status).json({ error: clean.message });
  }
});
