import type { Request } from 'express';
import { prisma } from '../lib/prisma.js';
import { PROJECT_PARAMETERS } from '../config/parameters.js';

export type AreaCatalogo = 'Recepción' | 'Escritorio' | 'Clientes' | 'Supervisor';

export type DisponibilidadCatalogos = Record<AreaCatalogo, boolean>;

export interface ConfigInstitucionalPersistente {
  nombreComercial: string;
  correoInstitucional: string;
  descripcion: string;
  moneda: string;
  formatoFecha: string;
  zonaHoraria: string;
  temaVisual: string;
  organizacionPanel: string;
  notificaciones: {
    solicitudesPrestamos: boolean;
    registrosClientes: boolean;
    actividadPersonal: boolean;
    promocionesBeneficios: boolean;
  };
  seguridad: {
    maxIntentosLogin: number;
    bloqueoMinutos: number;
    sesionInactivaMinutos: number;
  };
  disponibilidadCatalogos: DisponibilidadCatalogos;
}

export const DEFAULT_DISPONIBILIDAD_CATALOGOS: DisponibilidadCatalogos = {
  Recepción: true,
  Escritorio: true,
  Clientes: true,
  Supervisor: true
};

export function buildDefaultSystemConfig(): ConfigInstitucionalPersistente {
  return {
    nombreComercial: 'BANUAT · Cooperativa Financiera',
    correoInstitucional: 'contacto@banuat.local',
    descripcion:
      'Plataforma Integral de Gestión Bancaria y Cooperativa Financiera orientada al ahorro, inversión y crédito social.',
    moneda: String(PROJECT_PARAMETERS.CURRENCY.DEFAULT || 'MXN'),
    formatoFecha: 'dd/mm/yyyy',
    zonaHoraria: 'America/Mexico_City',
    temaVisual: 'claro',
    organizacionPanel: 'predeterminado',
    notificaciones: {
      solicitudesPrestamos: true,
      registrosClientes: true,
      actividadPersonal: true,
      promocionesBeneficios: true
    },
    seguridad: {
      maxIntentosLogin: PROJECT_PARAMETERS.SECURITY.MAX_LOGIN_ATTEMPTS,
      bloqueoMinutos: PROJECT_PARAMETERS.SECURITY.ACCOUNT_LOCK_MINUTES,
      sesionInactivaMinutos: 30
    },
    disponibilidadCatalogos: { ...DEFAULT_DISPONIBILIDAD_CATALOGOS }
  };
}

function normalizeDisponibilidad(raw: any): DisponibilidadCatalogos {
  return {
    Recepción:
      typeof raw?.['Recepción'] === 'boolean'
        ? raw['Recepción']
        : typeof raw?.Recepcion === 'boolean'
        ? raw.Recepcion
        : true,
    Escritorio:
      typeof raw?.Escritorio === 'boolean' ? raw.Escritorio : true,
    Clientes:
      typeof raw?.Clientes === 'boolean' ? raw.Clientes : true,
    Supervisor:
      typeof raw?.Supervisor === 'boolean' ? raw.Supervisor : true
  };
}

