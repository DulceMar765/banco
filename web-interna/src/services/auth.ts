export type Rol =
  | 'cliente'
  | 'supervisor'
  | 'canalizacion'
  | 'ejecutivo'
  | 'cajero'
  | 'recepcion'
  | 'cobranza'
  | 'admin';

export type Usuario = {
  correo: string;
  rol: Rol;
  nombre?: string;
  token?: string;
  id?: string;
  customerId?: string;
  employeeId?: string;
};

const CLAVE_SESION = 'banuat_sesion';

const BASE_API_HOST = 'http://localhost:3001';

/**
 * Inicia sesión exclusivamente mediante el servidor.
 * No existen usuarios ni contraseñas locales de contingencia.
 */
export async function iniciarSesion(
  correo: string,
  contrasena: string
): Promise<{
  ok: boolean;
  usuario?: Usuario;
  error?: string;
  status?: number;
}> {
  const email = correo.trim().toLowerCase();

  if (!email || !contrasena) {
    return {
      ok: false,
      status: 400,
      error: 'Ingresa tu correo y contraseña.'
    };
  }

  try {
    const res = await fetch(`${BASE_API_HOST}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        correo: email,
        contrasena
      })
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          res.status === 429
            ? data.error ||
              'Cuenta bloqueada temporalmente por seguridad. Intenta más tarde.'
            : data.error || 'Correo o contraseña incorrectos.'
      };
    }

    // Normalizar el rol recibido desde la base de datos.
    const rolRaw = String(data.rol || '').toUpperCase();

    const roles: Record<string, Rol> = {
      ADMIN: 'admin',
      ADMINISTRADOR: 'admin',

      SUPERVISOR: 'supervisor',

      CANALIZACION: 'canalizacion',
      ROUTING: 'canalizacion',

      RECEPCION: 'recepcion',
      RECEPTION: 'recepcion',

      CLIENTE: 'cliente',
      CUSTOMER: 'cliente',
      SOCIO: 'cliente',

      CAJERO: 'cajero',
      CASHIER: 'cajero',

      COBRANZA: 'cobranza',
      COLLECTIONS: 'cobranza',

      EJECUTIVO: 'ejecutivo',
      EXECUTIVE: 'ejecutivo'
    };

    const rolNormalizado = roles[rolRaw];

    // No permitir roles desconocidos.
    if (!rolNormalizado) {
      return {
        ok: false,
        status: 403,
        error: 'El usuario no tiene un rol válido asignado.'
      };
    }

    // Validar que el servidor haya devuelto un ID real.
    if (data.id == null || String(data.id).trim() === '') {
      return {
        ok: false,
        status: 500,
        error: 'El servidor no devolvió un identificador válido.'
      };
    }

    const usuario: Usuario = {
      id: String(data.id),

      customerId:
        data.customer_id != null
          ? String(data.customer_id)
          : undefined,

      employeeId:
        data.employee_id != null
          ? String(data.employee_id)
          : undefined,

      correo: data.correo || email,
      rol: rolNormalizado,
      nombre: data.nombre || 'Usuario BANUAT',
      token: data.token || undefined
    };

    // Un cliente debe tener una relación real con customers.
    if (rolNormalizado === 'cliente' && !usuario.customerId) {
      return {
        ok: false,
        status: 403,
        error: 'La cuenta no está vinculada a un cliente registrado.'
      };
    }

    // Los empleados deben tener una relación real con employees.
    if (
      rolNormalizado !== 'cliente' &&
      !usuario.employeeId
    ) {
      return {
        ok: false,
        status: 403,
        error: 'La cuenta no está vinculada a un empleado registrado.'
      };
    }

    localStorage.setItem(
      CLAVE_SESION,
      JSON.stringify(usuario)
    );

    return {
      ok: true,
      status: 200,
      usuario
    };

  } catch (error) {
    console.error(
      'Error al conectar con el servidor de autenticación:',
      error
    );

    return {
      ok: false,
      error: 'No fue posible conectar con el servidor. Verifica que el backend esté iniciado.'
    };
  }
}

/**
 * Recupera la sesión almacenada.
 */
export function getSesionActual(): Usuario | null {
  try {
    const raw = localStorage.getItem(CLAVE_SESION);

    if (!raw) return null;

    return JSON.parse(raw) as Usuario;
  } catch {
    return null;
  }
}

/**
 * Construye las URL del backend.
 */
export function getApiUrl(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }

  const clean = url.startsWith('/') ? url : `/${url}`;

  return `${BASE_API_HOST}${clean}`;
}

/**
 * Realiza peticiones relacionadas con el portal del cliente.
 */
export function fetchSocio(
  url: string,
  init?: RequestInit
): Promise<Response> {
  const sesion = getSesionActual();

  const headers = new Headers(init?.headers || {});

  if (sesion?.id) {
    headers.set('x-user-id', sesion.id);
  }

  if (sesion?.rol === 'cliente' && sesion.customerId) {
    headers.set('x-customer-id', sesion.customerId);
  }

  if (sesion?.correo) {
    headers.set('x-customer-email', sesion.correo);
    headers.set('x-user-email', sesion.correo);
  }

  if (sesion?.rol) {
    headers.set('x-user-role', sesion.rol);
  }

  return fetch(getApiUrl(url), {
    ...init,
    headers
  });
}

/**
 * Cierra la sesión actual.
 */
export function cerrarSesion(): void {
  localStorage.removeItem(CLAVE_SESION);
}

/**
 * Interceptor global de fetch para adjuntar identidad del actor autenticado
 * (x-user-id, x-user-email, x-user-role) a todas las peticiones hacia la API.
 */
let fetchInterceptorInstalado = false;

export function instalarInterceptorSesionFetch(): void {
  if (typeof window === 'undefined' || fetchInterceptorInstalado) {
    return;
  }
  fetchInterceptorInstalado = true;
  const nativeFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const targetUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.toString()
          : input.url;

      if (
        targetUrl.startsWith(BASE_API_HOST) ||
        targetUrl.startsWith('/api/')
      ) {
        const sesion = getSesionActual();
        if (sesion?.id || sesion?.correo) {
          const headers = new Headers(
            init?.headers ||
              (input instanceof Request ? input.headers : undefined)
          );
          if (sesion.id && !headers.has('x-user-id')) {
            headers.set('x-user-id', sesion.id);
          }
          if (sesion.correo && !headers.has('x-user-email')) {
            headers.set('x-user-email', sesion.correo);
          }
          if (sesion.rol && !headers.has('x-user-role')) {
            headers.set('x-user-role', sesion.rol);
          }
          return nativeFetch(input, { ...init, headers });
        }
      }
    } catch {
      // Continuar con fetch nativo ante cualquier excepción
    }
    return nativeFetch(input, init);
  };
}

instalarInterceptorSesionFetch();
