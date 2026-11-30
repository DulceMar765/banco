
import { useState, useEffect } from "react";
import {
  Users,
  UserPlus,
  UserRoundCheck,
  FolderOpen,
  Search,
  Filter,
  Eye,
  Clock3,
  FileText,
} from "lucide-react";

import { getApiUrl } from "../../services/auth";
import "./Clientes.css";

type SeccionClientes =
  | "Solicitudes"
  | "Directorio"
  | "Expedientes";

type EstadoCliente =
  | "Activo"
  | "Pendiente"
  | "Rechazado"
  | "Suspendido"
  | "Inactivo";

type ClienteAdmin = {
  id: string;
  codigo: string;
  nombre: string;
  rfc: string;
  curp: string;
  correo: string;
  telefono: string;
  cuenta: string;
  cuentaId?: string | null;
  cuentaEstado?: string | null;
  saldoTotal: number;
  puntos: number;
  ingresoMensual: number;
  egresoMensual: number;
  estado: EstadoCliente;
  fechaAlta: string;
  documentos: {
    id: string;
    tipo: string;
    uri: string;
    hash: string;
    estado: string;
    fecha: string;
  }[];
};

// Normalizar los datos que llegan del backend
function normalizarCliente(c: any): ClienteAdmin {
  const estadosValidos: EstadoCliente[] = [
    "Activo",
    "Pendiente",
    "Rechazado",
    "Suspendido",
    "Inactivo",
  ];

  return {
    id: String(c?.id ?? ""),
    codigo: String(
      c?.codigo ??
      c?.numeroCliente ??
      ""
    ),
    nombre: String(
      c?.nombre ??
      c?.name ??
      ""
    ),
    rfc: String(c?.rfc ?? ""),
    curp: String(c?.curp ?? ""),
    correo: String(
      c?.correo ??
      c?.email ??
      ""
    ),
    telefono: String(c?.telefono ?? ""),
    cuenta: String(
      c?.cuenta ??
      c?.numeroCuenta ??
      ""
    ),
    cuentaId: c?.cuentaId ? String(c.cuentaId) : null,
    cuentaEstado: c?.cuentaEstado ? String(c.cuentaEstado) : null,
    saldoTotal: Number(c?.saldoTotal ?? 0),
    puntos: Number(c?.puntos ?? 0),
    ingresoMensual: Number(c?.ingresoMensual ?? 0),
    egresoMensual: Number(c?.egresoMensual ?? 0),

    estado: estadosValidos.includes(c?.estado)
      ? c.estado
      : "Pendiente",

    fechaAlta: String(c?.fechaAlta ?? ""),

    documentos: Array.isArray(c?.documentos)
      ? c.documentos.map((doc: any, index: number) => ({
          id: String(doc?.id ?? index),
          tipo: String(doc?.tipo ?? ""),
          uri: String(doc?.uri ?? ""),
          hash: String(doc?.hash ?? ""),
          estado: String(doc?.estado ?? "Pendiente"),
          fecha: String(doc?.fecha ?? ""),
        }))
      : [],
  };
}

