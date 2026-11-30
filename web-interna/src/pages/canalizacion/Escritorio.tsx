import { useState, useEffect } from "react";
import {
  LayoutDashboard,
  Users,
  UserPlus,
  FileText,
  BriefcaseBusiness,
  ClipboardList,
  History,
  Bell,
  MessageSquare,
  MessageCircleQuestion,
  Menu,
  X,
  Search,
  LogOut,
} from "lucide-react";

import Inicio from "./Inicio";
import Clientes from "./Clientes";
import RegistrarCliente from "./RegistrarCliente";
import Solicitudes from "./Solicitudes";
import Productos, { type ProductoFinanciero } from "./Productos";
import Seguimiento from "./Seguimiento";
import Actividad from "./Actividad";
import MensajesDuda from "./MensajesDuda";

import {
  fetchClientes,
  fetchSolicitudes,
  fetchActividades,
  fetchNotificacionesEscritorio,
  registrarClienteApi,
  registrarSolicitudApi,
  type ActividadItem,
  type DatosRegistroCliente,
  type NotificacionEscritorio,
} from "../../services/escritorio";

import "./Escritorio.css";

export type Modulo =
  | "Inicio"
  | "Registrar cliente"
  | "Clientes"
  | "Solicitudes"
  | "Productos"
  | "Seguimiento"
  | "Actividad"
  | "Mensajes de duda";

export type Cliente = {
  id: number;
  nombre: string;
  customerNumber?: string;
  correo: string;
  telefono: string;
  cuenta: string;
  estado: string;
  rfc?: string;
  curp?: string;
  direccion?: string;
  ingreso?: number;
  tipoIngreso?: string;
  documentos?: {
    ine?: string;
    domicilio?: string;
    rfc?: string;
    fiscal?: string;
  };
};

export type Solicitud = {
  id: number;
  folio?: string;
  cliente: string;
  producto: string;
  monto: number;
  plazo: string;
  fecha: string;
  estado: string;
  estadoCodigo?: string;
  origen?: "loan" | "product";
  tipoProducto?: string;
  ingresos?: number;
  motivo?: string;
  realizadoPor?: string;
  puestoActor?: string;
};

/**
 * Información necesaria para registrar una solicitud.
 * Los IDs son obligatorios porque el backend relaciona
 * la solicitud con el cliente y el producto reales.
 */
export type DatosSolicitud = Omit<
  Solicitud,
  "id" | "fecha" | "estado"
> & {
  clienteId: number;
  productoId: number;
};

const menuPrincipal = [
  { nombre: "Inicio" as Modulo, icono: LayoutDashboard },
  { nombre: "Registrar cliente" as Modulo, icono: UserPlus },
  { nombre: "Clientes" as Modulo, icono: Users },
  { nombre: "Solicitudes" as Modulo, icono: FileText },
  { nombre: "Productos" as Modulo, icono: BriefcaseBusiness },
  { nombre: "Seguimiento" as Modulo, icono: ClipboardList },
  { nombre: "Actividad" as Modulo, icono: History },
  { nombre: "Mensajes de duda" as Modulo, icono: MessageCircleQuestion },
];

type EscritorioProps = {
  onLogout?: () => void;
};

