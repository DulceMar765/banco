import { useState, useEffect } from "react";
import {
  Ticket,
  Users,
  UserPlus,
  UserRound,
  ClipboardList,
  CheckCircle2,
  Info,
  Wallet,
  BriefcaseBusiness,
  ChevronDown,
  MapPin,
} from "lucide-react";

import { getApiUrl } from "../../services/auth";
import "./TurnosRecepcion.css";

type TipoPersona = "cliente" | "nuevo";
type AreaAtencion = "caja" | "escritorio" | "";

type TramiteCatalogo = {
  id: number;
  codigo: string;
  nombre: string;
  area: string;
  prioridad?: number;
};

type SocioRegistrado = {
  id: string;
  codigo: string;
  nombre: string;
  cuenta: string;
  estado: string;
  etiqueta: string;
};

export default function TurnosRecepcion() {
  const [tipoPersona, setTipoPersona] = useState<TipoPersona>("cliente");
  const [customerId, setCustomerId] = useState("");
  const [nombrePersona, setNombrePersona] = useState("");
  const [tramite, setTramite] = useState("");
  const [areaAtencion, setAreaAtencion] = useState<AreaAtencion>("");

  const [tramitesCatalogo, setTramitesCatalogo] = useState<TramiteCatalogo[]>([]);
  const [sociosRegistrados, setSociosRegistrados] = useState<SocioRegistrado[]>([]);
  const [turnoGenerado, setTurnoGenerado] = useState<string | null>(null);
  const [mensajeExito, setMensajeExito] = useState<string | null>(null);
  const [mensajeError, setMensajeError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    let cancelado = false;

    Promise.all([
      fetch(getApiUrl("/api/turnos/catalogo-tramites")).then((res) => res.json()),
      fetch(getApiUrl("/api/turnos/socios")).then((res) =>
        res.ok ? res.json() : []
      ),
    ])
      .then(([dataTramites, dataSocios]) => {
        if (cancelado) return;

        if (Array.isArray(dataTramites)) {
          setTramitesCatalogo(dataTramites);
          setMensajeError(
            dataTramites.length === 0
              ? "No hay trámites activos configurados o el catálogo de Recepción está pausado temporalmente."
              : null
          );
        } else {
          setMensajeError(
            dataTramites?.error || "No fue posible cargar el catálogo de trámites."
          );
        }

        if (Array.isArray(dataSocios)) {
          setSociosRegistrados(dataSocios);
        }
      })
      .catch((err) => {
        if (cancelado) return;
        console.warn("Error al cargar datos de turnos:", err);
        setMensajeError("No fue posible conectar con el catálogo de turnos.");
      });

    return () => {
      cancelado = true;
    };
  }, []);

  const seleccionarTipo = (tipo: TipoPersona) => {
    setTipoPersona(tipo);
    setCustomerId("");
    setNombrePersona("");
    setTramite("");
    setAreaAtencion("");
    setMensajeError(null);
  };

  const socioSeleccionado = sociosRegistrados.find((s) => s.id === customerId);

  const formularioCompleto =
    (tipoPersona === "cliente"
      ? Boolean(customerId)
      : Boolean(nombrePersona.trim())) &&
    Boolean(tramite) &&
    Boolean(areaAtencion);

  const generarTurno = async () => {
    if (!formularioCompleto) {
      setMensajeError(
        tipoPersona === "cliente"
          ? "Selecciona un socio registrado, el trámite y el área de atención."
          : "Completa el nombre del visitante, el trámite y el área de atención."
      );
      return;
    }

    try {
      setCargando(true);
      setMensajeError(null);
      setMensajeExito(null);

      const payload =
        tipoPersona === "cliente"
          ? {
              customerId,
              nombrePersona: socioSeleccionado?.nombre || "",
              tipoPersona: "cliente",
              tramiteId: Number(tramite),
              areaAtencion,
            }
          : {
              nombrePersona: nombrePersona.trim(),
              tipoPersona: "nuevo",
              tramiteId: Number(tramite),
              areaAtencion,
            };

      const res = await fetch(getApiUrl("/api/turnos"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok && data.turno) {
        setTurnoGenerado(data.turno);
        setMensajeExito(
          data.mensaje || `Turno ${data.turno} asignado correctamente.`
        );
        setCustomerId("");
        setNombrePersona("");
        setTramite("");
        setAreaAtencion("");
      } else {
        setMensajeError(data.error || "No fue posible generar el turno.");
      }
    } catch (error) {
      console.error("Error al generar turno:", error);
      setMensajeError("No fue posible conectar con el servidor de turnos.");
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="tr-container">
      {/* ENCABEZADO */}
      <div className="tr-heading">
        <div>
          <span className="tr-eyebrow">CONTROL DE ATENCIÓN</span>
          <h1>Asignación de turnos</h1>
          <p>
            Identifica a la persona, selecciona el trámite y determina el área
            donde recibirá atención.
          </p>
        </div>
      </div>

      {/* CONTENIDO */}
      <div className="tr-content-grid">
        {/* FORMULARIO */}
        <section className="tr-card tr-form-card">
          <div className="tr-card-heading">
            <div>
              <span className="tr-section-tag">NUEVA ASIGNACIÓN</span>
              <h3>Generar turno</h3>
              <p>
                Registra la información necesaria para orientar a la persona.
              </p>
            </div>

            <div className="tr-heading-icon">
              <Ticket size={23} />
            </div>
          </div>

          {/* TIPO DE PERSONA */}
          <label className="tr-label">Tipo de persona</label>

          <div className="tr-type-options">
            <button
              type="button"
              className={`tr-type-option ${
                tipoPersona === "cliente" ? "selected" : ""
              }`}
              onClick={() => seleccionarTipo("cliente")}
            >
              <div className="tr-type-icon orange">
                <Users size={24} />
              </div>

              <strong>Cliente</strong>
              <span>Ya pertenece a BANUAT.</span>

              {tipoPersona === "cliente" && (
                <div className="tr-selected-check">
                  <CheckCircle2 size={18} />
                </div>
              )}
            </button>

            <button
              type="button"
              className={`tr-type-option ${
                tipoPersona === "nuevo" ? "selected" : ""
              }`}
              onClick={() => seleccionarTipo("nuevo")}
            >
              <div className="tr-type-icon green">
                <UserPlus size={24} />
              </div>

              <strong>Nuevo cliente</strong>
              <span>Desea registrarse en BANUAT.</span>

              {tipoPersona === "nuevo" && (
                <div className="tr-selected-check">
                  <CheckCircle2 size={18} />
                </div>
              )}
            </button>
          </div>

          {/* SELECCIÓN DE SOCIO O VISITANTE EXTERNO */}
          {tipoPersona === "cliente" ? (
            <div className="tr-field">
              <label className="tr-label" htmlFor="tr-socio">
                Socio registrado
              </label>

              <div
                className="tr-input-wrapper"
                style={{ backgroundColor: "#ffffff" }}
              >
                <UserRound size={18} />

                <select
                  id="tr-socio"
                  value={customerId}
                  style={{
                    backgroundColor: "#ffffff",
                    color: customerId ? "#1f2937" : "#6b7280",
                  }}
                  onChange={(e) => {
                    const idElegido = e.target.value;
                    setCustomerId(idElegido);
                    const encontrado = sociosRegistrados.find(
                      (s) => s.id === idElegido
                    );
                    setNombrePersona(encontrado ? encontrado.nombre : "");
                  }}
                >
                  <option
                    value=""
                    style={{ backgroundColor: "#ffffff", color: "#6b7280" }}
                  >
                    Selecciona un socio (Nombre · CTE-... · Cuenta)
                  </option>
                  {sociosRegistrados.map((s) => (
                    <option
                      key={s.id}
                      value={s.id}
                      style={{ backgroundColor: "#ffffff", color: "#1f2937" }}
                    >
                      {s.nombre} · {s.codigo} · {s.cuenta}
                    </option>
                  ))}
                </select>

                <ChevronDown size={17} className="tr-select-arrow" />
              </div>

              <small className="tr-field-help">
                Padrón oficial de socios sincronizado en tiempo real con MySQL.
              </small>
            </div>
          ) : (
            <div className="tr-field">
              <label className="tr-label" htmlFor="tr-nombre">
                Nombre del visitante externo
              </label>

              <div className="tr-input-wrapper">
                <UserRound size={18} />

                <input
                  id="tr-nombre"
                  type="text"
                  placeholder="Escribe el nombre completo del visitante..."
                  value={nombrePersona}
                  onChange={(e) => setNombrePersona(e.target.value)}
                />
              </div>

              <small className="tr-field-help">
                Visitante sin cuenta previa que acude a orientación o alta de socio.
              </small>
            </div>
          )}

          {/* TRÁMITE */}
          <div className="tr-field">
            <label className="tr-label" htmlFor="tr-tramite">
              Trámite solicitado
            </label>

            <div
              className="tr-input-wrapper"
              style={{ backgroundColor: "#ffffff" }}
            >
              <ClipboardList size={18} />

              <select
                id="tr-tramite"
                value={tramite}
                style={{
                  backgroundColor: "#ffffff",
                  color: tramite ? "#1f2937" : "#6b7280",
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setTramite(val);
                  const sel = tramitesCatalogo.find(
                    (t) => String(t.id) === val
                  );
                  if (sel?.area) {
                    setAreaAtencion(sel.area as AreaAtencion);
                  }
                }}
              >
                <option
                  value=""
                  style={{ backgroundColor: "#ffffff", color: "#6b7280" }}
                >
                  Selecciona un trámite
                </option>
                {tramitesCatalogo.map((t) => (
                  <option
                    key={t.id}
                    value={t.id}
                    style={{ backgroundColor: "#ffffff", color: "#1f2937" }}
                  >
                    {t.nombre}
                  </option>
                ))}
              </select>

              <ChevronDown size={17} className="tr-select-arrow" />
            </div>

            <small className="tr-field-help">
              Catálogo oficial de trámites sincronizado con base de datos.
            </small>
          </div>

          {/* ÁREA DE ATENCIÓN */}
          <div className="tr-field">
            <label className="tr-label">Área de atención</label>

            <p className="tr-field-description">
              Selecciona el destino al que debe dirigirse la persona.
            </p>

            <div className="tr-area-options">
              <button
                type="button"
                className={`tr-area-option ${
                  areaAtencion === "caja" ? "selected" : ""
                }`}
                onClick={() => setAreaAtencion("caja")}
              >
                <div className="tr-area-icon orange">
                  <Wallet size={23} />
                </div>

                <div>
                  <strong>Caja</strong>
                  <span>Operaciones de caja</span>
                </div>

                {areaAtencion === "caja" && (
                  <CheckCircle2 size={19} className="tr-area-check" />
                )}
              </button>

              <button
                type="button"
                className={`tr-area-option ${
                  areaAtencion === "escritorio" ? "selected" : ""
                }`}
                onClick={() => setAreaAtencion("escritorio")}
              >
                <div className="tr-area-icon green">
                  <BriefcaseBusiness size={23} />
                </div>

                <div>
                  <strong>Escritorio</strong>
                  <span>Atención y trámites</span>
                </div>

                {areaAtencion === "escritorio" && (
                  <CheckCircle2 size={19} className="tr-area-check" />
                )}
              </button>
            </div>
          </div>

          {/* VISTA PREVIA */}
          <div className="tr-preview">
            <div className="tr-preview-info">
              <span>Vista previa de asignación</span>

              <strong>{turnoGenerado || "—"}</strong>

              <small>
                {turnoGenerado
                  ? "Turno activo asignado en el sistema."
                  : "El número se asignará al generar el turno."}
              </small>

              <div className="tr-preview-destination">
                <MapPin size={15} />

                <span>
                  {areaAtencion
                    ? `Destino: ${
                        areaAtencion === "caja" ? "Caja" : "Escritorio"
                      }`
                    : "Sin área seleccionada"}
                </span>
              </div>
            </div>

            <div className="tr-preview-icon">
              <Ticket size={27} />
            </div>
          </div>

          {mensajeExito && (
            <div
              style={{
                padding: "10px 14px",
                backgroundColor: "#ecfdf5",
                color: "#065f46",
                borderRadius: "8px",
                fontSize: "14px",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <CheckCircle2 size={18} />
              <span>{mensajeExito}</span>
            </div>
          )}

          {mensajeError && (
            <div
              style={{
                padding: "10px 14px",
                backgroundColor: "#fef2f2",
                color: "#991b1b",
                borderRadius: "8px",
                fontSize: "14px",
              }}
            >
              {mensajeError}
            </div>
          )}

          {/* BOTÓN */}
          <button
            type="button"
            className="tr-primary-button"
            onClick={generarTurno}
            disabled={!formularioCompleto || cargando}
          >
            <Ticket size={18} />
            {cargando ? "Generando turno..." : "Generar turno"}
          </button>

          {/* AVISO */}
          <div className="tr-form-notice">
            <Info size={17} />

            <span>
              El turno enlaza al socio seleccionado con trazabilidad completa en
              la cola de atención de sucursal.
            </span>
          </div>
        </section>

        {/* INFORMACIÓN LATERAL */}
        <section className="tr-card tr-information-card">
          <div className="tr-card-heading">
            <div>
              <span className="tr-section-tag">PROCEDIMIENTO</span>
              <h3>Proceso de recepción</h3>
              <p>Pasos para orientar a las personas.</p>
            </div>
          </div>

          <div className="tr-process-list">
            <div className="tr-process-item">
              <div className="tr-process-number">01</div>

              <div>
                <strong>Identificar a la persona</strong>
                <span>
                  Localizar al socio en el padrón oficial o registrar el nombre
                  del visitante externo.
                </span>
              </div>
            </div>

            <div className="tr-process-item">
              <div className="tr-process-number">02</div>

              <div>
                <strong>Identificar el trámite</strong>
                <span>
                  Seleccionar el servicio que necesita realizar la persona.
                </span>
              </div>
            </div>

            <div className="tr-process-item">
              <div className="tr-process-number">03</div>

              <div>
                <strong>Asignar el área</strong>
                <span>
                  Determinar si corresponde atención en Caja o Escritorio.
                </span>
              </div>
            </div>

            <div className="tr-process-item">
              <div className="tr-process-number">04</div>

              <div>
                <strong>Entregar el turno</strong>
                <span>
                  Indicar el número de turno y dar seguimiento a su llamado en
                  sala.
                </span>
              </div>
            </div>
          </div>

          {/* RECORDATORIO */}
          <div className="tr-information-notice">
            <div className="tr-information-notice-icon">
              <ClipboardList size={20} />
            </div>

            <div>
              <strong>Revisión de documentos</strong>

              <p>
                Consulta los requisitos del trámite y verifica físicamente que
                la persona lleve los documentos. No necesitas acceder a sus
                archivos digitales.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
