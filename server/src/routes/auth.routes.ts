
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

  // Compatibilidad temporal con usuarios antiguos.
  if (passwordHash !== clave) {
    return false;
  }

  // Migrar automáticamente la contraseña antigua a bcrypt.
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

  // Reiniciar intentos cuando ya terminó un bloqueo anterior.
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
 * POST /api/auth/login
 *
 * Permite iniciar sesión mediante:
 * - Correo electrónico.
 * - Nombre de usuario.
 * - Número de cuenta.
 *
 * Aplica bloqueo preventivo después de cinco intentos fallidos.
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
    // USUARIOS INSTITUCIONALES DE PRUEBA
    // =====================================================

    if (
      credencial === 'admin@banuat.local' &&
      clave === 'Admin123!'
    ) {
      intentosFallidos.delete(credencial);

      return res.json({
        id: '10',
        usuario: 'admin',
        correo: 'admin@banuat.local',
        nombre: 'Andrea Villarreal',
        rol: 'ADMIN',
        puesto: 'Administradora General'
      });
    }

    if (
      credencial === 'supervisor@banuat.local' &&
      clave === 'Banuat123!'
    ) {
      intentosFallidos.delete(credencial);

      return res.json({
        id: '1',
        usuario: 'supervisor',
        correo: 'supervisor@banuat.local',
        nombre: 'Carlos Ramírez',
        rol: 'SUPERVISOR',
        puesto: 'Supervisor de Sucursal'
      });
    }

    if (
      (credencial === 'ejecutivo@banuat.local' &&
        clave === 'Ejecutivo123!') ||
      (credencial === 'canalizacion@banuat.local' &&
        clave === 'Canalizacion123!') ||
      (credencial === 'recepcion@banuat.local' &&
        clave === 'Recepcion123!')
    ) {
      intentosFallidos.delete(credencial);

      const esCanalizacion =
        credencial.startsWith('canalizacion') ||
        credencial.startsWith('recepcion');

      return res.json({
        id: esCanalizacion ? '4' : '2',
        usuario: esCanalizacion ? 'recepcion' : 'ejecutivo',
        correo: credencial,
        nombre: esCanalizacion ? 'Sofía Navarro' : 'Laura Mendoza',
        rol: esCanalizacion ? 'RECEPCION' : 'EJECUTIVO',
        puesto: esCanalizacion
          ? 'Personal de Recepción'
          : 'Ejecutivo de Escritorio'
      });
    }

    if (
      credencial === 'cajero@banuat.local' &&
      clave === 'Cajero123!'
    ) {
      intentosFallidos.delete(credencial);

      return res.json({
        id: '3',
        usuario: 'cajero',
        correo: 'cajero@banuat.local',
        nombre: 'Marcos Delgado',
        rol: 'CAJERO',
        puesto: 'Cajero de Sucursal'
      });
    }

    if (
      credencial === 'cliente@banuat.local' &&
      clave === 'Cliente123!'
    ) {
      intentosFallidos.delete(credencial);

      return res.json({
        id: '5',
        usuario: 'cliente',
        correo: 'cliente@banuat.local',
        nombre: 'Juan Pérez',
        rol: 'CLIENTE',
        customer_id: '1',
        puesto: 'Socio de la Cooperativa'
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
        estado.intentos >=
        PROJECT_PARAMETERS.SECURITY.MAX_LOGIN_ATTEMPTS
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
    // VERIFICAR CONTRASEÑA CON BCRYPT
    // =====================================================

    const passwordValida = await verificarPassword(
      clave,
      user.password_hash,
      user.id
    );

    if (!passwordValida) {
      const estado = registrarFallo(credencial);

      if (
        estado.intentos >=
        PROJECT_PARAMETERS.SECURITY.MAX_LOGIN_ATTEMPTS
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
    // INICIO DE SESIÓN EXITOSO
    // =====================================================

    intentosFallidos.delete(credencial);

    await prisma.app_users.update({
      where: {
        id: user.id
      },
      data: {
        last_login_at: new Date()
      }
    });

    // =====================================================
    // IDENTIFICAR ROL DEL USUARIO
    // =====================================================

    const rolesUsuario =
      user.app_user_roles_app_user_roles_user_idToapp_users || [];

    const rolesCodes = rolesUsuario.map(
      (ur) => ur.roles.code
    );

    const rolesNames = rolesUsuario.map(
      (ur) => ur.roles.name
    );

    const primerRolCode =
      rolesCodes[0] ||
      (user.employee_id ? 'EXECUTIVE' : 'CUSTOMER');

    let rolNormalizado = 'EJECUTIVO';

    if (
      primerRolCode === 'ADMIN' ||
      primerRolCode === 'ADMINISTRADOR'
    ) {
      rolNormalizado = 'ADMIN';
    } else if (primerRolCode === 'SUPERVISOR') {
      rolNormalizado = 'SUPERVISOR';
    } else if (
      primerRolCode === 'CASHIER' ||
      primerRolCode === 'CAJERO'
    ) {
      rolNormalizado = 'CAJERO';
    } else if (
      primerRolCode === 'ROUTING' ||
      primerRolCode === 'RECEPTION'
    ) {
      rolNormalizado = 'RECEPCION';
    } else if (
      primerRolCode === 'CUSTOMER' ||
      primerRolCode === 'CLIENTE'
    ) {
      rolNormalizado = 'CLIENTE';
    } else if (
      primerRolCode === 'EXECUTIVE' ||
      primerRolCode === 'EJECUTIVO'
    ) {
      rolNormalizado = 'EJECUTIVO';
    }

    // =====================================================
    // OBTENER NOMBRE COMPLETO
    // =====================================================

    const nombreCompleto = user.employees
      ? `${user.employees.first_name} ${user.employees.paternal_surname}`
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