export function mergeSystemConfig(raw: any): ConfigInstitucionalPersistente {
  const base = buildDefaultSystemConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }

  return {
    nombreComercial:
      typeof raw.nombreComercial === 'string' && raw.nombreComercial.trim()
        ? raw.nombreComercial.trim()
        : base.nombreComercial,
    correoInstitucional:
      typeof raw.correoInstitucional === 'string' && raw.correoInstitucional.trim()
        ? raw.correoInstitucional.trim()
        : base.correoInstitucional,
    descripcion:
      typeof raw.descripcion === 'string' && raw.descripcion.trim()
        ? raw.descripcion.trim()
        : base.descripcion,
    moneda:
      typeof raw.moneda === 'string' && raw.moneda.trim()
        ? raw.moneda.trim()
        : base.moneda,
    formatoFecha:
      typeof raw.formatoFecha === 'string' && raw.formatoFecha.trim()
        ? raw.formatoFecha.trim()
        : base.formatoFecha,
    zonaHoraria:
      typeof raw.zonaHoraria === 'string' && raw.zonaHoraria.trim()
        ? raw.zonaHoraria.trim()
        : base.zonaHoraria,
    temaVisual:
      typeof raw.temaVisual === 'string' && raw.temaVisual.trim()
        ? raw.temaVisual.trim()
        : base.temaVisual,
    organizacionPanel:
      typeof raw.organizacionPanel === 'string' && raw.organizacionPanel.trim()
        ? raw.organizacionPanel.trim()
        : base.organizacionPanel,
    notificaciones: {
      solicitudesPrestamos:
        typeof raw.notificaciones?.solicitudesPrestamos === 'boolean'
          ? raw.notificaciones.solicitudesPrestamos
          : base.notificaciones.solicitudesPrestamos,
      registrosClientes:
        typeof raw.notificaciones?.registrosClientes === 'boolean'
          ? raw.notificaciones.registrosClientes
          : base.notificaciones.registrosClientes,
      actividadPersonal:
        typeof raw.notificaciones?.actividadPersonal === 'boolean'
          ? raw.notificaciones.actividadPersonal
          : base.notificaciones.actividadPersonal,
      promocionesBeneficios:
        typeof raw.notificaciones?.promocionesBeneficios === 'boolean'
          ? raw.notificaciones.promocionesBeneficios
          : base.notificaciones.promocionesBeneficios
    },
    seguridad: {
      maxIntentosLogin:
        Number.isFinite(Number(raw.seguridad?.maxIntentosLogin)) &&
        Number(raw.seguridad?.maxIntentosLogin) > 0
          ? Number(raw.seguridad.maxIntentosLogin)
          : base.seguridad.maxIntentosLogin,
      bloqueoMinutos:
        Number.isFinite(Number(raw.seguridad?.bloqueoMinutos)) &&
        Number(raw.seguridad?.bloqueoMinutos) > 0
          ? Number(raw.seguridad.bloqueoMinutos)
          : base.seguridad.bloqueoMinutos,
      sesionInactivaMinutos:
        Number.isFinite(Number(raw.seguridad?.sesionInactivaMinutos)) &&
        Number(raw.seguridad?.sesionInactivaMinutos) > 0
          ? Number(raw.seguridad.sesionInactivaMinutos)
          : base.seguridad.sesionInactivaMinutos
    },
    disponibilidadCatalogos: normalizeDisponibilidad(raw.disponibilidadCatalogos)
  };
}

async function ensurePrimaryBranch() {
  let branch = await prisma.branches.findFirst({
    orderBy: { id: 'asc' }
  });
  if (!branch) {
    branch = await prisma.branches.create({
      data: {
        code: 'SUC-001',
        name: 'Sucursal Matriz Centro',
        address: 'Av. Hidalgo 1200, Zona Centro',
        phone: '833 212 3456',
        is_active: true
      }
    });
  }
  return branch;
}

export async function getSystemConfig(): Promise<{
  branch: Awaited<ReturnType<typeof ensurePrimaryBranch>>;
  config: ConfigInstitucionalPersistente;
}> {
  const branch = await ensurePrimaryBranch();
  let rawSettings: any = (branch as any).settings_json ?? null;

  if (typeof rawSettings === 'string') {
    try {
      rawSettings = JSON.parse(rawSettings);
    } catch {
      rawSettings = null;
    }
  }

  // Fallback de recuperación desde audit_logs si settings_json aún está nulo
  if (!rawSettings) {
    const lastSysLog = await prisma.audit_logs.findFirst({
      where: { entity_name: 'system_configuration' },
      orderBy: { id: 'desc' }
    });
    const lastAvailLog = await prisma.audit_logs.findFirst({
      where: { entity_name: 'catalog_availability' },
      orderBy: { id: 'desc' }
    });

    const sysData: any =
      typeof lastSysLog?.new_data === 'string'
        ? JSON.parse(lastSysLog.new_data)
        : lastSysLog?.new_data || {};
    const availData: any =
      typeof lastAvailLog?.new_data === 'string'
        ? JSON.parse(lastAvailLog.new_data)
        : lastAvailLog?.new_data || null;

    rawSettings = {
      ...sysData,
      ...(availData ? { disponibilidadCatalogos: availData } : {})
    };
  }

  return {
    branch,
    config: mergeSystemConfig(rawSettings)
  };
}

export async function saveSystemConfig(
  updater: (current: ConfigInstitucionalPersistente) => ConfigInstitucionalPersistente
): Promise<{
  anterior: ConfigInstitucionalPersistente;
  actual: ConfigInstitucionalPersistente;
  branchId: number;
}> {
  const { branch, config: anterior } = await getSystemConfig();
  const actual = mergeSystemConfig(updater(anterior));

  await prisma.branches.update({
    where: { id: branch.id },
    data: {
      settings_json: actual as any
    }
  });

  return {
    anterior,
    actual,
    branchId: branch.id
  };
}