function Escritorio({ onLogout }: EscritorioProps = {}) {
  const [moduloActual, setModuloActual] = useState<Modulo>("Inicio");
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState("");

  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [solicitudes, setSolicitudes] = useState<Solicitud[]>([]);
  const [actividades, setActividades] = useState<ActividadItem[]>([]);
  const [errorActividad, setErrorActividad] = useState<string | null>(null);
  const [notificaciones, setNotificaciones] = useState<NotificacionEscritorio[]>([]);
  const [errorNotificaciones, setErrorNotificaciones] = useState<string | null>(null);
  const [notificacionesAbiertas, setNotificacionesAbiertas] = useState(false);

  const [productoInicial, setProductoInicial] = useState("");
  const [productoInicialId, setProductoInicialId] = useState<number | null>(null);
  const [clienteInicial, setClienteInicial] = useState<Cliente | null>(null);
  const [abrirModalDirecto, setAbrirModalDirecto] = useState(false);

  const cargarActividad = async () => {
    try {
      setActividades(await fetchActividades());
      setErrorActividad(null);
    } catch (error) {
      setErrorActividad(
        error instanceof Error ? error.message : "No se pudo cargar la actividad."
      );
    }
  };

  // Cargar clientes y solicitudes desde el backend.
  useEffect(() => {
    let montado = true;

    async function cargarDatos() {
      const [resultadoClientes, resultadoSolicitudes] = await Promise.allSettled([
        fetchClientes(),
        fetchSolicitudes(),
      ]);
      if (!montado) return;
      if (resultadoClientes.status === "fulfilled") {
        setClientes(resultadoClientes.value);
      } else {
        console.error("No se pudieron cargar los socios:", resultadoClientes.reason);
      }
      if (resultadoSolicitudes.status === "fulfilled") {
        setSolicitudes(resultadoSolicitudes.value);
      } else {
        console.error(
          "No se pudieron cargar las solicitudes:",
          resultadoSolicitudes.reason
        );
      }
      await cargarActividad();
    }

    void cargarDatos();

    return () => {
      montado = false;
    };
  }, []);

  const cargarNotificaciones = async () => {
    try {
      const avisos = await fetchNotificacionesEscritorio();
      setNotificaciones(avisos);
      setErrorNotificaciones(null);
    } catch (error) {
      setErrorNotificaciones(
        error instanceof Error
          ? error.message
          : "No se pudieron cargar las notificaciones."
      );
    }
  };

  useEffect(() => {
    void cargarNotificaciones();
    const timer = window.setInterval(() => {
      void cargarNotificaciones();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const cambiarModulo = (modulo: Modulo) => {
    setModuloActual(modulo);
    setBusqueda("");
    setMenuAbierto(false);
    setAbrirModalDirecto(false);
    setProductoInicial("");
    setProductoInicialId(null);
    setClienteInicial(null);
    setNotificacionesAbiertas(false);
  };

  // Registrar un cliente.
  const registrarCliente = async (
    datos: DatosRegistroCliente
  ): Promise<void> => {
    try {
      const creado = await registrarClienteApi(datos);

      if (!creado) {
        throw new Error("El servidor no devolvió los datos del cliente.");
      }

      setClientes((actuales) => [creado, ...actuales]);
      await cargarActividad();
      cambiarModulo("Clientes");
    } catch (error) {
      console.error("No se pudo registrar el cliente:", error);
      throw error;
    }
  };

  // Registrar una solicitud con los IDs reales.
  const registrarSolicitud = async (
    datos: DatosSolicitud
  ): Promise<void> => {
    try {
      const creada = await registrarSolicitudApi(datos);

      if (!creada) {
        throw new Error("El servidor no devolvió la solicitud registrada.");
      }

      setSolicitudes((actuales) => [creada, ...actuales]);
      await cargarActividad();
      cambiarModulo("Solicitudes");
    } catch (error) {
      console.error("Error al registrar la solicitud:", error);
      throw error;
    }
  };

  // Abrir el formulario desde el catálogo de productos.
  const abrirSolicitud = (producto: ProductoFinanciero) => {
    setProductoInicial(producto.nombre);
    setProductoInicialId(producto.id);
    setClienteInicial(null);
    setAbrirModalDirecto(true);
    setModuloActual("Solicitudes");
    setBusqueda("");
    setMenuAbierto(false);
  };

  // Abrir el formulario desde la ficha de un cliente.
  const abrirSolicitudParaCliente = (cliente: Cliente) => {
    setClienteInicial(cliente);
    setProductoInicial("Préstamo Personal Tradicional");
    setProductoInicialId(null);
    setAbrirModalDirecto(true);
    setModuloActual("Solicitudes");
    setBusqueda("");
    setMenuAbierto(false);
  };

  const renderizarModulo = () => {
    switch (moduloActual) {
      case "Inicio":
        return (
          <Inicio
            clientes={clientes}
            solicitudes={solicitudes}
            actividades={actividades}
            onNavigate={cambiarModulo}
          />
        );

      case "Registrar cliente":
        return (
          <RegistrarCliente
            onRegistrar={registrarCliente}
            onCancelar={() => cambiarModulo("Clientes")}
          />
        );

      case "Clientes":
        return (
          <Clientes
            clientes={clientes}
            busqueda={busqueda}
            onRegistrar={() => cambiarModulo("Registrar cliente")}
            onIniciarSolicitud={abrirSolicitudParaCliente}
          />
        );

      case "Solicitudes":
        return (
          <Solicitudes
            clientes={clientes}
            solicitudes={solicitudes}
            busqueda={busqueda}
            productoInicial={productoInicial}
            productoInicialId={productoInicialId}
            clienteInicial={clienteInicial}
            abrirModalDirecto={abrirModalDirecto}
            onRegistrar={registrarSolicitud}
          />
        );

      case "Productos":
        return <Productos onCrearSolicitud={abrirSolicitud} />;

      case "Seguimiento":
        return (
          <Seguimiento
            solicitudes={solicitudes}
            busqueda={busqueda}
          />
        );

      case "Actividad":
        return (
          <Actividad
            actividades={actividades}
            error={errorActividad}
          />
        );

      case "Mensajes de duda":
        return <MensajesDuda />;

      default:
        return null;
    }
  };

  const mostrarBusqueda =
    moduloActual === "Clientes" ||
    moduloActual === "Solicitudes" ||
    moduloActual === "Seguimiento";

  return (
    <div className="escritorio">
      <div className="escritorio-shell">
        <aside
          className={`es-sidebar ${
            menuAbierto ? "es-sidebar-open" : ""
          }`}
        >
          <div className="es-sidebar-header">
            <div className="es-logo">
              <div className="es-logo-icon">
                <BriefcaseBusiness size={22} />
              </div>

              <div className="es-logo-text">
                <strong>BANUAT</strong>
                <span>ESCRITORIO</span>
              </div>
            </div>

            <button
              className="es-close-menu"
              onClick={() => setMenuAbierto(false)}
              aria-label="Cerrar menú"
            >
              <X size={20} />
            </button>
          </div>

          <div className="es-sidebar-label">MENÚ PRINCIPAL</div>

          <nav className="es-navigation">
            {menuPrincipal.map((item) => {
              const Icono = item.icono;
              const activo = moduloActual === item.nombre;

              return (
                <button
                  key={item.nombre}
                  className={`es-nav-item ${activo ? "active" : ""}`}
                  onClick={() => cambiarModulo(item.nombre)}
                >
                  <Icono size={19} strokeWidth={1.9} />
                  <span>{item.nombre}</span>
                </button>
              );
            })}
          </nav>

          <div className="es-sidebar-bottom">
            <div className="es-sidebar-version">
              <span className="es-version-dot" />
              BANUAT · Sistema interno
            </div>

            {onLogout && (
              <button
                type="button"
                className="es-nav-item"
                onClick={onLogout}
                style={{
                  marginTop: "10px",
                  color: "#ef4444",
                  background: "transparent",
                  border: "none",
                  width: "100%",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "10px 14px",
                  borderRadius: "8px",
                  fontWeight: 500,
                }}
              >
                <LogOut size={19} />
                <span>Cerrar sesión</span>
              </button>
            )}
          </div>
        </aside>

        {menuAbierto && (
          <button
            className="es-sidebar-overlay"
            onClick={() => setMenuAbierto(false)}
            aria-label="Cerrar menú"
          />
        )}

        <main className="es-main">
          <header className="es-topbar">
            <div className="es-top-left">
              <button
                className="es-menu-button"
                onClick={() => setMenuAbierto(true)}
                aria-label="Abrir menú"
              >
                <Menu size={21} />
              </button>

              <div className="es-breadcrumb">
                <span>Escritorio</span>
                <span className="es-breadcrumb-separator">/</span>
                <strong>{moduloActual}</strong>
              </div>
            </div>

            <div className="es-top-actions">
              {mostrarBusqueda && (
                <div className="es-search">
                  <Search size={17} />
                  <input
                    type="text"
                    placeholder="Buscar..."
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                  />
                </div>
              )}

              <button
                className="es-icon-button"
                title="Mensajes de duda"
                aria-label="Abrir mensajes de duda"
                onClick={() => cambiarModulo("Mensajes de duda")}
              >
                <MessageSquare size={19} />
              </button>

              <div style={{ position: "relative" }}>
                <button
                  type="button"
                  className="es-icon-button es-notification"
                  title="Notificaciones"
                  aria-label={`Notificaciones: ${notificaciones.length}`}
                  aria-expanded={notificacionesAbiertas}
                  onClick={() => {
                    setNotificacionesAbiertas((abiertas) => !abiertas);
                    void cargarNotificaciones();
                  }}
                >
                  <Bell size={19} />
                  {notificaciones.length > 0 && (
                    <span className="es-notification-count">
                      {notificaciones.length > 99 ? "99+" : notificaciones.length}
                    </span>
                  )}
                </button>
                {notificacionesAbiertas && (
                  <div
                    role="dialog"
                    aria-label="Avisos recientes"
                    style={{
                      position: "absolute",
                      top: "48px",
                      right: 0,
                      zIndex: 1100,
                      width: "min(360px, calc(100vw - 32px))",
                      maxHeight: "420px",
                      overflowY: "auto",
                      padding: "12px",
                      background: "#ffffff",
                      color: "#1f2937",
                      border: "1px solid #e5e7eb",
                      borderRadius: "12px",
                      boxShadow: "0 12px 28px rgba(0,0,0,.18)",
                    }}
                  >
                    <strong style={{ display: "block", margin: "4px 6px 10px" }}>
                      Avisos recientes
                    </strong>
                    {errorNotificaciones && (
                      <p role="alert" style={{ color: "#b91c1c", fontSize: "13px" }}>
                        {errorNotificaciones}
                      </p>
                    )}
                    {!errorNotificaciones && notificaciones.length === 0 && (
                      <p style={{ margin: "8px 6px", color: "#6b7280", fontSize: "13px" }}>
                        No hay dudas pendientes ni dictámenes recientes.
                      </p>
                    )}
                    {notificaciones.map((aviso) => (
                      <button
                        key={aviso.id}
                        type="button"
                        onClick={() => cambiarModulo(aviso.modulo)}
                        style={{
                          display: "block",
                          width: "100%",
                          padding: "10px",
                          marginTop: "6px",
                          textAlign: "left",
                          color: "#1f2937",
                          background: "#f9fafb",
                          border: "1px solid #e5e7eb",
                          borderRadius: "8px",
                          cursor: "pointer",
                        }}
                      >
                        <strong style={{ display: "block", fontSize: "13px" }}>
                          {aviso.titulo}
                        </strong>
                        <span style={{ display: "block", marginTop: "3px", fontSize: "12px" }}>
                          {aviso.cliente} · {aviso.detalle}
                        </span>
                        <time style={{ display: "block", marginTop: "5px", fontSize: "11px", color: "#6b7280" }}>
                          {new Date(aviso.fecha).toLocaleString("es-MX")}
                        </time>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="es-profile">
                <div className="es-avatar">E</div>

                <div className="es-profile-info">
                  <strong>Ejecutivo</strong>
                  <span>Escritorio</span>
                </div>
              </div>
            </div>
          </header>

          <div className="es-content">{renderizarModulo()}</div>
        </main>
      </div>
    </div>
  );
}

export default Escritorio;