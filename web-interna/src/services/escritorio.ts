
import type {
  Cliente,
  Solicitud,
  DatosSolicitud,
} from '../pages/canalizacion/Escritorio';
import { getSesionActual } from './auth';

const API_BASE = 'http://localhost:3001/api/escritorio';

function getActorUserId(): string | undefined {
  const sesion = getSesionActual();
  const userId = sesion?.id;
  if (userId && /^[1-9]\d*$/.test(userId)) {
    return userId;
  }
  if (sesion?.correo) {
    return undefined;
  }
  throw new Error('No se pudo identificar al ejecutivo de la sesión actual.');
}

export type ResumenEscritorio = {
  totalClientes: number;
  solicitudesActivas: number;
  atencionesHoy: number;
  productosColocados: number;
  solicitudesRecientes: Solicitud[];
  clientesRecientes: Cliente[];
};

// Datos que se envían al registrar un cliente.
// La contraseña se envía al backend, pero no forma parte
// del objeto Cliente utilizado en el frontend.
export type DatosRegistroCliente = Omit<
  Cliente,
  'id' | 'cuenta' | 'estado'
> & {
  contrasena: string;
};

export async function fetchResumenEscritorio(): Promise<ResumenEscritorio | null> {
  try {
    const res = await fetch(`${API_BASE}/resumen`);

    if (!res.ok) return null;

    return await res.json();
  } catch (error) {
    console.warn(
      'Backend desconectado o no accesible para /resumen:',
      error
    );

    return null;
  }
}

export async function fetchClientes(
  busqueda = ''
): Promise<Cliente[]> {
  const url = busqueda
    ? `${API_BASE}/clientes?q=${encodeURIComponent(busqueda)}`
    : `${API_BASE}/clientes`;
  const res = await fetch(url);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'No se pudieron cargar los socios.');
  }
  if (!Array.isArray(data)) {
    throw new Error('El servidor devolvió una lista de socios no válida.');
  }
  return data;
}

export async function registrarClienteApi(
  datos: DatosRegistroCliente
): Promise<Cliente | null> {
  try {
    const ejecutivoUserId = getActorUserId();
    const res = await fetch(`${API_BASE}/clientes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...datos, ejecutivoUserId }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));

      throw new Error(
        err.error || 'Error al registrar el cliente'
      );
    }

    return await res.json();
  } catch (error) {
    console.error(
      'Error al registrar cliente en backend:',
      error
    );

    throw error;
  }
}

export async function fetchSolicitudes(): Promise<Solicitud[]> {
  const res = await fetch(`${API_BASE}/solicitudes`);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'No se pudieron cargar las solicitudes.');
  }
  if (!Array.isArray(data)) {
    throw new Error('El servidor devolvió una lista de solicitudes no válida.');
  }
  return data;
}

// Registra una solicitud utilizando los identificadores reales
// del cliente y del producto, no solamente sus nombres.
export async function registrarSolicitudApi(
  datos: DatosSolicitud
): Promise<Solicitud> {
  try {
    const ejecutivoUserId = getActorUserId();
    const res = await fetch(`${API_BASE}/solicitudes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        clienteId: datos.clienteId,
        productoId: datos.productoId,

        // Se conservan los nombres como información adicional.
        clienteNombre: datos.cliente,
        productoNombre: datos.producto,

        monto: datos.monto,
        plazo: datos.plazo,
        motivo: datos.motivo,
        ingresos: datos.ingresos,
        ejecutivoUserId,
      }),
    });

    const resultado = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(
        resultado.error || 'Error al registrar la solicitud'
      );
    }

    return resultado as Solicitud;
  } catch (error) {
    console.error(
      'Error al registrar solicitud en backend:',
      error
    );

    throw error;
  }
}

export type ActividadItem = {
  id: string;
  tipo: 'atencion' | 'registro' | 'solicitud';
  descripcion: string;
  cliente: string;
  fecha: string;
  hora: string;
  detalle: string;
  realizadoPor: string;
  puestoActor: string;
};

export async function fetchActividades(): Promise<ActividadItem[]> {
  const res = await fetch(`${API_BASE}/actividad`);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'No se pudo cargar la actividad.');
  }
  if (!Array.isArray(data)) {
    throw new Error('El servidor devolvió una lista de actividad no válida.');
  }
  return data;
}

export type NotificacionEscritorio = {
  id: string;
  tipo: 'duda' | 'dictamen';
  modulo: 'Mensajes de duda' | 'Solicitudes';
  titulo: string;
  cliente: string;
  detalle: string;
  fecha: string;
};

export async function fetchNotificacionesEscritorio(): Promise<NotificacionEscritorio[]> {
  const res = await fetch(`${API_BASE}/notificaciones`);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'No se pudieron cargar las notificaciones.');
  }
  if (!Array.isArray(data)) {
    throw new Error('El servidor devolvió notificaciones no válidas.');
  }
  return data;
}
