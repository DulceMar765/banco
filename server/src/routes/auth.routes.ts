import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';

import { prisma } from '../lib/prisma.js';
import { PROJECT_PARAMETERS } from '../config/parameters.js';
import { serializeData } from '../utils/serializer.js';

export const authRouter = Router();

// Registro en memoria de intentos fallidos y bloqueos preventivos.
const intentosFallidos = new Map<
  string,
  { intentos: number; bloqueadoHasta?: number }
>();

const esHashBcrypt = (valor: string): boolean => {
  return /^\$2[aby]\$\d{2}\$/.test(valor);
};

/**
 * Verifica la contraseña.
 *
 * - Contraseñas nuevas: bcrypt.compare().
 * - Contraseñas antiguas en texto plano: comparación temporal.
 * - Si una contraseña antigua es correcta, se actualiza a bcrypt.
 */
async function verificarPassword(
  clave: string,
  passwordHash: string,
  userId: bigint
): Promise<boolean> {
  if (!passwordHash) return false;

  if (esHashBcrypt(passwordHash)) {
    return bcrypt.compare(clave, passwordHash);
  }

  // Compatibilidad temporal con contraseñas antiguas.
  if (passwordHash !== clave) {
    return false;
  }

  // Actualizar automáticamente la contraseña antigua a bcrypt.
  try {
    const nuevoHash = await bcrypt.hash(clave, 12);

    await prisma.app_users.update({
      where: { id: userId },
      data: { password_hash: nuevoHash }
    });
  } catch (error) {
    console.warn(
      'No se pudo actualizar el hash de la contraseña antigua:',
      error
    );
  }

  return true;
}

/**
 * Registra un intento fallido.
 */
function registrarFallo(credencial: string) {
  const ahora = Date.now();
  let actual = intentosFallidos.get(credencial);

  if (actual?.bloqueadoHasta && ahora >= actual.bloqueadoHasta) {
    actual = { intentos: 0 };
  }

  if (!actual) {
    actual = { intentos: 0 };
  }

  actual.intentos += 1;

  if (
    actual.intentos >= PROJECT_PARAMETERS.SECURITY.MAX_LOGIN_ATTEMPTS
  ) {
    actual.bloqueadoHasta =
      ahora +
      PROJECT_PARAMETERS.SECURITY.ACCOUNT_LOCK_MINUTES * 60 * 1000;
  }

  intentosFallidos.set(credencial, actual);

  return actual;
}

/**
 * Convierte el código de rol de la base de datos
 * al formato utilizado por el frontend.
 */
function normalizarRol(codigo: string): string | null {
  const roles: Record<string, string> = {
    ADMIN: 'ADMIN',
    ADMINISTRADOR: 'ADMIN',

    SUPERVISOR: 'SUPERVISOR',

    CANALIZACION: 'CANALIZACION',
    ROUTING: 'CANALIZACION',

    RECEPCION: 'RECEPCION',
    RECEPTION: 'RECEPCION',

    EJECUTIVO: 'EJECUTIVO',
    EXECUTIVE: 'EJECUTIVO',

    CAJERO: 'CAJERO',
    CASHIER: 'CAJERO',

    CLIENTE: 'CLIENTE',
    CUSTOMER: 'CLIENTE',
    SOCIO: 'CLIENTE',
    COLLECTIONS: 'COBRANZA',
    COBRANZA: 'COBRANZA'
  };

  return roles[codigo.toUpperCase()] || null;
}

/**
 * POST /api/auth/login
 *
 * Permite iniciar sesión mediante:
 * - Correo electrónico.
 * - Nombre de usuario.
 * - Número de cuenta asociado a un usuario.
 *
 * IMPORTANTE:
 * Solamente permite iniciar sesión con cuentas existentes
 * en la tabla app_users y habilitadas.
 */