export async function getAreaAvailability(): Promise<DisponibilidadCatalogos> {
  const { config } = await getSystemConfig();
  return config.disponibilidadCatalogos;
}

export async function isAreaCatalogAvailable(area: AreaCatalogo): Promise<boolean> {
  const disp = await getAreaAvailability();
  return Boolean(disp[area]);
}

function parsePositiveBigInt(value: unknown): bigint | null {
  if (typeof value === 'bigint') {
    return value > BigInt(0) ? value : null;
  }
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return BigInt(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = BigInt(trimmed);
      return parsed > BigInt(0) ? parsed : null;
    }
  }
  return null;
}

export async function resolveActorUserId(
  req?: Request,
  options?: {
    explicitUserId?: unknown;
    fallbackRoleCodes?: string[];
  }
): Promise<bigint | null> {
  const candidates: unknown[] = [
    options?.explicitUserId,
    req?.headers?.['x-user-id'],
    req?.headers?.['x-actor-user-id'],
    (req?.body as any)?.actorUserId,
    (req?.body as any)?.userId,
    (req?.body as any)?.adminUserId,
    (req?.body as any)?.supervisorId,
    (req?.body as any)?.ejecutivoUserId,
    (req?.body as any)?.cajeroId,
    (req?.query as any)?.userId
  ];

  for (const candidate of candidates) {
    const id = parsePositiveBigInt(candidate);
    if (!id) continue;
    const found = await prisma.app_users.findUnique({
      where: { id },
      select: { id: true }
    });
    if (found) return found.id;
  }

  const headerEmail = req?.headers?.['x-user-email'];
  const emailCandidate =
    typeof headerEmail === 'string' && headerEmail.trim()
      ? headerEmail.trim().toLowerCase()
      : null;

  if (emailCandidate) {
    const byEmail = await prisma.app_users.findFirst({
      where: { email: emailCandidate },
      select: { id: true }
    });
    if (byEmail) return byEmail.id;
  }

  if (options?.fallbackRoleCodes && options.fallbackRoleCodes.length > 0) {
    const byRole = await prisma.app_users.findFirst({
      where: {
        is_enabled: true,
        app_user_roles_app_user_roles_user_idToapp_users: {
          some: {
            roles: {
              code: { in: options.fallbackRoleCodes }
            }
          }
        }
      },
      orderBy: { id: 'asc' },
      select: { id: true }
    });
    if (byRole) return byRole.id;
  }

  return null;
}

export async function setMysqlSessionActor(
  tx: any,
  actorUserId: bigint | null
): Promise<void> {
  try {
    if (actorUserId) {
      await tx.$executeRaw`SET @app_user_id = ${actorUserId}`;
    } else {
      await tx.$executeRaw`SET @app_user_id = NULL`;
    }
  } catch {
    // No bloquear si el adaptador no soporta variables de sesión
  }
}

export async function getMysqlConnectionId(db: any = prisma): Promise<bigint> {
  try {
    const rows = await db.$queryRaw<Array<{ cid: bigint | number }>>`SELECT CONNECTION_ID() AS cid`;
    const raw = rows?.[0]?.cid;
    if (raw !== undefined && raw !== null) {
      const parsed = BigInt(raw);
      if (parsed > BigInt(0)) return parsed;
    }
  } catch {
    // Fallback seguro
  }
  return BigInt(1);
}

export async function writeAuditLog(params: {
  db?: any;
  actorUserId?: bigint | null;
  entityName: string;
  entityPk: string | number | bigint;
  action: 'INSERT' | 'UPDATE' | 'DELETE' | 'AUTHORIZE' | 'REJECT';
  newData?: any;
  oldData?: any;
  skipIfRecentTrigger?: boolean;
}): Promise<void> {
  const client = params.db || prisma;
  const pk = String(params.entityPk);

  try {
    if (params.skipIfRecentTrigger) {
      const windowStart = new Date(Date.now() - 3000);
      const existing = await client.audit_logs.findFirst({
        where: {
          entity_name: params.entityName,
          entity_pk: pk,
          action: params.action,
          occurred_at: { gte: windowStart },
          ...(params.actorUserId ? { actor_user_id: params.actorUserId } : {})
        },
        orderBy: { id: 'desc' },
        select: { id: true }
      });
      if (existing) {
        return;
      }
    }

    const connectionId = await getMysqlConnectionId(client);

    await client.audit_logs.create({
      data: {
        actor_user_id: params.actorUserId ?? null,
        entity_name: params.entityName,
        entity_pk: pk,
        action: params.action,
        old_data: params.oldData ?? undefined,
        new_data: params.newData ?? undefined,
        connection_id: connectionId
      }
    });
  } catch (error) {
    console.warn('Error al registrar en audit_logs:', error);
  }
}

