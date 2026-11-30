import { useState, useEffect } from "react";
import {
  MessageCircleQuestion,
  Plus,
  Search,
  UserRound,
  Clock,
  CheckCircle2,
  MessageSquareText,
  X,
  Send,
} from "lucide-react";

import { getApiUrl, getSesionActual } from "../../services/auth";
import { fetchClientes } from "../../services/escritorio";
import type { Cliente } from "./Escritorio";
import "./MensajesDuda.css";

type EstadoConsulta = "Pendiente" | "Atendida";

type Consulta = {
  id: number;
  cliente: string;
  categoria: string;
  asunto: string;
  descripcion: string;
  respuesta: string;
  fecha: string;
  estado: EstadoConsulta;
};

const categorias = [
  "Préstamos",
  "Cuentas",
  "Pagos",
  "Retiros y depósitos",
  "Productos financieros",
  "Beneficios y promociones",
  "Requisitos",
  "Otros",
];

function obtenerActorUserId(): string {
  const userId = getSesionActual()?.id;
  if (!userId || !/^[1-9]\d*$/.test(userId)) {
    throw new Error("No se pudo identificar al usuario de la sesión actual.");
  }
  return userId;
}

export default function MensajesDuda() {
  const [consultas, setConsultas] = useState<Consulta[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState("Todas");
  const [modalAbierto, setModalAbierto] = useState(false);
  const [consultaSeleccionada, setConsultaSeleccionada] =
    useState<number | null>(null);

  const [clienteId, setClienteId] = useState("");
  const [categoria, setCategoria] = useState("Préstamos");
  const [asunto, setAsunto] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [respuesta, setRespuesta] = useState("");
  const [cargandoClientes, setCargandoClientes] = useState(true);
  const [enviandoConsulta, setEnviandoConsulta] = useState(false);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [errorFormulario, setErrorFormulario] = useState<string | null>(null);

  const cargarConsultas = async () => {
    const res = await fetch(getApiUrl("/api/admin/dudas"));
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || "No se pudieron cargar las dudas.");
    }
    if (!Array.isArray(data)) {
      throw new Error("El servidor devolvió una lista de dudas no válida.");
    }
    setConsultas(data);
  };

  useEffect(() => {
    let activo = true;
    Promise.all([fetchClientes(), cargarConsultas()])
      .then(([socios]) => {
        if (activo) setClientes(socios);
      })
      .catch((error: unknown) => {
        if (activo) {
          setErrorCarga(
            error instanceof Error
              ? error.message
              : "No se pudieron cargar los datos de atención."
          );
        }
      })
      .finally(() => {
        if (activo) setCargandoClientes(false);
      });
    return () => {
      activo = false;
    };
  }, []);

  const pendientes = consultas.filter(
    (consulta) => consulta.estado === "Pendiente"
  ).length;

  const atendidas = consultas.filter(
    (consulta) => consulta.estado === "Atendida"
  ).length;

  const consultasFiltradas = consultas.filter((consulta) => {
    const termino = busqueda.toLowerCase();

    const coincideBusqueda =
      consulta.cliente.toLowerCase().includes(termino) ||
      consulta.asunto.toLowerCase().includes(termino) ||
      consulta.categoria.toLowerCase().includes(termino);

    const coincideEstado =
      filtro === "Todas" || consulta.estado === filtro;

    return coincideBusqueda && coincideEstado;
  });

  const registrarConsulta = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorFormulario(null);
    const cliente = clientes.find((socio) => String(socio.id) === clienteId);
    if (!cliente) {
      setErrorFormulario("Selecciona un socio registrado.");
      return;
    }

    setEnviandoConsulta(true);
    try {
      const actorUserId = obtenerActorUserId();
      const res = await fetch(getApiUrl("/api/admin/dudas"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clienteId: cliente.id,
          cliente:
            cliente.customerNumber ||
            cliente.correo ||
            `CTE-${cliente.id}`,
          actorUserId,
          categoria,
          asunto: asunto.trim(),
          descripcion: descripcion.trim(),
        }),
      });
      const resultado = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(resultado?.error || "No se pudo registrar la duda.");
      }
      setConsultas((actuales) => [resultado as Consulta, ...actuales]);
      setClienteId("");
      setCategoria("Préstamos");
      setAsunto("");
      setDescripcion("");
      setModalAbierto(false);
    } catch (error) {
      setErrorFormulario(
        error instanceof Error
          ? error.message
          : "No se pudo registrar la duda."
      );
    } finally {
      setEnviandoConsulta(false);
    }
  };

  const guardarRespuesta = async (id: number) => {
    if (!respuesta.trim()) return;

    try {
      const actorUserId = obtenerActorUserId();
      const res = await fetch(getApiUrl(`/api/admin/dudas/${id}/responder`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ respuesta: respuesta.trim(), actorUserId }),
      });
      const resultado = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(resultado?.error || "No se pudo guardar la respuesta.");
      }
      await cargarConsultas();
      setRespuesta("");
      setConsultaSeleccionada(null);
    } catch (error) {
      setErrorCarga(
        error instanceof Error
          ? error.message
          : "No se pudo guardar la respuesta."
      );
    }
  };

  return (
    <div className="md-container">

      {/* Encabezado */}
      <div className="md-header">
        <div>
          <span className="md-eyebrow">ATENCIÓN AL CLIENTE</span>
          <h1>Mensajes de duda</h1>
          <p>
            Registra y da seguimiento a las consultas de los clientes.
          </p>
        </div>

        <button
          className="md-primary-button"
          onClick={() => {
            setErrorFormulario(null);
            setModalAbierto(true);
          }}
        >
          <Plus size={18} />
          Nueva consulta
        </button>
      </div>

      {errorCarga && (
        <div role="alert" style={{ marginBottom: "16px", color: "#b91c1c" }}>
          {errorCarga}
        </div>
      )}

      {/* Estadísticas */}
      <div className="md-stats">
        <div className="md-stat-card">
          <div className="md-stat-icon md-icon-blue">
            <MessageCircleQuestion size={21} />
          </div>
          <div>
            <span>Total de consultas</span>
            <strong>{consultas.length}</strong>
          </div>
        </div>

        <div className="md-stat-card">
          <div className="md-stat-icon md-icon-orange">
            <Clock size={21} />
          </div>
          <div>
            <span>Pendientes</span>
            <strong>{pendientes}</strong>
          </div>
        </div>

        <div className="md-stat-card">
          <div className="md-stat-icon md-icon-green">
            <CheckCircle2 size={21} />
          </div>
          <div>
            <span>Atendidas</span>
            <strong>{atendidas}</strong>
          </div>
        </div>
      </div>

      {/* Historial */}
      <div className="md-content-card">
        <div className="md-section-header">
          <div>
            <h2>Historial de consultas</h2>
            <p>
              Consulta las dudas registradas y su estado de atención.
            </p>
          </div>
        </div>

        <div className="md-toolbar">
          <div className="md-search">
            <Search size={18} />
            <input
              type="text"
              placeholder="Buscar por cliente, asunto o categoría..."
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>

          <select
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
          >
            <option value="Todas">Todas las consultas</option>
            <option value="Pendiente">Pendientes</option>
            <option value="Atendida">Atendidas</option>
          </select>
        </div>

        <div className="md-list">
          {consultasFiltradas.length > 0 ? (
            consultasFiltradas.map((consulta) => (
              <div className="md-consulta" key={consulta.id}>
                <div className="md-consulta-top">
                  <div className="md-consulta-user">
                    <div className="md-user-avatar">
                      <UserRound size={20} />
                    </div>

                    <div>
                      <strong>{consulta.cliente}</strong>
                      <span>{consulta.fecha}</span>
                    </div>
                  </div>

                  <span
                    className={`md-status ${
                      consulta.estado === "Atendida"
                        ? "md-status-done"
                        : "md-status-pending"
                    }`}
                  >
                    {consulta.estado === "Atendida" ? (
                      <CheckCircle2 size={14} />
                    ) : (
                      <Clock size={14} />
                    )}
                    {consulta.estado}
                  </span>
                </div>

                <div className="md-consulta-body">
                  <span className="md-category">
                    {consulta.categoria}
                  </span>

                  <h3>{consulta.asunto}</h3>
                  <p>{consulta.descripcion}</p>
                </div>

                {consulta.estado === "Atendida" ? (
                  <div className="md-answer">
                    <div className="md-answer-title">
                      <MessageSquareText size={17} />
                      <strong>Respuesta proporcionada</strong>
                    </div>
                    <p>{consulta.respuesta}</p>
                  </div>
                ) : (
                  <div className="md-consulta-actions">
                    {consultaSeleccionada === consulta.id ? (
                      <div className="md-response-box">
                        <label>Respuesta para el cliente</label>
                        <textarea
                          value={respuesta}
                          onChange={(e) => setRespuesta(e.target.value)}
                          placeholder="Escribe la respuesta proporcionada al cliente..."
                          rows={3}
                        />

                        <div className="md-response-actions">
                          <button
                            className="md-cancel-button"
                            onClick={() => {
                              setConsultaSeleccionada(null);
                              setRespuesta("");
                            }}
                          >
                            Cancelar
                          </button>

                          <button
                            className="md-primary-button"
                            onClick={() => guardarRespuesta(consulta.id)}
                            disabled={!respuesta.trim()}
                          >
                            <Send size={16} />
                            Guardar respuesta
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        className="md-answer-button"
                        onClick={() => {
                          setConsultaSeleccionada(consulta.id);
                          setRespuesta("");
                        }}
                      >
                        <MessageSquareText size={16} />
                        Registrar respuesta
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="md-empty">
              <MessageCircleQuestion size={35} />
              <strong>
                {busqueda || filtro !== "Todas"
                  ? "No se encontraron consultas"
                  : "Aún no hay consultas registradas"}
              </strong>
              <p>
                {busqueda || filtro !== "Todas"
                  ? "Intenta cambiar los criterios de búsqueda."
                  : "Cuando registres una duda de un cliente, aparecerá aquí."}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Modal de nueva consulta */}
      {modalAbierto && (
        <div
          className="md-modal-overlay"
          onClick={() => setModalAbierto(false)}
        >
          <div
            className="md-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="md-modal-header">
              <div>
                <h2>Nueva consulta</h2>
                <p>Registra la duda que presenta el cliente.</p>
              </div>

              <button
                className="md-close-button"
                onClick={() => setModalAbierto(false)}
                aria-label="Cerrar"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={registrarConsulta}>
              {errorFormulario && (
                <div role="alert" style={{ marginBottom: "14px", color: "#b91c1c" }}>
                  {errorFormulario}
                </div>
              )}
              <div className="md-form-group">
                <label htmlFor="duda-cliente">Socio solicitante</label>
                <select
                  id="duda-cliente"
                  value={clienteId}
                  onChange={(e) => setClienteId(e.target.value)}
                  disabled={cargandoClientes || clientes.length === 0 || enviandoConsulta}
                  required
                  style={{ color: "#1f2937", backgroundColor: "#ffffff" }}
                >
                  <option value="" style={{ color: "#1f2937", backgroundColor: "#ffffff" }}>
                    {cargandoClientes
                      ? "Cargando socios..."
                      : clientes.length > 0
                        ? "Selecciona un socio"
                        : "No hay socios registrados"}
                  </option>
                  {clientes.map((socio) => (
                    <option
                      key={socio.id}
                      value={socio.id}
                      style={{ color: "#1f2937", backgroundColor: "#ffffff" }}
                    >
                      {socio.nombre} · {socio.customerNumber || `CTE-${socio.id}`} ·{" "}
                      {socio.cuenta || "Sin cuenta"} · #{socio.id}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md-form-group">
                <label>Categoría de la consulta</label>
                <select
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value)}
                  style={{ color: "#1f2937", backgroundColor: "#ffffff" }}
                >
                  {categorias.map((item) => (
                    <option
                      key={item}
                      value={item}
                      style={{ color: "#1f2937", backgroundColor: "#ffffff" }}
                    >
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md-form-group">
                <label>Asunto</label>
                <input
                  type="text"
                  value={asunto}
                  onChange={(e) => setAsunto(e.target.value)}
                  placeholder="Escribe el asunto de la consulta"
                  required
                />
              </div>

              <div className="md-form-group">
                <label>Descripción de la duda</label>
                <textarea
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                  placeholder="Describe la pregunta del cliente..."
                  rows={4}
                  required
                />
              </div>

              <div className="md-modal-footer">
                <button
                  type="button"
                  className="md-cancel-button"
                  onClick={() => setModalAbierto(false)}
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  className="md-primary-button"
                  disabled={
                    enviandoConsulta ||
                    cargandoClientes ||
                    !clienteId ||
                    !asunto.trim() ||
                    !descripcion.trim()
                  }
                >
                  <Plus size={17} />
                  {enviandoConsulta ? "Registrando..." : "Registrar consulta"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
