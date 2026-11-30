import type { Prisma } from '@prisma/client';

const DEFAULT_REQUIREMENTS: Record<string, string[]> = {
  DEPOSIT_ACCOUNT: [
    'Identificación oficial vigente',
    'Comprobante de domicilio reciente'
  ],
  LOAN: [
    'Identificación oficial vigente',
    'Comprobante de domicilio reciente',
    'Comprobante de ingresos'
  ],
  INVESTMENT: [
    'Identificación oficial vigente',
    'Cuenta BANUAT activa'
  ],
  INSURANCE: [
    'Identificación oficial vigente',
    'Solicitud del servicio'
  ]
};

export type RequirementRecord = {
  id: bigint;
  requirement_name: string;
  description: string | null;
  is_mandatory: boolean;
  display_order: number;
};

export function defaultProductRequirements(productType: string): string[] {
  return DEFAULT_REQUIREMENTS[productType] || DEFAULT_REQUIREMENTS.INSURANCE;
}

export function parseProductRequirements(
  value: unknown,
  productType: string
): string[] {
  const raw = value === undefined
    ? defaultProductRequirements(productType)
    : value;
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\r\n,]+/)
      : null;

  if (!items || items.length > 30) {
    throw new Error('Los requisitos deben enviarse como una lista de hasta 30 elementos.');
  }

  const requirements = items.map((item) => {
    const name = typeof item === 'string'
      ? item.trim()
      : typeof item === 'object' && item !== null && 'nombre' in item &&
          typeof item.nombre === 'string'
        ? item.nombre.trim()
        : '';
    if (!name || name.length > 160) {
      throw new Error('Cada requisito debe tener entre 1 y 160 caracteres.');
    }
    return name;
  });

  const unique = [...new Map(
    requirements.map((name) => [name.toLocaleLowerCase(), name])
  ).values()];
  if (unique.length !== requirements.length) {
    throw new Error('No se permiten requisitos duplicados.');
  }

  return requirements;
}

export async function persistProductRequirements(
  tx: Prisma.TransactionClient,
  productId: bigint,
  requirements: string[]
): Promise<void> {
  for (const [index, requirementName] of requirements.entries()) {
    await tx.product_requirements.upsert({
      where: {
        product_id_requirement_name: {
          product_id: productId,
          requirement_name: requirementName
        }
      },
      create: {
        product_id: productId,
        requirement_name: requirementName,
        is_mandatory: true,
        display_order: index + 1
      },
      update: {
        is_mandatory: true,
        display_order: index + 1
      }
    });
  }
}

export function serializeProductRequirements(
  requirements: RequirementRecord[]
) {
  return requirements
    .slice()
    .sort((a, b) =>
      a.display_order - b.display_order ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    )
    .map((requirement) => ({
      id: requirement.id.toString(),
      nombre: requirement.requirement_name,
      descripcion: requirement.description || '',
      obligatorio: requirement.is_mandatory,
      orden: requirement.display_order
    }));
}