export function sanitizeErrorMessage(
  error: any,
  fallbackMessage = 'No se pudo procesar la operación solicitada.'
): { status: number; message: string } {
  const rawMessage = typeof error?.message === 'string' ? error.message : '';

  // Extraer mensajes de negocio de triggers MySQL (SQLSTATE 45000 / code 1644)
  const triggerMatch = rawMessage.match(/message:\s*"([^"]+)"/i);
  if (triggerMatch?.[1] && !triggerMatch[1].toLowerCase().includes('prisma')) {
    return { status: 400, message: triggerMatch[1] };
  }

  if (error?.code === 'P2002') {
    return {
      status: 409,
      message: 'Ya existe un registro con los mismos datos únicos en el sistema.'
    };
  }

  if (error?.code === 'P2000') {
    return {
      status: 400,
      message: 'Uno de los campos excede la longitud máxima permitida.'
    };
  }

  if (error?.code === 'P2003') {
    return {
      status: 400,
      message: 'Referencia relacionada inválida o inexistente.'
    };
  }

  if (error?.code === 'P2028') {
    return {
      status: 503,
      message: 'La operación tardó demasiado en completarse; intente nuevamente.'
    };
  }

  if (rawMessage.includes('customers_chk_1')) {
    return {
      status: 400,
      message: 'El RFC debe tener entre 12 y 13 caracteres válidos.'
    };
  }

  if (rawMessage.includes('customers_chk_2')) {
    return {
      status: 400,
      message: 'La CURP debe tener exactamente 18 caracteres válidos.'
    };
  }

  if (
    rawMessage.includes('loan_applications_chk_') ||
    rawMessage.includes('product_applications_chk_')
  ) {
    return {
      status: 400,
      message: 'Los montos, plazos o tasas de la solicitud están fuera del rango permitido.'
    };
  }

  // Nunca exponer trazas internas de Prisma o SQL al cliente
  if (
    rawMessage.includes('Prisma') ||
    rawMessage.includes('invocation') ||
    rawMessage.includes('ConnectorError') ||
    rawMessage.includes('\n')
  ) {
    return { status: 400, message: fallbackMessage };
  }

  if (rawMessage && rawMessage.length < 220) {
    return { status: 400, message: rawMessage };
  }

  return { status: 500, message: fallbackMessage };
}

export function normalizeWorkerRoleMeta(
  roleCodeRaw?: string | null,
  jobTitleRaw?: string | null
): {
  canonicalRoleCode: string;
  puestoLabel: string;
  categoriaPuesto: 'Supervisor' | 'Escritorio' | 'Cajero' | 'Recepción' | 'Cobranza' | 'Administrador';
} {
  const code = String(roleCodeRaw || '').toUpperCase().trim();
  const title = String(jobTitleRaw || '').toUpperCase().trim();

  if (code === 'ADMIN' || code === 'ADMINISTRADOR' || title.includes('ADMIN')) {
    return {
      canonicalRoleCode: 'ADMIN',
      puestoLabel: 'Administrador',
      categoriaPuesto: 'Administrador'
    };
  }
  if (code === 'SUPERVISOR' || title.includes('SUPERVISOR')) {
    return {
      canonicalRoleCode: 'SUPERVISOR',
      puestoLabel: 'Supervisor',
      categoriaPuesto: 'Supervisor'
    };
  }
  if (code === 'CASHIER' || code === 'CAJERO' || title.includes('CAJER')) {
    return {
      canonicalRoleCode: 'CASHIER',
      puestoLabel: 'Cajero',
      categoriaPuesto: 'Cajero'
    };
  }
  if (
    code === 'ROUTING' ||
    code === 'RECEPCION' ||
    code === 'CANALIZACION' ||
    title.includes('RECEP') ||
    title.includes('CANALIZ')
  ) {
    return {
      canonicalRoleCode: 'ROUTING',
      puestoLabel: 'Recepción',
      categoriaPuesto: 'Recepción'
    };
  }
  if (code === 'COLLECTIONS' || code === 'COBRANZA' || title.includes('COBRANZA')) {
    return {
      canonicalRoleCode: 'COLLECTIONS',
      puestoLabel: 'Cobranza',
      categoriaPuesto: 'Cobranza'
    };
  }

  return {
    canonicalRoleCode: 'EXECUTIVE',
    puestoLabel: 'Escritorio',
    categoriaPuesto: 'Escritorio'
  };
}