function Clientes() {
  const [seccionActiva, setSeccionActiva] =
    useState<SeccionClientes>("Solicitudes");

  const [busqueda, setBusqueda] = useState("");
  const [filtroEstado, setFiltroEstado] = useState("Todos");

  const [resumen, setResumen] = useState({
    total: 0,
    activos: 0,
    pendientes: 0,
    revisadas: 0,
  });

  const [clientes, setClientes] = useState<ClienteAdmin[]>([]);
  const [procesandoId, setProcesandoId] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  // Cargar clientes desde el backend
  const cargarClientes = async () => {
    setCargando(true);

    try {
      const res = await fetch(
        getApiUrl("/api/admin/clientes")
      );

      if (!res.ok) {
        throw new Error("No se pudieron cargar los clientes.");
      }

      const data = await res.json();

      if (data && data.resumen) {
        setResumen({
          total: Number(data.resumen.total ?? 0),
          activos: Number(data.resumen.activos ?? 0),
          pendientes: Number(data.resumen.pendientes ?? 0),
          revisadas: Number(data.resumen.revisadas ?? 0),
        });
      }

      setClientes(
        Array.isArray(data?.clientes)
          ? data.clientes.map(normalizarCliente)
          : []
      );

    } catch (err) {
      console.error(
        "Error al cargar clientes de admin:",
        err
      );
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarClientes();
  }, []);

  // Cambiar sección
  const cambiarSeccion = (seccion: SeccionClientes) => {
    setSeccionActiva(seccion);
    setBusqueda("");
    setFiltroEstado("Todos");
  };

  // Actualizar estado del cliente
  const cambiarEstadoCliente = async (
    id: string,
    nuevoEstado: EstadoCliente
  ) => {
    setProcesandoId(id);

    try {
      const res = await fetch(
        getApiUrl(`/api/admin/clientes/${id}/estado`),
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            estado: nuevoEstado,
          }),
        }
      );

      const data = await res.json();

      if (!res.ok) {
        alert(
          data.error ||
          "No se pudo actualizar el estado del cliente."
        );
        return;
      }

      alert(
        data.mensaje ||
        "Estado del cliente actualizado correctamente."
      );

      await cargarClientes();

    } catch (err) {
      console.error(
        "Error al actualizar estado de cliente:",
        err
      );

      alert("No fue posible conectar con el servidor.");

    } finally {
      setProcesandoId(null);
    }
  };

  // Filtrar clientes por texto y estado
  const clientesFiltrados = clientes.filter((c) => {
  // Ignorar registros vacíos o inválidos
  if (!c || typeof c !== "object") {
    return false;
  }

  const q = String(busqueda ?? "").toLocaleLowerCase();

  const campos = [
    c.nombre,
    c.curp,
    c.rfc,
    c.codigo,
    c.cuenta,
    c.correo,
  ];

  const coincideTexto =
    q === "" ||
    campos.some((valor) =>
      String(valor ?? "").toLocaleLowerCase().includes(q)
    );

  const coincideEstado =
    filtroEstado === "Todos" ||
    String(c.estado ?? "") === filtroEstado;

  const coincideSeccion =
    seccionActiva === "Solicitudes"
      ? c.estado === "Pendiente"
      : seccionActiva === "Directorio"
        ? c.estado !== "Pendiente"
        : true;

  return coincideTexto && coincideEstado && coincideSeccion;
});

  // Color de los estados
  const obtenerEstiloEstado = (estado: EstadoCliente) => {
    switch (estado) {
      case "Activo":
        return {
          backgroundColor: "#dcfce7",
          color: "#15803d",
        };

      case "Pendiente":
        return {
          backgroundColor: "#fef3c7",
          color: "#b45309",
        };

      case "Rechazado":
        return {
          backgroundColor: "#fee2e2",
          color: "#b91c1c",
        };

      case "Suspendido":
        return {
          backgroundColor: "#e5e7eb",
          color: "#4b5563",
        };

      default:
        return {
          backgroundColor: "#f3f4f6",
          color: "#374151",
        };
    }
  };

  return (
    <div className="cla-container">

      {/* ENCABEZADO */}
      <div className="cla-heading">
        <div>
          <span className="cla-eyebrow">
            ADMINISTRACIÓN DE CLIENTES
          </span>

          <h2>Gestión de clientes</h2>

          <p>
            Administra las altas, consulta los expedientes y
            supervisa el estado de los clientes de BANUAT.
          </p>
        </div>
      </div>

      {/* INDICADORES */}
      <section className="cla-stats">

        <article className="cla-stat-card">
          <div className="cla-stat-icon orange">
            <Users size={21} />
          </div>

          <div>
            <span>Total de clientes</span>
            <strong>{resumen.total}</strong>
          </div>
        </article>

        <article className="cla-stat-card">
          <div className="cla-stat-icon green">
            <UserRoundCheck size={21} />
          </div>

          <div>
            <span>Clientes activos</span>
            <strong>{resumen.activos}</strong>
          </div>
        </article>

        <article className="cla-stat-card">
          <div className="cla-stat-icon brown">
            <Clock3 size={21} />
          </div>

          <div>
            <span>Altas pendientes</span>
            <strong>{resumen.pendientes}</strong>
          </div>
        </article>

        <article className="cla-stat-card">
          <div className="cla-stat-icon blue">
            <UserPlus size={21} />
          </div>

          <div>
            <span>Altas revisadas</span>
            <strong>{resumen.revisadas}</strong>
          </div>
        </article>

      </section>

      {/* NAVEGACIÓN INTERNA */}
      <section className="cla-section">

        <div className="cla-tabs">

          <button
            type="button"
            className={
              seccionActiva === "Solicitudes" ? "active" : ""
            }
            onClick={() => cambiarSeccion("Solicitudes")}
          >
            <UserPlus size={17} />
            Solicitudes de alta
          </button>

          <button
            type="button"
            className={
              seccionActiva === "Directorio" ? "active" : ""
            }
            onClick={() => cambiarSeccion("Directorio")}
          >
            <Users size={17} />
            Directorio de clientes
          </button>

          <button
            type="button"
            className={
              seccionActiva === "Expedientes" ? "active" : ""
            }
            onClick={() => cambiarSeccion("Expedientes")}
          >
            <FolderOpen size={17} />
            Expedientes
          </button>

        </div>

        {/* CONTENIDO DE LA SECCIÓN */}
        <div className="cla-content">

          <div className="cla-content-heading">
            <div>
              <h3>{seccionActiva}</h3>

              <p>
                {seccionActiva === "Solicitudes" &&
                  "Revisa y administra las solicitudes de registro de nuevos clientes."}

                {seccionActiva === "Directorio" &&
                  "Consulta los clientes registrados en la cooperativa."}

                {seccionActiva === "Expedientes" &&
                  "Localiza y consulta la documentación de los clientes."}
              </p>
            </div>
          </div>

          {/* BÚSQUEDA Y FILTROS */}
          <div className="cla-toolbar">

            <div className="cla-search">
              <Search size={18} />

              <input
                type="text"
                placeholder={
                  seccionActiva === "Solicitudes"
                    ? "Buscar solicitud..."
                    : "Buscar por nombre, CURP o número de cliente..."
                }
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            </div>

            <div className="cla-filter">
              <Filter size={17} />

              <select
                value={filtroEstado}
                onChange={(e) => setFiltroEstado(e.target.value)}
              >
                <option value="Todos">Todos los estados</option>
                <option value="Pendiente">Pendiente</option>
                <option value="Activo">Activo</option>
                <option value="Rechazado">Rechazado</option>
                <option value="Suspendido">Suspendido</option>
                <option value="Inactivo">Inactivo</option>
              </select>
            </div>

          </div>

          {/* SOLICITUDES */}
          {seccionActiva === "Solicitudes" && (
            cargando ? (
              <div className="cla-empty-state">
                <p>Cargando solicitudes...</p>
              </div>
            ) : clientesFiltrados.length === 0 ? (
              <div className="cla-empty-state">
                <div className="cla-empty-icon orange">
                  <UserPlus size={27} />
                </div>

                <h4>No hay solicitudes para mostrar</h4>

                <p>
                  Cuando se registren nuevos clientes, sus solicitudes
                  aparecerán aquí para que puedas revisarlas.
                </p>
              </div>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                  marginTop: "14px",
                }}
              >
                {clientesFiltrados.map((cli) => (
                  <div
                    key={cli.id}
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      padding: "14px 16px",
                      borderRadius: "14px",
                      border: "1px solid #e9e2d8",
                      background: "#ffffff",
                    }}
                  >
                    <div>
                      <strong
                        style={{
                          fontSize: "0.98rem",
                          color: "#231f1b",
                        }}
                      >
                        {cli.nombre} ·{" "}
                        <span style={{ color: "#9a6b3b" }}>
                          {cli.codigo}
                        </span>
                      </strong>

                      <p
                        style={{
                          margin: "4px 0 0",
                          fontSize: "0.84rem",
                          color: "#686057",
                        }}
                      >
                        RFC: {cli.rfc} · CURP: {cli.curp} ·
                        Ingreso declarado:{" "}
                        {cli.ingresoMensual > 0
                          ? `$${cli.ingresoMensual.toLocaleString("es-MX")} MXN`
                          : "No registrado"}{" "}
                        · Alta: {cli.fechaAlta}
                      </p>
                    </div>

                    {/* ESTADO Y ACCIONES */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        style={{
                          padding: "4px 10px",
                          borderRadius: "999px",
                          fontSize: "0.78rem",
                          fontWeight: 600,
                          ...obtenerEstiloEstado(cli.estado),
                        }}
                      >
                        {cli.estado}
                      </span>

                      {/* SOLO LOS PENDIENTES PUEDEN SER APROBADOS O RECHAZADOS */}
                      {cli.estado === "Pendiente" && (
                        <>
                          <button
                            type="button"
                            disabled={procesandoId === cli.id}
                            onClick={() =>
                              cambiarEstadoCliente(cli.id, "Activo")
                            }
                            style={{
                              padding: "6px 12px",
                              borderRadius: "8px",
                              border: "none",
                              background: "#16a34a",
                              color: "#fff",
                              fontWeight: 600,
                              fontSize: "0.8rem",
                              cursor: "pointer",
                              opacity:
                                procesandoId === cli.id ? 0.6 : 1,
                            }}
                          >
                            {procesandoId === cli.id
                              ? "Procesando..."
                              : "Autorizar alta"}
                          </button>

                          <button
                            type="button"
                            disabled={procesandoId === cli.id}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `¿Deseas rechazar el registro de ${cli.nombre}?`
                                )
                              ) {
                                cambiarEstadoCliente(
                                  cli.id,
                                  "Rechazado"
                                );
                              }
                            }}
                            style={{
                              padding: "6px 12px",
                              borderRadius: "8px",
                              border: "1px solid #fecaca",
                              background: "#fff1f2",
                              color: "#b91c1c",
                              fontWeight: 600,
                              fontSize: "0.8rem",
                              cursor: "pointer",
                              opacity:
                                procesandoId === cli.id ? 0.6 : 1,
                            }}
                          >
                            Rechazar
                          </button>
                        </>
                      )}

                      {/* LOS CLIENTES ACTIVOS PUEDEN SER SUSPENDIDOS */}
                      {cli.estado === "Activo" && (
                        <button
                          type="button"
                          disabled={procesandoId === cli.id}
                          onClick={() => {
                            if (
                              window.confirm(
                                `¿Deseas suspender a ${cli.nombre} y bloquear su cuenta?`
                              )
                            ) {
                              cambiarEstadoCliente(
                                cli.id,
                                "Suspendido"
                              );
                            }
                          }}
                          style={{
                            padding: "6px 12px",
                            borderRadius: "8px",
                            border: "1px solid #d6cfc7",
                            background: "#faf8f5",
                            color: "#4a433c",
                            fontWeight: 600,
                            fontSize: "0.8rem",
                            cursor: "pointer",
                          }}
                        >
                          Suspender
                        </button>
                      )}

                      {/* LOS CLIENTES SUSPENDIDOS PUEDEN REACTIVARSE */}
                      {cli.estado === "Suspendido" && (
                        <button
                          type="button"
                          disabled={procesandoId === cli.id}
                          onClick={() => {
                            if (
                              window.confirm(
                                `¿Deseas reactivar a ${cli.nombre} y habilitar su cuenta?`
                              )
                            ) {
                              cambiarEstadoCliente(
                                cli.id,
                                "Activo"
                              );
                            }
                          }}
                          style={{
                            padding: "6px 12px",
                            borderRadius: "8px",
                            border: "1px solid #86efac",
                            background: "#f0fdf4",
                            color: "#15803d",
                            fontWeight: 600,
                            fontSize: "0.8rem",
                            cursor: "pointer",
                          }}
                        >
                          Reactivar
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {/* DIRECTORIO */}
          {seccionActiva === "Directorio" && (
            clientesFiltrados.length === 0 ? (
              <div className="cla-empty-state">
                <div className="cla-empty-icon green">
                  <Users size={27} />
                </div>

                <h4>No hay clientes registrados</h4>

                <p>
                  Aquí aparecerá el directorio general de clientes
                  una vez que existan registros en el sistema.
                </p>
              </div>
            ) : (
              <div
                style={{
                  overflowX: "auto",
                  marginTop: "14px",
                }}
              >
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    fontSize: "0.88rem",
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        borderBottom: "2px solid #ece5db",
                        textAlign: "left",
                        color: "#5e564d",
                      }}
                    >
                      <th style={{ padding: "10px" }}>Código</th>
                      <th style={{ padding: "10px" }}>Socio</th>
                      <th style={{ padding: "10px" }}>Cuenta Oficial</th>
                      <th style={{ padding: "10px" }}>Contacto</th>
                      <th style={{ padding: "10px" }}>Saldo / Puntos</th>
                      <th style={{ padding: "10px" }}>Estado</th>
                      <th style={{ padding: "10px" }}>Acción</th>
                    </tr>
                  </thead>

                  <tbody>
                    {clientesFiltrados.map((cli) => (
                      <tr
                        key={cli.id}
                        style={{
                          borderBottom: "1px solid #f2ede6",
                        }}
                      >
                        <td
                          style={{
                            padding: "10px",
                            fontWeight: 600,
                          }}
                        >
                          {cli.codigo}
                        </td>

                        <td style={{ padding: "10px" }}>
                          <strong>{cli.nombre}</strong>

                          <div
                            style={{
                              fontSize: "0.78rem",
                              color: "#786f66",
                            }}
                          >
                            CURP: {cli.curp}
                          </div>
                        </td>

                        <td style={{ padding: "10px" }}>
                          <div>{cli.cuenta}</div>
                          {cli.cuentaEstado && (
                            <small
                              style={{
                                color:
                                  cli.cuentaEstado === "BLOCKED"
                                    ? "#b91c1c"
                                    : "#15803d",
                                fontWeight: 600,
                              }}
                            >
                              Cuenta: {cli.cuentaEstado === "BLOCKED" ? "Suspendida" : "Activa"}
                            </small>
                          )}
                        </td>

                        <td style={{ padding: "10px" }}>
                          {cli.correo}
                          <br />
                          <small>{cli.telefono}</small>
                        </td>

                        <td style={{ padding: "10px" }}>
                          <strong>
                            $
                            {cli.saldoTotal.toLocaleString("es-MX", {
                              minimumFractionDigits: 2,
                            })}{" "}
                            MXN
                          </strong>

                          <div
                            style={{
                              fontSize: "0.78rem",
                              color: "#b45309",
                            }}
                          >
                            {cli.puntos.toLocaleString("es-MX")} pts
                          </div>
                        </td>

                        <td style={{ padding: "10px" }}>
                          <span
                            style={{
                              padding: "4px 10px",
                              borderRadius: "999px",
                              fontSize: "0.76rem",
                              fontWeight: 600,
                              ...obtenerEstiloEstado(cli.estado),
                            }}
                          >
                            {cli.estado}
                          </span>
                        </td>

                        <td style={{ padding: "10px" }}>
                          {(cli.estado === "Activo" || cli.estado === "Suspendido") && (
                            <button
                              type="button"
                              disabled={procesandoId === cli.id}
                              onClick={() =>
                                cambiarEstadoCliente(
                                  cli.id,
                                  cli.estado === "Activo" ? "Suspendido" : "Activo"
                                )
                              }
                              style={{
                                padding: "5px 10px",
                                borderRadius: "8px",
                                border: "1px solid #d6cfc7",
                                background: "#faf8f5",
                                color: "#4a433c",
                                fontWeight: 600,
                                fontSize: "0.76rem",
                                cursor: "pointer",
                              }}
                            >
                              {cli.estado === "Activo" ? "Suspender cuenta" : "Reactivar cuenta"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {/* EXPEDIENTES */}
          {seccionActiva === "Expedientes" && (
            clientesFiltrados.length === 0 ? (
              <div className="cla-empty-state">
                <div className="cla-empty-icon blue">
                  <FileText size={27} />
                </div>

                <h4>No hay expedientes disponibles</h4>

                <p>
                  Aquí podrás localizar los expedientes y consultar
                  los documentos asociados a cada cliente.
                </p>
              </div>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                  marginTop: "14px",
                }}
              >
                {clientesFiltrados.map((cli) => (
                  <div
                    key={cli.id}
                    style={{
                      padding: "14px 16px",
                      borderRadius: "14px",
                      border: "1px solid #e9e2d8",
                      background: "#ffffff",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "8px",
                        marginBottom: "8px",
                      }}
                    >
                      <strong>
                        {cli.nombre} ({cli.codigo})
                      </strong>

                      <span
                        style={{
                          fontSize: "0.8rem",
                          color: "#686057",
                        }}
                      >
                        RFC: {cli.rfc} · Cuenta: {cli.cuenta}
                      </span>
                    </div>

                    {cli.documentos.length === 0 ? (
                      <p
                        style={{
                          margin: 0,
                          fontSize: "0.83rem",
                          color: "#786f66",
                        }}
                      >
                        Expediente digital en integración (INE, RFC
                        y Comprobante de domicilio verificados en mesa).
                      </p>
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: "8px",
                        }}
                      >
                        {cli.documentos.map((doc) => (
                          <div
                            key={doc.id}
                            style={{
                              padding: "8px 12px",
                              borderRadius: "10px",
                              background: "#f8f6f2",
                              border: "1px solid #e5ddd2",
                              fontSize: "0.8rem",
                            }}
                          >
                            <strong>{doc.tipo}</strong> ·{" "}
                            <span style={{ color: "#15803d" }}>
                              {doc.estado}
                            </span>

                            <div
                              style={{
                                fontSize: "0.73rem",
                                color: "#7c7267",
                                marginTop: "2px",
                              }}
                            >
                              SHA-256: {doc.hash
                                ? `${doc.hash.slice(0, 18)}...`
                                : "No disponible"}{" "}
                              · {doc.fecha}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )
          )}

        </div>
      </section>

      {/* INFORMACIÓN ADMINISTRATIVA */}
      <section className="cla-info">
        <div className="cla-info-icon">
          <Eye size={19} />
        </div>

        <div>
          <h4>Control de registros</h4>

          <p>
            El administrador es responsable de revisar y autorizar
            las altas de clientes. Los trabajadores de recepción y
            escritorio pueden registrar solicitudes, pero no aprobarlas.
          </p>
        </div>
      </section>

    </div>
  );
}

export default Clientes;
