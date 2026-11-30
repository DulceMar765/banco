import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { defaultProductRequirements } from '../src/utils/productRequirements.js';

export async function ensureActiveProductRequirements(
  db: PrismaClient = prisma
): Promise<number> {
  const products = await db.financial_products.findMany({
    where: { is_active: true },
    include: { product_requirements: { select: { id: true } } }
  });
  let inserted = 0;

  for (const product of products) {
    if (product.product_requirements.length > 0) continue;

    const created = await db.product_requirements.createMany({
      data: defaultProductRequirements(product.product_type).map(
        (requirement_name, index) => ({
          product_id: product.id,
          requirement_name,
          is_mandatory: true,
          display_order: index + 1
        })
      ),
      skipDuplicates: true
    });
    inserted += created.count;
  }

  return inserted;
}

async function findOrCreateCustomer(
  db: PrismaClient,
  data: {
    customer_number: string;
    first_name: string;
    paternal_surname: string;
    maternal_surname: string;
    rfc: string;
    curp: string;
    email: string;
    phone: string;
    status: 'ACTIVE' | 'PENDING';
  }
) {
  const existing = await db.customers.findFirst({
    where: {
      OR: [
        { customer_number: data.customer_number },
        { rfc: data.rfc }
      ]
    }
  });

  if (existing) {
    return db.customers.update({
      where: { id: existing.id },
      data: {
        customer_number: data.customer_number,
        first_name: data.first_name,
        paternal_surname: data.paternal_surname,
        maternal_surname: data.maternal_surname,
        rfc: data.rfc,
        curp: data.curp,
        email: data.email,
        phone: data.phone,
        status: data.status
      }
    });
  }

  return db.customers.create({ data });
}

async function ensureIncome(
  db: PrismaClient,
  customerId: bigint,
  monthlyAmount: Prisma.Decimal,
  source: string,
  createdBy: bigint | null
) {
  const existing = await db.customer_income_records.findFirst({
    where: { customer_id: customerId, income_source: source },
    orderBy: { id: 'desc' }
  });
  const data = {
    monthly_amount: monthlyAmount,
    is_declared: true,
    verified: false,
    income_source: source,
    valid_from: new Date(new Date().toISOString().slice(0, 10)),
    valid_until: null,
    created_by: createdBy,
    created_at: new Date()
  };

  if (existing) {
    await db.customer_income_records.update({
      where: { id: existing.id },
      data
    });
    return;
  }

  await db.customer_income_records.create({
    data: { customer_id: customerId, ...data }
  });
}

async function ensureActiveSavingsAccount(
  db: PrismaClient,
  customerId: bigint,
  createdBy: bigint | null
) {
  const account = await db.accounts.findFirst({
    where: {
      customer_id: customerId,
      financial_products: { product_type: 'DEPOSIT_ACCOUNT' }
    },
    orderBy: { id: 'asc' }
  });

  if (account) {
    if (account.status !== 'ACTIVE') {
      await db.accounts.update({
        where: { id: account.id },
        data: { status: 'ACTIVE', closed_at: null }
      });
    }
    return;
  }

  const product = await db.financial_products.findFirst({
    where: { product_type: 'DEPOSIT_ACCOUNT', is_active: true },
    orderBy: { id: 'asc' }
  });
  if (!product) {
    return;
  }

  const accountCount = await db.accounts.count();
  const sequence = await db.account_number_sequences.upsert({
    where: { sequence_name: 'ACCOUNT' },
    create: {
      sequence_name: 'ACCOUNT',
      next_value: BigInt(accountCount + 2)
    },
    update: { next_value: { increment: 1 } }
  });
  const accountSequence = sequence.next_value - BigInt(1);
  const accountNumber = `CTA${String(new Date().getFullYear()).slice(-2)}${String(
    accountSequence
  ).padStart(10, '0')}`;

  await db.accounts.create({
    data: {
      account_number: accountNumber,
      customer_id: customerId,
      product_id: product.id,
      balance: new Prisma.Decimal(0),
      status: 'ACTIVE',
      created_by_user_id: createdBy
    }
  });
}

export async function ensureSupervisorSeedCustomers(
  db: PrismaClient = prisma
): Promise<void> {
  const supervisor = await db.app_users.findFirst({
    where: { email: 'supervisor@banuat.local' },
    select: { id: true }
  });
  const createdBy = supervisor?.id ?? null;

  const roberto = await findOrCreateCustomer(db, {
    customer_number: 'CTE-2026-002',
    first_name: 'Roberto',
    paternal_surname: 'Sánchez',
    maternal_surname: 'Díaz',
    rfc: 'SADR880714EF3',
    curp: 'SADR880714HTMRLN02',
    email: 'roberto.sanchez@email.com',
    phone: '833 987 6543',
    status: 'ACTIVE'
  });
  await ensureIncome(
    db,
    roberto.id,
    new Prisma.Decimal('12000.00'),
    'Comercio Independiente',
    createdBy
  );
  await ensureActiveSavingsAccount(db, roberto.id, createdBy);
  await db.loyalty_accounts.upsert({
    where: { customer_id: roberto.id },
    create: {
      customer_id: roberto.id,
      points_balance: BigInt(0),
      status: 'ACTIVE'
    },
    update: { status: 'ACTIVE' }
  });

  await findOrCreateCustomer(db, {
    customer_number: 'CTE-2026-004',
    first_name: 'Alejandro',
    paternal_surname: 'Torres',
    maternal_surname: 'Luna',
    rfc: 'TOLA990101XXX',
    curp: 'TOLA990101HTSRRL04',
    email: 'alejandro.torres.pruebas@banuat.local',
    phone: '833 555 0104',
    status: 'PENDING'
  });

  const lowResourceCustomer = await findOrCreateCustomer(db, {
    customer_number: 'CTE-2026-005',
    first_name: 'Socio',
    paternal_surname: 'Bajo Recursos',
    maternal_surname: 'Prueba',
    rfc: 'SOBR900101XXX',
    curp: 'SOBR900101HTSRRJ05',
    email: 'socio.bajo.recursos@banuat.local',
    phone: '833 555 0105',
    status: 'ACTIVE'
  });
  await ensureIncome(
    db,
    lowResourceCustomer.id,
    new Prisma.Decimal('3500.00'),
    'Ingreso semilla de bajo recursos',
    createdBy
  );
}
