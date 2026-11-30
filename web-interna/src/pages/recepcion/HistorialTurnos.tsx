import { useState, useEffect, useCallback } from "react";
import {
  History,
  Search,
  CalendarDays,
  Ticket,
  UserRound,
  Filter,
  Info,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

import { getApiUrl } from "../../services/auth";
import "./HistorialTurnos.css";

type EstadoTurno =
  | "WAITING"
  | "CALLED"
  | "IN_SERVICE"
  | "COMPLETED"
  | "CANCELLED"
  | "NO_SHOW";

type TurnoItem = {
  id: string;
  turno: string;
  customerNumber?: string | null;
  persona: string;
  tipoPersona: string;
  tramite: string;
  fecha: string;
  hora: string;
  area: string;
  estado: EstadoTurno;
  estadoLabel?: string;
  prioridad?: number;
  atendidoPor?: string;
};

const ESTILOS_ESTADO: Record<
  EstadoTurno,
  { label: string; bg: string; color: string; border: string }
> = {
  WAITING: {
    label: "En espera",
    bg: "#fffbeb",
    color: "#b45309",
    border: "#fde68a",
  },
  CALLED: {
    label: "Llamado",
    bg: "#fff7ed",
    color: "#c2410c",
    border: "#fed7aa",
  },
  IN_SERVICE: {
    label: "En atención",
    bg: "#eff6ff",
    color: "#1d4ed8",
    border: "#bfdbfe",
  },
  COMPLETED: {
    label: "Completado",
    bg: "#ecfdf5",
    color: "#047857",
    border: "#a7f3d0",
  },
  CANCELLED: {
    label: "Cancelado",
    bg: "#fef2f2",
    color: "#b91c1c",
    border: "#fecaca",
  },
  NO_SHOW: {
    label: "No se presentó",
    bg: "#f3f4f6",
    color: "#4b5563",
    border: "#e5e7eb",
  },
};

const HistorialTurnos = () => {
  const [busqueda, setBusqueda] = useState("");
  const [fecha, setFecha] = useState("");
  const [estadoFiltro, setEstadoFiltro] = useState("TODOS");
  const [turnos, setTurnos] = useState<TurnoItem[]>([]);
  const [actualizandoId, setActualizandoId] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{
    tipo: "ok" | "error";
    texto: string;
  } | null>(null);

  const cargarTurnos = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (fecha) params.append("fecha", fecha);
      if (estadoFiltro && estadoFiltro !== "TODOS") {
        params.append("estado", estadoFiltro);
      }
      if (busqueda.trim()) params.append("busqueda", busqueda.trim());

      const query = params.toString();
      const url = getApiUrl(`/api/turnos${query ? `?${query}` : ""}`);

      const res = await fetch(url);
      const data = await res.json();
      if (Array.isArray(data)) {
        setTurnos(data);
      }
    } catch (err) {
      console.warn("Error al cargar historial de turnos:", err);
    }
  }, [fecha, estadoFiltro, busqueda]);

  useEffect(() => {
    void cargarTurnos();
  }, [cargarTurnos]);

  const cambiarEstadoTurno = async (id: string, nuevoEstado: EstadoTurno) => {
    try {
      setActualizandoId(id);
      setMensaje(null);

      const res = await fetch(getApiUrl(`/api/turnos/${id}/estado`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: nuevoEstado }),
      });

      const data = await res.json();
      if (!res.ok) {
        setMensaje({
          tipo: "error",
          texto: data?.error || "No se pudo actualizar el estado del turno.",
        });
        return;
      }

      setMensaje({
        tipo: "ok",
        texto:
          data?.mensaje ||
          `Estado actualizado a ${ESTILOS_ESTADO[nuevoEstado]?.label || nuevoEstado}.`,
      });
      await cargarTurnos();
    } catch (error) {
      console.error("Error al actualizar turno:", error);
      setMensaje({
        tipo: "error",
        texto: "No fue posible conectar con el servidor para actualizar el turno.",
      });
    } finally {
      setActualizandoId(null);
    }
  };

  const renderAccionesSala = (t: TurnoItem) => {
    const ocupado = actualizandoId === t.id;

    if (t.estado === "WAITING") {
      return (
        <div className="ht-actions">
          <button
            type="button"
            className="ht-action-btn call"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "CALLED")}
          >
            Llamar
          </button>
          <button
            type="button"
            className="ht-action-btn noshow"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "NO_SHOW")}
          >
            No asistió
          </button>
          <button
            type="button"
            className="ht-action-btn cancel"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "CANCELLED")}
          >
            Cancelar
          </button>
        </div>
      );
    }

    if (t.estado === "CALLED") {
      return (
        <div className="ht-actions">
          <button
            type="button"
            className="ht-action-btn service"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "IN_SERVICE")}
          >
            Iniciar atención
          </button>
          <button
            type="button"
            className="ht-action-btn noshow"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "NO_SHOW")}
          >
            No asistió
          </button>
          <button
            type="button"
            className="ht-action-btn cancel"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "CANCELLED")}
          >
            Cancelar
          </button>
        </div>
      );
    }

    if (t.estado === "IN_SERVICE") {
      return (
        <div className="ht-actions">
          <button
            type="button"
            className="ht-action-btn complete"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "COMPLETED")}
          >
            Completar
          </button>
          <button
            type="button"
            className="ht-action-btn cancel"
            disabled={ocupado}
            onClick={() => cambiarEstadoTurno(t.id, "CANCELLED")}
          >
            Cancelar
          </button>
        </div>
      );
    }

    return (
      <span style={{ fontSize: "12px", color: "#9ca3af", fontWeight: 600 }}>
        Finalizado
      </span>
    );
  };

  return (
    <div className="ht-container">
      {/* ENCABEZADO */}
      <div className="ht-header">
        <div>
          <span className="ht-eyebrow">
            <History size={15} />
            CONTROL DE TURNOS EN SALA
          </span>

          <h1>Historial y control de turnos</h1>

          <p>
            Supervisa los turnos asignados por prioridad, consulta quién los
            atendió y actualiza su estado en sala en tiempo real.
          </p>
        </div>

        <div className="ht-header-icon">
          <History size={30} />
        </div>
      </div>

      {/* AVISO */}
      <div className="ht-notice">
        <div className="ht-notice-icon">
          <Info size={21} />
        </div>

        <div>
          <h3>Seguimiento y canalización en sala</h3>
          <p>
            Desde este panel puedes llamar turnos en espera, iniciar su
            atención, marcar su conclusión o registrar ausencias y
            cancelaciones con trazabilidad completa en auditoría.
          </p>
        </div>
      </div>

      {mensaje && (
        <div
          role="status"
          style={{
            padding: "12px 16px",
            borderRadius: "10px",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            fontSize: "13px",
            fontWeight: 600,
            backgroundColor: mensaje.tipo === "ok" ? "#ecfdf5" : "#fef2f2",
            color: mensaje.tipo === "ok" ? "#065f46" : "#991b1b",
            border: `1px solid ${
              mensaje.tipo === "ok" ? "#a7f3d0" : "#fecaca"
            }`,
          }}
        >
          {mensaje.tipo === "ok" ? (
            <CheckCircle2 size={18} />
          ) : (
            <AlertCircle size={18} />
          )}
          <span>{mensaje.texto}</span>
        </div>
      )}

      {/* FILTROS */}
      <section className="ht-filters-section">
        <div className="ht-section-heading">
          <div>
            <h2>Buscar turnos</h2>
            <p>Utiliza los filtros para localizar o gestionar un turno.</p>
          </div>

          <span className="ht-filter-label">
            <Filter size={15} />
            Filtros
          </span>
        </div>

        <div className="ht-filters">
          <div className="ht-search">
            <Search size={19} />

            <input
              type="text"
              placeholder="Buscar por turno, socio, código CTE o personal..."
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>

          <div className="ht-date-filter">
            <CalendarDays size={18} />

            <input
              type="date"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              aria-label="Filtrar por fecha"
            />
          </div>

          <div className="ht-status-filter">
            <Filter size={17} />

            <select
              value={estadoFiltro}
              onChange={(e) => setEstadoFiltro(e.target.value)}
              aria-label="Filtrar por estado"
            >
              <option value="TODOS">Todos los estados</option>
              <option value="WAITING">En espera</option>
              <option value="CALLED">Llamado</option>
              <option value="IN_SERVICE">En atención</option>
              <option value="COMPLETED">Completado</option>
              <option value="NO_SHOW">No se presentó</option>
              <option value="CANCELLED">Cancelado</option>
            </select>
          </div>
        </div>
      </section>

      {/* TABLA */}
      <section className="ht-table-section">
        <div className="ht-table-header">
          <div className="ht-table-title">
            <Ticket size={21} />
            <h2>Registros de turnos ({turnos.length})</h2>
          </div>
        </div>

        <div className="ht-table-wrapper">
          <table className="ht-table">
            <thead>
              <tr>
                <th>Turno</th>
                <th>Persona</th>
                <th>Tipo</th>
                <th>Trámite</th>
                <th>Fecha / Hora</th>
                <th>Área asignada</th>
                <th>Estado</th>
                <th>Atendido por</th>
                <th>Control en sala</th>
              </tr>
            </thead>

            <tbody>
              {turnos.length > 0 ? (
                turnos.map((t) => {
                  const metaEstado = ESTILOS_ESTADO[t.estado] || {
                    label: t.estadoLabel || t.estado,
                    bg: "#f3f4f6",
                    color: "#374151",
                    border: "#e5e7eb",
                  };

                  return (
                    <tr key={t.id}>
                      <td>
                        <strong style={{ color: "#d97706" }}>{t.turno}</strong>
                        {typeof t.prioridad === "number" && (
                          <small
                            style={{
                              display: "block",
                              fontSize: "10px",
                              color: "#8b796c",
                            }}
                          >
                            Prioridad {t.prioridad}
                          </small>
                        )}
                      </td>
                      <td>
                        <strong style={{ color: "#2d241e" }}>{t.persona}</strong>
                        {t.customerNumber && (
                          <small
                            style={{
                              display: "block",
                              fontSize: "11px",
                              color: "#7c6f64",
                            }}
                          >
                            {t.customerNumber}
                          </small>
                        )}
                      </td>
                      <td>{t.tipoPersona}</td>
                      <td>{t.tramite}</td>
                      <td>
                        <span>{t.fecha}</span>
                        <small
                          style={{
                            display: "block",
                            fontSize: "11px",
                            color: "#888",
                          }}
                        >
                          {t.hora}
                        </small>
                      </td>
                      <td>
                        <span
                          style={{
                            padding: "3px 8px",
                            borderRadius: "6px",
                            fontSize: "12px",
                            fontWeight: 600,
                            backgroundColor:
                              t.area === "Caja" ? "#fff7ed" : "#f0fdf4",
                            color: t.area === "Caja" ? "#c2410c" : "#15803d",
                          }}
                        >
                          {t.area}
                        </span>
                      </td>
                      <td>
                        <span
                          style={{
                            display: "inline-block",
                            padding: "4px 9px",
                            borderRadius: "999px",
                            fontSize: "11px",
                            fontWeight: 700,
                            backgroundColor: metaEstado.bg,
                            color: metaEstado.color,
                            border: `1px solid ${metaEstado.border}`,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {t.estadoLabel || metaEstado.label}
                        </span>
                      </td>
                      <td>
                        <span
                          style={{
                            fontSize: "12px",
                            fontWeight:
                              t.atendidoPor && t.atendidoPor !== "Sin asignar"
                                ? 600
                                : 400,
                            color:
                              t.atendidoPor && t.atendidoPor !== "Sin asignar"
                                ? "#1f2937"
                                : "#9ca3af",
                          }}
                        >
                          {t.atendidoPor || "Sin asignar"}
                        </span>
                      </td>
                      <td>{renderAccionesSala(t)}</td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={9} className="ht-empty-cell">
                    <div className="ht-empty">
                      <div className="ht-empty-icon">
                        <History size={32} />
                      </div>

                      <h3>No hay turnos registrados</h3>

                      <p>
                        Cuando se asignen turnos desde recepción o coincidan con
                        los filtros seleccionados, aparecerán aquí para su
                        control en sala.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* INFORMACIÓN */}
      <div className="ht-footer-info">
        <div className="ht-footer-icon">
          <UserRound size={21} />
        </div>

        <div>
          <h3>Trazabilidad en sala</h3>
          <p>
            Cada cambio de estado registra automáticamente el responsable que
            gestionó el turno y las marcas de tiempo exactas para el cálculo del
            tiempo promedio de atención.
          </p>
        </div>
      </div>
    </div>
  );
};

export default HistorialTurnos;
