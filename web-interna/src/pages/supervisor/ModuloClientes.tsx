import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Search,
  Users,
  Wallet,
  AlertTriangle,
  Eye,
  Pencil,
  History,
  Save,
  X,
  Landmark,
  PiggyBank,
  CreditCard,
  Clock,
} from 'lucide-react';
import { getApiUrl, getSesionActual } from '../../services/auth';

import './ModuloClientes.css';

type Producto = {
  id: string;
  tipo: 'Cuenta bancaria' | 'Ahorro' | 'Préstamo';
  nombre: string;
  saldo: number;
  pagoMensual?: number;
  tasa?: number;
  frecuencia?: string;
  fechaPago?: string;
  estado: string;
};

type Cliente = {
  id: string;
  nombre: string;
  rfc: string;
  correo: string;
  telefono: string;
  direccion: string;
  fechaRegistro: string;
  ingresos: number;
  gastos: number;
  otrasDeudas: number;
  estadoRaw: string;
  estado: 'Activo' | 'En revisión' | 'Atrasado' | 'Suspendido' | 'Inactivo' | 'Rechazado';
  productos: Producto[];
};

type Modificacion = {
  id: string;
  clienteId: string;
  cliente: string;
  campo: string;
  anterior: string;
  nuevo: string;
  supervisor: string;
  fecha: string;
  motivo: string;
};

type Edicion = {
  telefono: string;
  correo: string;
  direccion: string;
  ingresos: string;
  estado: string;
  motivo: string;
};

const clientesIniciales: Cliente[] = [];

const moneda = (cantidad: number) =>
  cantidad.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 2,
  });

const fechaActual = () =>
  new Date().toLocaleString('es-MX', {
    dateStyle: 'short',
    timeStyle: 'short',
  });

function estadoLegible(estado: string): Cliente['estado'] {
  switch (estado.toUpperCase()) {
    case 'PENDING':
      return 'En revisión';
    case 'BLOCKED':
      return 'Suspendido';
    case 'INACTIVE':
      return 'Inactivo';
    case 'REJECTED':
      return 'Rechazado';
    default:
      return 'Activo';
  }
}

function mapearCliente(dato: Record<string, unknown>): Cliente {
  const estadoRaw = String(dato.statusRaw || dato.estado || 'ACTIVE').toUpperCase();
  return {
    id: String(dato.id),
    nombre: String(dato.nombre || ''),
    rfc: String(dato.rfc || ''),
    correo: String(dato.correo || ''),
    telefono: String(dato.telefono || ''),
    direccion: String(dato.direccion || ''),
    fechaRegistro: String(dato.fechaRegistro || ''),
    ingresos: Number(dato.ingresos || 0),
    gastos: Number(dato.gastos || 0),
    otrasDeudas: Number(dato.otrasDeudas || 0),
    estadoRaw,
    estado:
      dato.estado === 'Atrasado'
        ? 'Atrasado'
        : estadoLegible(estadoRaw),
    productos: Array.isArray(dato.productos)
      ? dato.productos.map((producto) => {
          const item = producto as Record<string, unknown>;
          return {
            id: String(item.id),
            tipo: String(item.tipo || 'Ahorro') as Producto['tipo'],
            nombre: String(item.nombre || ''),
            saldo: Number(item.saldo || 0),
            pagoMensual: Number(item.pagoMensual || 0),
            tasa: Number(item.tasa || 0),
            frecuencia: String(item.frecuencia || ''),
            fechaPago: String(item.fechaPago || ''),
            estado: String(item.estado || ''),
          };
        })
      : [],
  };
}

async function obtenerClientes(): Promise<Cliente[]> {
  const respuesta = await fetch(getApiUrl('/api/clientes'));
  if (!respuesta.ok) {
    throw new Error('No fue posible consultar los clientes.');
  }

  const datos: unknown = await respuesta.json();
  if (!Array.isArray(datos)) {
    throw new Error('El servidor devolvió un formato de clientes inválido.');
  }

  return datos.map((dato) => mapearCliente(dato as Record<string, unknown>));
}