authRouter.post('/login', async (req: Request, res: Response) => {
  try {
    const { identificador, correo, password, contrasena } = req.body;

    const credencial = String(
      identificador || correo || ''
    ).trim().toLowerCase();

    const clave = String(password || contrasena || '');

    if (!credencial || !clave) {
      return res.status(400).json({
        error: 'Credenciales incompletas.'
      });
    }

    const ahora = Date.now();
    const estadoIntentos = intentosFallidos.get(credencial);

    // Verificar bloqueo temporal.
    if (
      estadoIntentos?.bloqueadoHasta &&
      ahora < estadoIntentos.bloqueadoHasta
    ) {
      const minutosRestantes = Math.ceil(
        (estadoIntentos.bloqueadoHasta - ahora) / (60 * 1000)
      );

      return res.status(429).json({
        error: `Cuenta bloqueada temporalmente por seguridad. Intenta en ${minutosRestantes} minutos.`
      });
    }

    // =====================================================
    // BUSCAR USUARIO EN LA BASE DE DATOS
    // =====================================================

    let user = await prisma.app_users.findFirst({
      where: {
        OR: [
          { email: credencial },
          { username: credencial }
        ]
      },
      include: {
        employees: true,
        customers: true,
        app_user_roles_app_user_roles_user_idToapp_users: {
          include: {
            roles: true
          }
        }
      }
    });

    // =====================================================
    // BUSCAR POR NÚMERO DE CUENTA
    // =====================================================

    if (!user) {
      const account = await prisma.accounts.findUnique({
        where: {
          account_number: credencial
        },
        include: {
          customers: {
            include: {
              app_users: {
                include: {
                  employees: true,
                  customers: true,
                  app_user_roles_app_user_roles_user_idToapp_users: {
                    include: {
                      roles: true
                    }
                  }
                }
              }
            }
          }
        }
      });

      if (account?.customers?.app_users) {
        user = account.customers.app_users as any;
      }
    }

    // =====================================================
    // VALIDAR EXISTENCIA Y ESTADO DEL USUARIO
    // =====================================================

    if (!user || !user.is_enabled) {
      const estado = registrarFallo(credencial);

      if (
        estado.intentos >= PROJECT_PARAMETERS.SECURITY.MAX_LOGIN_ATTEMPTS
      ) {
        return res.status(429).json({
          error: `Cuenta bloqueada temporalmente por seguridad. Intenta en ${PROJECT_PARAMETERS.SECURITY.ACCOUNT_LOCK_MINUTES} minutos.`
        });
      }

      return res.status(401).json({
        error: 'Credenciales inválidas o cuenta deshabilitada.'
      });
    }

    // =====================================================
    // VALIDAR ESTADO DEL EMPLEADO
    // =====================================================

    if (user.employee_id && user.employees?.status !== 'ACTIVE') {
      registrarFallo(credencial);

      return res.status(403).json({
        error: 'El empleado asociado a esta cuenta no está activo.'
      });
    }

    // =====================================================
    // VERIFICAR CONTRASEÑA
    // =====================================================

    const passwordValida = await verificarPassword(
      clave,
      user.password_hash,
      user.id
    );

    if (!passwordValida) {
      const estado = registrarFallo(credencial);

      if (
        estado.intentos >= PROJECT_PARAMETERS.SECURITY.MAX_LOGIN_ATTEMPTS
      ) {
        return res.status(429).json({
          error: `Cuenta bloqueada temporalmente por seguridad. Intenta en ${PROJECT_PARAMETERS.SECURITY.ACCOUNT_LOCK_MINUTES} minutos.`
        });
      }

      return res.status(401).json({
        error: 'Credenciales inválidas.'
      });
    }

    // =====================================================
    // IDENTIFICAR ROL DESDE LA BASE DE DATOS
    // =====================================================

    const rolesUsuario =
      user.app_user_roles_app_user_roles_user_idToapp_users || [];

    const rolesCodes = rolesUsuario.map(
      (ur) => ur.roles.code
    );

    const rolesNames = rolesUsuario.map(
      (ur) => ur.roles.name
    );

    const primerRolCode = rolesCodes[0];

    // No asignar roles por defecto.
    if (!primerRolCode) {
      return res.status(403).json({
        error: 'La cuenta no tiene un rol asignado en la base de datos.'
      });
    }

    const rolNormalizado = normalizarRol(primerRolCode);

    if (!rolNormalizado) {
      return res.status(403).json({
        error: 'La cuenta tiene un rol no reconocido.'
      });
    }

    // =====================================================
    // VALIDAR RELACIÓN DEL CLIENTE
    // =====================================================

    if (rolNormalizado === 'CLIENTE' && !user.customer_id) {
      return res.status(403).json({
        error: 'La cuenta no está vinculada a un cliente registrado.'
      });
    }

    // =====================================================
    // OBTENER NOMBRE COMPLETO
    // =====================================================

    const nombreCompleto = user.employees
      ? [
          user.employees.first_name,
          user.employees.paternal_surname,
          user.employees.maternal_surname
        ]
          .filter(Boolean)
          .join(' ')
      : user.customers
        ? [
            user.customers.first_name,
            user.customers.middle_name,
            user.customers.paternal_surname,
            user.customers.maternal_surname
          ]
            .filter(Boolean)
            .join(' ')
        : user.username;

    // =====================================================
    // ACTUALIZAR ÚLTIMO INICIO DE SESIÓN
    // =====================================================

    await prisma.app_users.update({
      where: {
        id: user.id
      },
      data: {
        last_login_at: new Date()
      }
    });

    intentosFallidos.delete(credencial);

    // =====================================================
    // RESPUESTA AL FRONTEND
    // =====================================================

    return res.json(
      serializeData({
        id: user.id.toString(),
        usuario: user.username,
        correo: user.email,
        nombre: nombreCompleto,
        rol: rolNormalizado,
        roles: rolesNames,
        employee_id: user.employee_id?.toString() || null,
        customer_id: user.customer_id?.toString() || null
      })
    );

  } catch (error: any) {
    console.error('Error en inicio de sesión:', error);

    return res.status(500).json({
      error: 'Ocurrió un error al iniciar sesión.'
    });
  }
});