async function obtenerHistorial(
  clienteId: string,
  nombreCliente: string
): Promise<Modificacion[]> {
  const respuesta = await fetch(
    getApiUrl(`/api/clientes/${clienteId}/modificaciones`)
  );
  if (!respuesta.ok) {
    throw new Error('No fue posible consultar el historial del cliente.');
  }

  const datos: unknown = await respuesta.json();
  if (!Array.isArray(datos)) {
    throw new Error('El servidor devolvió un formato de historial inválido.');
  }

  return datos.map((dato, indice) => {
    const item = dato as Record<string, unknown>;
    return {
      id: String(item.id || indice + 1),
      clienteId: String(item.clienteId || clienteId),
      cliente: nombreCliente,
      campo: String(item.campo || 'Condición de pago'),
      anterior: String(item.anterior || '—'),
      nuevo: String(item.nuevo || '—'),
      supervisor: String(item.supervisor || 'Supervisor'),
      fecha: String(item.fecha || fechaActual()),
      motivo: String(item.motivo || 'Ajuste autorizado'),
    };
  });
}

export default function ModuloClientes({
  onVolver,
}: {
  onVolver: () => void;
}) {
  const [clientes, setClientes] = useState<Cliente[]>(clientesIniciales);
  const [errorCarga, setErrorCarga] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [clienteSeleccionado, setClienteSeleccionado] =
    useState<string | null>(null);
  const [mostrarEdicion, setMostrarEdicion] = useState(false);
  const [mostrarHistorial, setMostrarHistorial] = useState(false);
  const [historial, setHistorial] = useState<Modificacion[]>([]);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let activo = true;

    obtenerClientes()
      .then((datos) => {
        if (!activo) return;
        setClientes(datos);
        setErrorCarga('');
      })
      .catch((error: Error) => {
        if (activo) setErrorCarga(error.message);
      });

    return () => {
      activo = false;
    };
  }, []);

  // Cargar historial acumulativo persistido cuando se selecciona un cliente
  useEffect(() => {
    if (!clienteSeleccionado) return;
    let activo = true;

    const nombreSocio =
      clientes.find((c) => c.id === clienteSeleccionado)?.nombre || 'Socio';
    obtenerHistorial(clienteSeleccionado, nombreSocio)
      .then((mapeados) => {
        if (activo) setHistorial(mapeados);
      })
      .catch((err) => {
        console.warn('No se pudo cargar el historial persistido:', err);
      });

    return () => {
      activo = false;
    };
  }, [clienteSeleccionado, clientes]);

  const [edicion, setEdicion] = useState<Edicion>({
    telefono: '',
    correo: '',
    direccion: '',
    ingresos: '',
    estado: 'ACTIVE',
    motivo: '',
  });

  const cliente = clientes.find(
    (item) => item.id === clienteSeleccionado
  );

  const clientesFiltrados = useMemo(
    () =>
      clientes.filter((item) =>
        `${item.nombre} ${item.rfc} ${item.correo}`
          .toLowerCase()
          .includes(busqueda.toLowerCase())
      ),
    [clientes, busqueda]
  );

  const capacidadDisponible = (item: Cliente) =>
    item.ingresos - item.gastos;

  const deudaTotal = (item: Cliente) =>
    item.productos
      .filter((producto) => producto.tipo === 'Préstamo')
      .reduce((total, producto) => total + producto.saldo, 0);

  const porcentajeDeuda = (item: Cliente) =>
    item.ingresos > 0
      ? (item.gastos / item.ingresos) * 100
      : 0;

  const totalPrestamos = clientes.reduce(
    (total, item) =>
      total +
      item.productos.filter(
        (producto) => producto.tipo === 'Préstamo'
      ).length,
    0
  );

  const clientesAtrasados = clientes.filter(
    (item) => item.estado === 'Atrasado'
  ).length;

  const abrirCliente = (id: string) => {
    setClienteSeleccionado(id);
    setHistorial([]);
    setMostrarEdicion(false);
    setMostrarHistorial(false);
  };

  const abrirEdicion = () => {
    if (!cliente) return;

    setEdicion({
      telefono: cliente.telefono,
      correo: cliente.correo,
      direccion: cliente.direccion,
      ingresos: String(cliente.ingresos),
      estado: cliente.estadoRaw,
      motivo: '',
    });

    setMostrarEdicion(true);
  };

  const actualizarCampo = (
    campo: keyof Edicion,
    valor: string
  ) => {
    setEdicion((anterior) => ({
      ...anterior,
      [campo]: valor,
    }));
  };

  const guardarCambios = async () => {
    if (!cliente) return;

    if (!edicion.motivo.trim()) {
      alert('Debes indicar el motivo de la modificación.');
      return;
    }

    const nuevosIngresos = Number(edicion.ingresos);
    if (
      !Number.isFinite(nuevosIngresos) ||
      nuevosIngresos < 0 ||
      !/^\d+(\.\d{1,2})?$/.test(edicion.ingresos.trim())
    ) {
      alert('El ingreso mensual debe ser válido y tener hasta dos decimales.');
      return;
    }

    const cambios = [
      { campo: 'telefono', anterior: cliente.telefono, nuevo: edicion.telefono.trim() },
      { campo: 'correo', anterior: cliente.correo, nuevo: edicion.correo.trim() },
      { campo: 'direccion', anterior: cliente.direccion, nuevo: edicion.direccion.trim() },
      {
        campo: 'ingresos',
        anterior: cliente.ingresos.toFixed(2),
        nuevo: nuevosIngresos.toFixed(2),
      },
      { campo: 'estado', anterior: cliente.estadoRaw, nuevo: edicion.estado },
    ].filter((cambio) => cambio.anterior !== cambio.nuevo);

    if (cambios.length === 0) {
      alert('No se detectaron cambios en la información.');
      return;
    }

    setGuardando(true);
    let guardadas = 0;
    let errorOperacion: unknown;

    try {
      for (const cambio of cambios) {
        const respuesta = await fetch(
          getApiUrl(`/api/clientes/${cliente.id}/modificaciones`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              campo: cambio.campo,
              anterior: cambio.anterior,
              nuevo: cambio.nuevo,
              motivo: edicion.motivo.trim(),
              supervisorNombre: getSesionActual()?.nombre || 'Supervisor',
            }),
          }
        );
        const resultado: unknown = await respuesta.json().catch(() => null);
        if (!respuesta.ok) {
          const mensaje =
            resultado &&
            typeof resultado === 'object' &&
            'error' in resultado &&
            typeof resultado.error === 'string'
              ? resultado.error
              : 'No fue posible guardar la modificación.';
          throw new Error(mensaje);
        }
        guardadas += 1;
      }
    } catch (error) {
      errorOperacion = error;
      console.error('Error al guardar modificaciones del cliente:', error);
    }

    let errorRecarga: unknown;
    try {
      const clientesActualizados = await obtenerClientes();
      setClientes(clientesActualizados);
      const clienteActualizado = clientesActualizados.find(
        (item) => item.id === cliente.id
      );
      if (!clienteActualizado) {
        throw new Error('El cliente no aparece en la respuesta actualizada.');
      }
      setHistorial(
        await obtenerHistorial(cliente.id, clienteActualizado.nombre)
      );
    } catch (error) {
      errorRecarga = error;
      console.error('No se pudieron recargar los datos actualizados del cliente:', error);
    } finally {
      setGuardando(false);
    }

    if (errorOperacion || errorRecarga) {
      const mensajeOperacion =
        errorOperacion instanceof Error
          ? errorOperacion.message
          : 'Ocurrió un error al guardar.';
      const mensajeRecarga =
        errorRecarga instanceof Error
          ? ` Tampoco se pudieron recargar los datos: ${errorRecarga.message}`
          : '';
      alert(
        `Se guardaron ${guardadas} de ${cambios.length} modificaciones. ${mensajeOperacion}${mensajeRecarga}`
      );
      return;
    }

    setMostrarEdicion(false);
    alert(`Se guardaron ${guardadas} modificación(es) y se actualizó el historial.`);
  };

  const volverAlDirectorio = () => {
    setClienteSeleccionado(null);
    setHistorial([]);
    setMostrarEdicion(false);
    setMostrarHistorial(false);
  };

  return (
    <div className="mc-container">
      <div className="mc-header">
        <div>
          <button className="mc-back" onClick={onVolver}>
            <ArrowLeft size={17} />
            Volver al panel
          </button>

          <h1>Administración de Clientes</h1>
          <p>
            Consulta la información financiera y administra las
            condiciones de los productos de cada cliente.
          </p>
        </div>

        {cliente && (
          <button
            className="mc-history-button"
            onClick={() => setMostrarHistorial(!mostrarHistorial)}
          >
            <History size={17} />
            Historial de cambios
          </button>
        )}
      </div>

      {!cliente && (
        <>
          {errorCarga && <p role="alert" className="mc-empty">{errorCarga}</p>}
          <div className="mc-stats">
            <div className="mc-stat-card">
              <div className="mc-stat-icon blue">
                <Users size={21} />
              </div>
              <div>
                <span>Clientes registrados</span>
                <strong>{clientes.length}</strong>
              </div>
            </div>

            <div className="mc-stat-card">
              <div className="mc-stat-icon green">
                <CreditCard size={21} />
              </div>
              <div>
                <span>Préstamos registrados</span>
                <strong>{totalPrestamos}</strong>
              </div>
            </div>

            <div className="mc-stat-card">
              <div className="mc-stat-icon red">
                <AlertTriangle size={21} />
              </div>
              <div>
                <span>Clientes atrasados</span>
                <strong>{clientesAtrasados}</strong>
              </div>
            </div>

            <div className="mc-stat-card">
              <div className="mc-stat-icon purple">
                <Wallet size={21} />
              </div>
              <div>
                <span>Capacidad favorable</span>
                <strong>
                  {
                    clientes.filter(
                      (item) => capacidadDisponible(item) > 0
                    ).length
                  }
                </strong>
              </div>
            </div>
          </div>

          <section className="mc-section">
            <div className="mc-section-heading">
              <div>
                <h2>Directorio de clientes</h2>
                <p>Selecciona un cliente para consultar su información.</p>
              </div>

              <div className="mc-search">
                <Search size={18} />
                <input
                  type="text"
                  placeholder="Buscar por nombre, RFC o correo..."
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                />
              </div>
            </div>

            <div className="mc-table-wrapper">
              <table className="mc-table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>RFC</th>
                    <th>Ingresos mensuales</th>
                    <th>Deuda registrada</th>
                    <th>Capacidad disponible</th>
                    <th>Estado</th>
                    <th>Acción</th>
                  </tr>
                </thead>

                <tbody>
                  {clientesFiltrados.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.nombre}</strong>
                        <small>{item.correo}</small>
                      </td>
                      <td>{item.rfc}</td>
                      <td>{moneda(item.ingresos)}</td>
                      <td>{moneda(deudaTotal(item))}</td>
                      <td
                        className={
                          capacidadDisponible(item) >= 0
                            ? 'mc-positive'
                            : 'mc-negative'
                        }
                      >
                        {moneda(capacidadDisponible(item))}
                      </td>
                      <td>
                        <span
                          className={`mc-status ${item.estado
                            .toLowerCase()
                            .replace(' ', '-')}`}
                        >
                          {item.estado}
                        </span>
                      </td>
                      <td>
                        <button
                          className="mc-view-button"
                          onClick={() => abrirCliente(item.id)}
                        >
                          <Eye size={16} />
                          Ver
                        </button>
                      </td>
                    </tr>
                  ))}

                  {clientesFiltrados.length === 0 && (
                    <tr>
                      <td colSpan={7} className="mc-empty">
                        No se encontraron clientes.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {cliente && (
        <>
          <div className="mc-detail-top">
            <button className="mc-back" onClick={volverAlDirectorio}>
              <ArrowLeft size={17} />
              Volver al directorio
            </button>

            <div>
              <h2>{cliente.nombre}</h2>
              <p>RFC: {cliente.rfc}</p>
            </div>

            <span
              className={`mc-status ${cliente.estado
                .toLowerCase()
                .replace(' ', '-')}`}
            >
              {cliente.estado}
            </span>
          </div>

          <div className="mc-profile-grid">
            <div className="mc-profile-card">
              <span>Correo electrónico</span>
              <strong>{cliente.correo}</strong>
            </div>
            <div className="mc-profile-card">
              <span>Teléfono</span>
              <strong>{cliente.telefono}</strong>
            </div>
            <div className="mc-profile-card">
              <span>Fecha de registro</span>
              <strong>{cliente.fechaRegistro}</strong>
            </div>
          </div>

          <section className="mc-section">
            <div className="mc-section-heading">
              <div>
                <h2>Capacidad de pago</h2>
                <p>
                  Resumen de ingresos, gastos y compromisos financieros
                  mensuales declarados.
                </p>
              </div>

              <button
                className="mc-edit-button"
                onClick={abrirEdicion}
              >
                <Pencil size={16} />
                Editar datos y capacidad
              </button>
            </div>

            <div className="mc-finance-grid">
              <div className="mc-finance-card">
                <span>Ingresos mensuales</span>
                <strong>{moneda(cliente.ingresos)}</strong>
                <small>Ingresos declarados</small>
              </div>

              <div className="mc-finance-card">
                <span>Compromisos mensuales de préstamos</span>
                <strong>{moneda(cliente.gastos)}</strong>
                <small>Cuotas pendientes de préstamos activos</small>
              </div>

              <div className="mc-finance-card">
                <span>Saldo de préstamos activos</span>
                <strong>{moneda(cliente.otrasDeudas)}</strong>
                <small>Saldo principal pendiente</small>
              </div>

              <div className="mc-finance-card highlight">
                <span>Capacidad disponible</span>
                <strong>{moneda(capacidadDisponible(cliente))}</strong>
                <small>Ingresos menos compromisos mensuales</small>
              </div>
            </div>

            <div className="mc-debt-analysis">
              <div>
                <span>Compromisos mensuales / ingresos</span>
                <strong>{porcentajeDeuda(cliente).toFixed(1)}%</strong>
              </div>
              <div className="mc-progress">
                <div
                  style={{
                    width: `${Math.min(
                      porcentajeDeuda(cliente),
                      100
                    )}%`,
                  }}
                />
              </div>
              <small>
                Se calcula con las siguientes cuotas pendientes de cada préstamo activo.
              </small>
            </div>
          </section>

          <section className="mc-section">
            <div className="mc-section-heading">
              <div>
                <h2>Productos financieros</h2>
                <p>
                  Cuentas bancarias, ahorros y préstamos registrados
                  para este cliente.
                </p>
              </div>
            </div>

            <div className="mc-products-grid">
              {cliente.productos.map((producto) => (
                <div
                  className="mc-product-card"
                  key={`${producto.tipo}-${producto.id}`}
                >
                  <div className="mc-product-heading">
                    <div className="mc-product-icon">
                      {producto.tipo === 'Cuenta bancaria' ? (
                        <Landmark size={21} />
                      ) : producto.tipo === 'Ahorro' ? (
                        <PiggyBank size={21} />
                      ) : (
                        <CreditCard size={21} />
                      )}
                    </div>
                    <span>{producto.tipo}</span>
                  </div>

                  <h3>{producto.nombre}</h3>
                  <strong className="mc-product-balance">
                    {moneda(producto.saldo)}
                  </strong>
                  <small>
                    {producto.tipo === 'Préstamo'
                      ? 'Saldo pendiente'
                      : 'Saldo disponible'}
                  </small>

                  {producto.tipo === 'Préstamo' && (
                    <div className="mc-loan-info">
                      <p>
                        <span>Próxima cuota pendiente</span>
                        <strong>
                          {moneda(producto.pagoMensual ?? 0)}
                        </strong>
                      </p>
                      <p>
                        <span>Tasa de interés</span>
                        <strong>{producto.tasa}%</strong>
                      </p>
                      <p>
                        <span>Vencimiento de cuota</span>
                        <strong>{producto.fechaPago}</strong>
                      </p>
                      <p>
                        <span>Estado</span>
                        <strong>{producto.estado}</strong>
                      </p>

                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {mostrarEdicion && (
            <section className="mc-section mc-edit-section">
              <div className="mc-section-heading">
                <div>
                  <h2>Modificar datos del cliente</h2>
                  <p>
                    Actualiza contacto, ingresos o estado. Las deudas se calculan desde los préstamos activos.
                  </p>
                </div>

                <button
                  className="mc-close-button"
                  onClick={() => setMostrarEdicion(false)}
                  aria-label="Cerrar edición"
                >
                  <X size={19} />
                </button>
              </div>

              <div className="mc-form-grid">
                <label>
                  Teléfono
                  <input
                    type="tel"
                    maxLength={25}
                    value={edicion.telefono}
                    onChange={(e) =>
                      actualizarCampo('telefono', e.target.value)
                    }
                  />
                </label>

                <label>
                  Correo electrónico
                  <input
                    type="email"
                    maxLength={254}
                    value={edicion.correo}
                    onChange={(e) =>
                      actualizarCampo('correo', e.target.value)
                    }
                  />
                </label>

                <label className="mc-full-field">
                  Dirección
                  <input
                    type="text"
                    maxLength={255}
                    value={edicion.direccion}
                    onChange={(e) =>
                      actualizarCampo('direccion', e.target.value)
                    }
                  />
                </label>

                <label>
                  Ingresos mensuales
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={edicion.ingresos}
                    onChange={(e) =>
                      actualizarCampo('ingresos', e.target.value)
                    }
                  />
                </label>

                <label>
                  Estado del cliente
                  <select
                    value={edicion.estado}
                    onChange={(e) =>
                      actualizarCampo('estado', e.target.value)
                    }
                  >
                    <option value="ACTIVE">Activo</option>
                    <option value="PENDING">En revisión</option>
                    <option value="BLOCKED">Suspendido</option>
                    <option value="INACTIVE">Inactivo</option>
                    <option value="REJECTED">Rechazado</option>
                  </select>
                </label>

                <label className="mc-full-field">
                  Motivo de la modificación
                  <textarea
                    rows={3}
                    placeholder="Describe por qué se realiza este cambio..."
                    value={edicion.motivo}
                    onChange={(e) =>
                      actualizarCampo('motivo', e.target.value)
                    }
                  />
                </label>
              </div>

              <div className="mc-edit-actions">
                <button
                  className="mc-cancel-button"
                  onClick={() => setMostrarEdicion(false)}
                >
                  Cancelar
                </button>

                <button
                  className="mc-save-button"
                  onClick={guardarCambios}
                  disabled={guardando}
                >
                  <Save size={17} />
                  {guardando ? 'Guardando…' : 'Guardar modificaciones'}
                </button>
              </div>
            </section>
          )}

          {mostrarHistorial && (
            <section className="mc-section mc-history-section">
              <div className="mc-section-heading">
                <div>
                  <h2>Historial de modificaciones</h2>
                  <p>
                    Registro de los cambios realizados a este cliente.
                  </p>
                </div>
                <History size={23} />
              </div>

              {historial.filter(
                (item) => item.clienteId === cliente.id
              ).length === 0 ? (
                <div className="mc-empty-history">
                  <Clock size={28} />
                  <strong>Sin modificaciones registradas</strong>
                  <span>
                    Cuando se realice un cambio, aparecerá aquí.
                  </span>
                </div>
              ) : (
                <div className="mc-history-list">
                  {historial
                    .filter((item) => item.clienteId === cliente.id)
                    .map((item) => (
                      <article className="mc-history-item" key={item.id}>
                        <div className="mc-history-icon">
                          <History size={17} />
                        </div>

                        <div className="mc-history-content">
                          <strong>{item.campo}</strong>

                          <div className="mc-history-values">
                            <span>{item.anterior}</span>
                            <span className="mc-history-arrow">→</span>
                            <strong>{item.nuevo}</strong>
                          </div>

                          <p>
                            Motivo: {item.motivo}
                          </p>

                          <small>
                            {item.supervisor} · {item.fecha}
                          </small>
                        </div>
                      </article>
                    ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}