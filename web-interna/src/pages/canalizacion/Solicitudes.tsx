import { useMemo, useState, useEffect } from "react";
import type { FormEvent } from "react";
import {
  FileText,
  Clock3,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Users,
  Eye,
  X,
  PlusCircle,
  HandCoins,
  Calculator,
  ShieldAlert,
} from "lucide-react";

import type {
  Cliente,
  Solicitud,
  DatosSolicitud,
} from "./Escritorio";

import type { ProductoFinanciero } from "./Productos";

import "./Solicitudes.css";

type SolicitudesProps = {
  clientes: Cliente[];
  solicitudes: Solicitud[];
  busqueda: string;
  productoInicial?: string;
  productoInicialId?: number | null;
  clienteInicial?: Cliente | null;
  abrirModalDirecto?: boolean;
  onRegistrar: (datos: DatosSolicitud) => Promise<void>;
};

type FiltroEstado =
  | "Todas"
  | "Pendientes"
  | "En revisión"
  | "Aprobadas"
  | "Rechazadas"
  | "Con correcciones";

function normalizarEstado(
  estadoRaw: string
): Exclude<FiltroEstado, "Todas"> {
  const estado = String(estadoRaw || "").toLowerCase().trim();

  if (
    estado.includes("aprob") ||
    estado === "activo" ||
    estado === "active"
  ) {
    return "Aprobadas";
  }

  if (estado.includes("rechaz")) return "Rechazadas";

  if (
    estado.includes("correcc") ||
    estado.includes("devuelt")
  ) {
    return "Con correcciones";
  }

  if (
    estado.includes("revis") ||
    estado.includes("under_review") ||
    estado.includes("submitted")
  ) {
    return "En revisión";
  }

  return "Pendientes";
}

function esClienteActivo(cliente: Cliente): boolean {
  const estado = String(cliente.estado || "").toLowerCase().trim();

  return estado === "activo" || estado === "active";
}

/**
 * Convierte tasas como "15%", "0.15" o 15
 * a un valor decimal para los cálculos.
 */
function convertirTasa(tasa: string | number | undefined): number {
  if (tasa === undefined || tasa === null) return 0;

  const valorTexto = String(tasa).replace("%", "").trim();
  const valor = Number(valorTexto);

  if (!Number.isFinite(valor)) return 0;

  return valor > 1 ? valor / 100 : valor;
}

/**
 * Obtiene la lista de productos que devuelve el endpoint.
 * Admite respuestas en arreglo directo o dentro de data/productos.
 */
function extraerProductos(respuesta: unknown): ProductoFinanciero[] {
  if (Array.isArray(respuesta)) {
    return respuesta as ProductoFinanciero[];
  }

  if (
    respuesta &&
    typeof respuesta === "object"
  ) {
    const objeto = respuesta as {
      data?: unknown;
      productos?: unknown;
    };

    if (Array.isArray(objeto.data)) {
      return objeto.data as ProductoFinanciero[];
    }

    if (Array.isArray(objeto.productos)) {
      return objeto.productos as ProductoFinanciero[];
    }
  }

  return [];
}

const filtros: {
  nombre: FiltroEstado;
  icono: typeof FileText;
}[] = [
  { nombre: "Todas", icono: FileText },
  { nombre: "Pendientes", icono: Clock3 },
  { nombre: "En revisión", icono: AlertCircle },
  { nombre: "Aprobadas", icono: CheckCircle2 },
  { nombre: "Rechazadas", icono: XCircle },
  { nombre: "Con correcciones", icono: AlertCircle },
];

function Solicitudes({
  clientes,
  solicitudes,
  busqueda,
  productoInicial,
  productoInicialId,
  clienteInicial,
  abrirModalDirecto = false,
  onRegistrar,
}: SolicitudesProps) {
  const [tipoVista, setTipoVista] = useState<"credito" | "expedientes">(
    "credito"
  );

  const [filtroActivo, setFiltroActivo] = useState<FiltroEstado>("Todas");

  const [clienteSeleccionado, setClienteSeleccionado] =
    useState<Cliente | null>(null);

  const [solicitudSeleccionada, setSolicitudSeleccionada] =
    useState<Solicitud | null>(null);

  const [modalAbierto, setModalAbierto] = useState(
    Boolean(abrirModalDirecto)
  );

  const [productos, setProductos] = useState<ProductoFinanciero[]>([]);
  const [cargandoProductos, setCargandoProductos] = useState(false);
  const [errorProductos, setErrorProductos] = useState<string | null>(null);

  const [socioSeleccionadoId, setSocioSeleccionadoId] = useState(
    clienteInicial && esClienteActivo(clienteInicial)
      ? String(clienteInicial.id)
      : ""
  );

  const [productoSeleccionadoId, setProductoSeleccionadoId] =
    useState<string>(
      productoInicialId ? String(productoInicialId) : ""
    );

  const [montoSolicitado, setMontoSolicitado] = useState(25000);
  const [plazoMeses, setPlazoMeses] = useState(12);

  const [motivoSolicitud, setMotivoSolicitud] = useState(
    "Financiamiento para proyectos personales."
  );

  const [mensajeExito, setMensajeExito] = useState<string | null>(null);
  const [errorValidacion, setErrorValidacion] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Cargar productos reales desde el backend.
  useEffect(() => {
    let montado = true;

    async function cargarProductos() {
      setCargandoProductos(true);
      setErrorProductos(null);

      try {
        const respuesta = await fetch(
          "http://localhost:3001/api/escritorio/productos"
        );

        if (!respuesta.ok) {
          throw new Error("No fue posible consultar el catálogo de productos.");
        }

        const json: unknown = await respuesta.json();
        const productosRecibidos = extraerProductos(json);

        const productosPrestamo = productosRecibidos.filter(
          (producto) =>
            String(producto.categoria || "").toLowerCase().includes("préstamo") ||
            String(producto.categoria || "").toLowerCase().includes("prestamo")
        );

        if (montado) {
          setProductos(productosPrestamo);
        }
      } catch (error) {
        console.error("Error al cargar productos:", error);

        if (montado) {
          setProductos([]);
          setErrorProductos(
            error instanceof Error
              ? error.message
              : "No se pudo cargar el catálogo de productos."
          );
        }
      } finally {
        if (montado) setCargandoProductos(false);
      }
    }

    void cargarProductos();

    return () => {
      montado = false;
    };
  }, [modalAbierto]);

  const clientesActivos = useMemo(
    () => clientes.filter(esClienteActivo),
    [clientes]
  );

  const socioParaSolicitud = useMemo(() => {
    return (
      clientesActivos.find(
        (cliente) => String(cliente.id) === socioSeleccionadoId
      ) || undefined
    );
  }, [clientesActivos, socioSeleccionadoId]);

  const productoParaSolicitud = useMemo(() => {
    return (
      productos.find(
        (producto) => String(producto.id) === productoSeleccionadoId
      ) || undefined
    );
  }, [productos, productoSeleccionadoId]);

  // Sincronizar la apertura del modal y los valores recibidos desde Escritorio.
  useEffect(() => {
    setModalAbierto(Boolean(abrirModalDirecto));

    if (clienteInicial && esClienteActivo(clienteInicial)) {
      setSocioSeleccionadoId(String(clienteInicial.id));
    }
  }, [abrirModalDirecto, clienteInicial]);

  // Seleccionar el producto recibido desde Productos.
  useEffect(() => {
    if (productoInicialId) {
      const existe = productos.some(
        (producto) => producto.id === productoInicialId
      );

      if (existe) {
        setProductoSeleccionadoId(String(productoInicialId));
        return;
      }
    }

    if (productoInicial) {
      const productoPorNombre = productos.find(
        (producto) =>
          producto.nombre.toLowerCase() === productoInicial.toLowerCase()
      );

      if (productoPorNombre) {
        setProductoSeleccionadoId(String(productoPorNombre.id));
        return;
      }
    }

    if (!productoSeleccionadoId && productos.length > 0) {
      setProductoSeleccionadoId(String(productos[0].id));
    }
  }, [
    productos,
    productoInicial,
    productoInicialId,
    productoSeleccionadoId,
  ]);

  // Seleccionar automáticamente el primer cliente activo si no hay uno elegido.
  useEffect(() => {
    const seleccionadoSigueActivo = clientesActivos.some(
      (cliente) => String(cliente.id) === socioSeleccionadoId
    );

    if (!seleccionadoSigueActivo) {
      setSocioSeleccionadoId(
        clientesActivos[0] ? String(clientesActivos[0].id) : ""
      );
    }
  }, [clientesActivos, socioSeleccionadoId]);

  // Evaluación financiera basada en el producto real.
  const evaluacionFinanciera = useMemo(() => {
    const tasaAnual = convertirTasa(productoParaSolicitud?.tasa);

    const ingresoMensual =
      Number(socioParaSolicitud?.ingreso) > 0
        ? Number(socioParaSolicitud?.ingreso)
        : 0;

    const interesTotal =
      montoSolicitado * tasaAnual * (plazoMeses / 12);

    const cuotaMensual =
      plazoMeses > 0
        ? (montoSolicitado + interesTotal) / plazoMeses
        : 0;

    const ratioEndeudamiento =
      ingresoMensual > 0
        ? (cuotaMensual / ingresoMensual) * 100
        : 0;

    const requiereSupervision =
      ratioEndeudamiento > 40 || montoSolicitado > 50000;

    return {
      tasaAnual,
      ingresoMensual,
      cuotaMensual: Number(cuotaMensual.toFixed(2)),
      interesTotal: Number(interesTotal.toFixed(2)),
      ratioEndeudamiento: Number(ratioEndeudamiento.toFixed(1)),
      requiereSupervision,
    };
  }, [
    productoParaSolicitud,
    socioParaSolicitud,
    montoSolicitado,
    plazoMeses,
  ]);

  // Contadores de expedientes.
  const contadoresExpedientes = useMemo(() => {
    const conteo = {
      total: clientes.length,
      pendientes: 0,
      enRevision: 0,
      aprobadas: 0,
      rechazadas: 0,
      conCorrecciones: 0,
    };

    clientes.forEach((cliente) => {
      const estado = normalizarEstado(cliente.estado);

      if (estado === "Pendientes") conteo.pendientes++;
      else if (estado === "En revisión") conteo.enRevision++;
      else if (estado === "Aprobadas") conteo.aprobadas++;
      else if (estado === "Rechazadas") conteo.rechazadas++;
      else if (estado === "Con correcciones") conteo.conCorrecciones++;
    });

    return conteo;
  }, [clientes]);

  // Filtrar expedientes.
  const clientesFiltrados = useMemo(() => {
    const consulta = busqueda.toLowerCase().trim();

    return clientes.filter((cliente) => {
      const estado = normalizarEstado(cliente.estado);

      const coincideFiltro =
        filtroActivo === "Todas" || estado === filtroActivo;

      const coincideBusqueda =
        !consulta ||
        (cliente.nombre || "").toLowerCase().includes(consulta) ||
        (cliente.cuenta || "").toLowerCase().includes(consulta) ||
        (cliente.rfc || "").toLowerCase().includes(consulta) ||
        (cliente.curp || "").toLowerCase().includes(consulta) ||
        (cliente.correo || "").toLowerCase().includes(consulta);

      return coincideFiltro && coincideBusqueda;
    });
  }, [clientes, filtroActivo, busqueda]);

  // Filtrar solicitudes.
  const solicitudesFiltradas = useMemo(() => {
    const consulta = busqueda.toLowerCase().trim();

    return solicitudes.filter((solicitud) => {
      const estado = normalizarEstado(solicitud.estado);

      const coincideFiltro =
        filtroActivo === "Todas" || estado === filtroActivo;

      const coincideBusqueda =
        !consulta ||
        (solicitud.cliente || "").toLowerCase().includes(consulta) ||
        (solicitud.producto || "").toLowerCase().includes(consulta) ||
        String(solicitud.monto).includes(consulta) ||
        (solicitud.motivo || "").toLowerCase().includes(consulta);

      return coincideFiltro && coincideBusqueda;
    });
  }, [solicitudes, filtroActivo, busqueda]);

  // Enviar solicitud al backend.
  const manejarEnvioSolicitud = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    setErrorValidacion(null);
    setMensajeExito(null);

    if (enviando) return;

    if (!socioParaSolicitud) {
      setErrorValidacion(
        "Debes seleccionar un cliente aprobado y activo."
      );
      return;
    }

    if (!esClienteActivo(socioParaSolicitud)) {
      setErrorValidacion(
        "No se pueden generar solicitudes para clientes que no estén activos."
      );
      return;
    }

    if (!productoParaSolicitud) {
      setErrorValidacion(
        "Debes seleccionar un producto de préstamo válido."
      );
      return;
    }

    if (montoSolicitado <= 0 || !Number.isFinite(montoSolicitado)) {
      setErrorValidacion("El monto solicitado debe ser mayor a cero.");
      return;
    }

    const minimo = Number(productoParaSolicitud.montoMinimo);
    const maximo = Number(productoParaSolicitud.montoMaximo);

    if (
      Number.isFinite(minimo) &&
      Number.isFinite(maximo) &&
      (montoSolicitado < minimo || montoSolicitado > maximo)
    ) {
      setErrorValidacion(
        `El monto debe estar entre ${minimo.toLocaleString("es-MX", {
          style: "currency",
          currency: "MXN",
          maximumFractionDigits: 0,
        })} y ${maximo.toLocaleString("es-MX", {
          style: "currency",
          currency: "MXN",
          maximumFractionDigits: 0,
        })} para este producto.`
      );
      return;
    }

    if (plazoMeses <= 0) {
      setErrorValidacion("Selecciona un plazo válido.");
      return;
    }

    if (!motivoSolicitud.trim()) {
      setErrorValidacion("Escribe el destino o justificación del crédito.");
      return;
    }

    const datos: DatosSolicitud = {
      clienteId: socioParaSolicitud.id,
      productoId: productoParaSolicitud.id,
      cliente: socioParaSolicitud.nombre,
      producto: productoParaSolicitud.nombre,
      monto: montoSolicitado,
      plazo: `${plazoMeses} meses`,
      motivo: motivoSolicitud.trim(),
      ingresos: evaluacionFinanciera.ingresoMensual,
    };

    try {
      setEnviando(true);

      await onRegistrar(datos);

      setMensajeExito(
        `La solicitud de ${socioParaSolicitud.nombre} fue enviada correctamente a supervisión.`
      );

      setModalAbierto(false);
      setTipoVista("credito");

      setMontoSolicitado(25000);
      setPlazoMeses(12);
      setMotivoSolicitud("Financiamiento para proyectos personales.");
    } catch (error) {
      console.error("No se pudo registrar la solicitud:", error);

      setErrorValidacion(
        error instanceof Error
          ? error.message
          : "Ocurrió un error al registrar la solicitud. Inténtalo nuevamente."
      );
    } finally {
      setEnviando(false);
    }
  };

  const formatoMoneda = (cantidad: number) =>
    Number(cantidad || 0).toLocaleString("es-MX", {
      style: "currency",
      currency: "MXN",
      maximumFractionDigits: 0,
    });

  return (
    <section className="es-section solicitudes-clientes">
      {/* Encabezado */}
      <div
        className="es-page-heading solicitudes-heading"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "14px",
        }}
      >
        <div>
          <span className="es-eyebrow">
            CONTROL DE TRÁMITES Y PRODUCTOS
          </span>

          <h1>Solicitudes de Escritorio</h1>

          <p>
            Genera solicitudes de financiamiento con validación de capacidad
            de pago y consulta el estado de los expedientes enviados a
            supervisión.
          </p>
        </div>

        <button
          type="button"
          className="es-btn es-btn-primary"
          onClick={() => {
            setErrorValidacion(null);
            setModalAbierto(true);
          }}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "10px 18px",
            fontSize: "14px",
          }}
        >
          <PlusCircle size={18} />
          Nueva Solicitud Financiera
        </button>
      </div>

      {mensajeExito && (
        <div
          role="status"
          style={{
            background: "#dcfce7",
            border: "1px solid #22c55e",
            color: "#15803d",
            padding: "12px 18px",
            borderRadius: "10px",
            fontWeight: 600,
            display: "flex",
            alignItems: "center",
            gap: "10px",
          }}
        >
          <CheckCircle2 size={18} />
          <span>{mensajeExito}</span>
        </div>
      )}

      {/* Selector de vista */}
      <div
        style={{
          display: "flex",
          gap: "10px",
          borderBottom: "2px solid #e5e7eb",
          paddingBottom: "10px",
          flexWrap: "wrap",
        }}
      >
        <button
          type="button"
          onClick={() => setTipoVista("credito")}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 18px",
            borderRadius: "8px",
            border: "none",
            cursor: "pointer",
            fontWeight: 700,
            fontSize: "13.5px",
            background: tipoVista === "credito" ? "#d66b20" : "#f3f4f6",
            color: tipoVista === "credito" ? "#fff" : "#4b5563",
          }}
        >
          <HandCoins size={16} />
          Solicitudes de Crédito y Financiamiento ({solicitudes.length})
        </button>

        <button
          type="button"
          onClick={() => setTipoVista("expedientes")}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 18px",
            borderRadius: "8px",
            border: "none",
            cursor: "pointer",
            fontWeight: 700,
            fontSize: "13.5px",
            background: tipoVista === "expedientes" ? "#d66b20" : "#f3f4f6",
            color: tipoVista === "expedientes" ? "#fff" : "#4b5563",
          }}
        >
          <Users size={16} />
          Expedientes de Nuevos Socios ({clientes.length})
        </button>
      </div>

      {/* Resumen */}
      <div className="solicitudes-resumen">
        <div className="solicitud-resumen-card">
          <div className="solicitud-resumen-icon orange">
            <FileText size={19} />
          </div>
          <div>
            <span>
              {tipoVista === "credito"
                ? "Solicitudes de crédito"
                : "Total expedientes"}
            </span>
            <strong>
              {tipoVista === "credito"
                ? solicitudes.length
                : contadoresExpedientes.total}
            </strong>
          </div>
        </div>

        <div className="solicitud-resumen-card">
          <div className="solicitud-resumen-icon yellow">
            <Clock3 size={19} />
          </div>
          <div>
            <span>Pendientes</span>
            <strong>
              {tipoVista === "credito"
                ? solicitudes.filter(
                    (s) => normalizarEstado(s.estado) === "Pendientes"
                  ).length
                : contadoresExpedientes.pendientes}
            </strong>
          </div>
        </div>

        <div className="solicitud-resumen-card">
          <div className="solicitud-resumen-icon blue">
            <AlertCircle size={19} />
          </div>
          <div>
            <span>En revisión (Supervisión)</span>
            <strong>
              {tipoVista === "credito"
                ? solicitudes.filter(
                    (s) => normalizarEstado(s.estado) === "En revisión"
                  ).length
                : contadoresExpedientes.enRevision}
            </strong>
          </div>
        </div>

        <div className="solicitud-resumen-card">
          <div className="solicitud-resumen-icon green">
            <CheckCircle2 size={19} />
          </div>
          <div>
            <span>Aprobadas / Activas</span>
            <strong>
              {tipoVista === "credito"
                ? solicitudes.filter(
                    (s) => normalizarEstado(s.estado) === "Aprobadas"
                  ).length
                : contadoresExpedientes.aprobadas}
            </strong>
          </div>
        </div>
      </div>

      {/* Vista de solicitudes */}
      {tipoVista === "credito" ? (
        <div className="es-table-card solicitudes-table-card">
          <div className="solicitudes-table-header">
            <div>
              <h2>Solicitudes de Crédito Generadas</h2>
              <p>
                Trámites de financiamiento originados y canalizados al
                supervisor.
              </p>
            </div>

            <span className="solicitudes-total">
              <HandCoins size={15} />
              {solicitudesFiltradas.length} Solicitudes
            </span>
          </div>

          <div className="solicitudes-filtros">
            {filtros.map((filtro) => {
              const Icono = filtro.icono;

              return (
                <button
                  type="button"
                  key={filtro.nombre}
                  className={`solicitudes-filtro ${
                    filtroActivo === filtro.nombre ? "activo" : ""
                  }`}
                  onClick={() => setFiltroActivo(filtro.nombre)}
                >
                  <Icono size={14} />
                  {filtro.nombre}
                </button>
              );
            })}
          </div>

          <div className="es-table-wrap">
            <table className="es-table solicitudes-table">
              <thead>
                <tr>
                  <th>Folio</th>
                  <th>Cliente</th>
                  <th>Producto</th>
                  <th>Monto Solicitado</th>
                  <th>Plazo</th>
                  <th>Fecha</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>

              <tbody>
                {solicitudesFiltradas.length === 0 ? (
                  <tr>
                    <td colSpan={8}>
                      <div className="es-empty-state solicitudes-empty">
                        <div className="es-empty-icon">
                          <HandCoins size={25} />
                        </div>
                        <h3>No hay solicitudes de crédito registradas</h3>
                        <p>
                          {busqueda
                            ? `No se encontraron coincidencias para "${busqueda}".`
                            : "Usa el botón '+ Nueva Solicitud Financiera' para registrar el primer crédito."}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  solicitudesFiltradas.map((solicitud) => {
                    const estado = String(
                      solicitud.estado || ""
                    ).toLowerCase();

                    const requiereRevision =
                      solicitud.monto > 50000 ||
                      estado.includes("revis");

                    return (
                      <tr key={solicitud.id}>
                        <td>
                          <strong
                            style={{
                              color: "#d66b20",
                              fontSize: "12.5px",
                            }}
                          >
                            SOL-{String(solicitud.id).padStart(4, "0")}
                          </strong>
                        </td>

                        <td>
                          <strong style={{ color: "#222" }}>
                            {solicitud.cliente}
                          </strong>
                        </td>

                        <td>
                          <span style={{ fontSize: "12px", color: "#444" }}>
                            {solicitud.producto}
                          </span>
                        </td>

                        <td>
                          <strong
                            style={{
                              color: "#166534",
                              fontSize: "13px",
                            }}
                          >
                            {formatoMoneda(solicitud.monto)}
                          </strong>
                        </td>

                        <td>
                          <span style={{ fontSize: "12px", color: "#666" }}>
                            {solicitud.plazo}
                          </span>
                        </td>

                        <td>
                          <span style={{ fontSize: "12px", color: "#666" }}>
                            {solicitud.fecha}
                          </span>
                        </td>

                        <td>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              padding: "4px 10px",
                              borderRadius: "6px",
                              fontSize: "11.5px",
                              fontWeight: 600,
                              background: estado.includes("aprob")
                                ? "#e6f4ea"
                                : estado.includes("rechaz")
                                ? "#fce8e6"
                                : requiereRevision
                                ? "#fef3c7"
                                : "#e8f0fe",
                              color: estado.includes("aprob")
                                ? "#137333"
                                : estado.includes("rechaz")
                                ? "#c5221f"
                                : requiereRevision
                                ? "#b45309"
                                : "#1a73e8",
                            }}
                          >
                            {requiereRevision && <ShieldAlert size={12} />}
                            {solicitud.estado}
                          </span>
                        </td>

                        <td>
                          <button
                            type="button"
                            onClick={() =>
                              setSolicitudSeleccionada(solicitud)
                            }
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "5px",
                              padding: "6px 12px",
                              background: "#fff",
                              border: "1px solid #d9d9d9",
                              borderRadius: "6px",
                              fontSize: "12px",
                              fontWeight: 600,
                              color: "#444",
                              cursor: "pointer",
                            }}
                          >
                            <Eye size={14} />
                            Detalle
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Vista de expedientes */
        <div className="es-table-card solicitudes-table-card">
          <div className="solicitudes-table-header">
            <div>
              <h2>Expedientes de Nuevos Socios</h2>
              <p>
                Seguimiento de las solicitudes de registro y cotejo de
                documentos.
              </p>
            </div>

            <span className="solicitudes-total">
              <Users size={15} />
              {clientesFiltrados.length} Registros
            </span>
          </div>

          <div className="solicitudes-filtros">
            {filtros.map((filtro) => {
              const Icono = filtro.icono;

              return (
                <button
                  type="button"
                  key={filtro.nombre}
                  className={`solicitudes-filtro ${
                    filtroActivo === filtro.nombre ? "activo" : ""
                  }`}
                  onClick={() => setFiltroActivo(filtro.nombre)}
                >
                  <Icono size={14} />
                  {filtro.nombre}
                </button>
              );
            })}
          </div>

          <div className="es-table-wrap">
            <table className="es-table solicitudes-table">
              <thead>
                <tr>
                  <th>Folio / Cuenta</th>
                  <th>Nombre del socio</th>
                  <th>RFC / CURP</th>
                  <th>Ingreso reportado</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>

              <tbody>
                {clientesFiltrados.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="es-empty-state solicitudes-empty">
                        <div className="es-empty-icon">
                          <FileText size={25} />
                        </div>
                        <h3>No hay expedientes para mostrar</h3>
                        <p>
                          {busqueda
                            ? `No se encontraron coincidencias para "${busqueda}".`
                            : "No hay solicitudes con el filtro seleccionado."}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  clientesFiltrados.map((cliente) => (
                    <tr key={cliente.id}>
                      <td>
                        <strong
                          style={{
                            color: "#d66b20",
                            fontSize: "12.5px",
                          }}
                        >
                          {cliente.cuenta ||
                            `CTE-${String(cliente.id).padStart(4, "0")}`}
                        </strong>
                      </td>

                      <td>
                        <div>
                          <strong style={{ color: "#222" }}>
                            {cliente.nombre}
                          </strong>

                          {cliente.correo && (
                            <div style={{ fontSize: "11px", color: "#888" }}>
                              {cliente.correo}
                            </div>
                          )}
                        </div>
                      </td>

                      <td>
                        <span style={{ fontSize: "12px", color: "#444" }}>
                          {cliente.rfc || "Sin RFC"}
                        </span>

                        {cliente.curp && (
                          <div style={{ fontSize: "10.5px", color: "#888" }}>
                            {cliente.curp}
                          </div>
                        )}
                      </td>

                      <td>
                        <span style={{ fontWeight: 600, color: "#292929" }}>
                          {cliente.ingreso
                            ? formatoMoneda(cliente.ingreso)
                            : "$0"}
                        </span>
                      </td>

                      <td>
                        <span
                          style={{
                            display: "inline-block",
                            padding: "4px 10px",
                            borderRadius: "6px",
                            fontSize: "11.5px",
                            fontWeight: 600,
                            background: esClienteActivo(cliente)
                              ? "#e6f4ea"
                              : String(cliente.estado)
                                  .toLowerCase()
                                  .includes("rechaz")
                              ? "#fce8e6"
                              : String(cliente.estado)
                                  .toLowerCase()
                                  .includes("revis")
                              ? "#e8f0fe"
                              : "#fef7e0",
                            color: esClienteActivo(cliente)
                              ? "#137333"
                              : String(cliente.estado)
                                  .toLowerCase()
                                  .includes("rechaz")
                              ? "#c5221f"
                              : String(cliente.estado)
                                  .toLowerCase()
                                  .includes("revis")
                              ? "#1a73e8"
                              : "#b06000",
                          }}
                        >
                          {cliente.estado || "Pendiente"}
                        </span>
                      </td>

                      <td>
                        <button
                          type="button"
                          onClick={() => setClienteSeleccionado(cliente)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                            padding: "6px 12px",
                            background: "#fff",
                            border: "1px solid #d9d9d9",
                            borderRadius: "6px",
                            fontSize: "12px",
                            fontWeight: 600,
                            color: "#444",
                            cursor: "pointer",
                          }}
                        >
                          <Eye size={14} />
                          Ficha
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal de nueva solicitud */}
      {modalAbierto && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.55)",
            backdropFilter: "blur(3px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: "14px",
              maxWidth: "600px",
              width: "100%",
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 20px 40px rgba(0,0,0,0.2)",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "20px 24px",
                borderBottom: "1px solid #e5e7eb",
              }}
            >
              <div>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    color: "#d66b20",
                    letterSpacing: "0.5px",
                  }}
                >
                  ORIGINACIÓN DE PRODUCTO
                </span>

                <h2
                  style={{
                    margin: "2px 0 0",
                    fontSize: "18px",
                    color: "#111",
                  }}
                >
                  Nueva Solicitud Financiera
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setModalAbierto(false)}
                disabled={enviando}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "#666",
                }}
              >
                <X size={20} />
              </button>
            </div>

            <form
              onSubmit={manejarEnvioSolicitud}
              style={{
                padding: "24px",
                display: "flex",
                flexDirection: "column",
                gap: "16px",
              }}
            >
              {errorValidacion && (
                <div
                  role="alert"
                  style={{
                    background: "#fee2e2",
                    border: "1px solid #ef4444",
                    color: "#991b1b",
                    padding: "10px 14px",
                    borderRadius: "8px",
                    fontSize: "13px",
                  }}
                >
                  ⚠️ {errorValidacion}
                </div>
              )}

              {/* Cliente */}
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#374151",
                    marginBottom: "6px",
                  }}
                >
                  Socio solicitante *
                </label>

                <select
                  value={socioSeleccionadoId}
                  onChange={(e) => setSocioSeleccionadoId(e.target.value)}
                  required
                  disabled={clientesActivos.length === 0 || enviando}
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    border: "1px solid #d1d5db",
                    fontSize: "13.5px",
                    background:
                      clientesActivos.length === 0 ? "#f3f4f6" : "#fff",
                  }}
                >
                  {clientesActivos.length === 0 ? (
                    <option value="">
                      No hay socios activos disponibles
                    </option>
                  ) : (
                    clientesActivos.map((cliente) => (
                      <option key={cliente.id} value={cliente.id}>
                        {cliente.nombre} ·{" "}
                        {cliente.cuenta || `ID: ${cliente.id}`}
                      </option>
                    ))
                  )}
                </select>

                {clientesActivos.length === 0 && (
                  <p
                    style={{
                      color: "#dc2626",
                      fontSize: "12px",
                      marginTop: "6px",
                    }}
                  >
                    No hay socios aprobados y activos disponibles para
                    solicitar créditos.
                  </p>
                )}
              </div>

              {/* Producto real */}
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#374151",
                    marginBottom: "6px",
                  }}
                >
                  Producto de préstamo *
                </label>

                <select
                  value={productoSeleccionadoId}
                  onChange={(e) =>
                    setProductoSeleccionadoId(e.target.value)
                  }
                  required
                  disabled={
                    cargandoProductos ||
                    productos.length === 0 ||
                    enviando
                  }
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    border: "1px solid #d1d5db",
                    fontSize: "13.5px",
                    background: "#fff",
                  }}
                >
                  {cargandoProductos ? (
                    <option value="">Cargando productos...</option>
                  ) : productos.length === 0 ? (
                    <option value="">No hay productos de préstamo</option>
                  ) : (
                    productos.map((producto) => (
                      <option key={producto.id} value={producto.id}>
                        {producto.nombre} · Tasa: {producto.tasa}
                      </option>
                    ))
                  )}
                </select>

                {errorProductos && (
                  <p
                    style={{
                      color: "#dc2626",
                      fontSize: "12px",
                      marginTop: "6px",
                    }}
                  >
                    {errorProductos}
                  </p>
                )}

                {productoParaSolicitud && (
                  <p
                    style={{
                      color: "#6b7280",
                      fontSize: "12px",
                      marginTop: "6px",
                    }}
                  >
                    Monto permitido:{" "}
                    {formatoMoneda(productoParaSolicitud.montoMinimo)} –{" "}
                    {formatoMoneda(productoParaSolicitud.montoMaximo)}
                  </p>
                )}
              </div>

              {/* Monto y plazo */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "14px",
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#374151",
                      marginBottom: "6px",
                    }}
                  >
                    Monto solicitado (MXN) *
                  </label>

                  <input
                    type="number"
                    min={productoParaSolicitud?.montoMinimo ?? 1}
                    max={productoParaSolicitud?.montoMaximo}
                    step={1000}
                    value={montoSolicitado}
                    onChange={(e) =>
                      setMontoSolicitado(Number(e.target.value))
                    }
                    required
                    disabled={enviando}
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: "1px solid #d1d5db",
                      fontSize: "13.5px",
                      boxSizing: "border-box",
                    }}
                  />
                </div>

                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#374151",
                      marginBottom: "6px",
                    }}
                  >
                    Plazo (meses) *
                  </label>

                  <select
                    value={plazoMeses}
                    onChange={(e) => setPlazoMeses(Number(e.target.value))}
                    required
                    disabled={enviando}
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: "1px solid #d1d5db",
                      fontSize: "13.5px",
                      boxSizing: "border-box",
                    }}
                  >
                    <option value={6}>6 meses</option>
                    <option value={12}>12 meses</option>
                    <option value={18}>18 meses</option>
                    <option value={24}>24 meses</option>
                    <option value={36}>36 meses</option>
                  </select>
                </div>
              </div>

              {/* Motivo */}
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#374151",
                    marginBottom: "6px",
                  }}
                >
                  Destino / Justificación del crédito *
                </label>

                <textarea
                  rows={2}
                  value={motivoSolicitud}
                  onChange={(e) => setMotivoSolicitud(e.target.value)}
                  required
                  disabled={enviando}
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    border: "1px solid #d1d5db",
                    fontSize: "13px",
                    resize: "vertical",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              {/* Simulación */}
              <div
                style={{
                  background: "#f9fafb",
                  border: "1px solid #e5e7eb",
                  borderRadius: "10px",
                  padding: "16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    color: "#1f2937",
                    fontWeight: 700,
                    fontSize: "13px",
                  }}
                >
                  <Calculator size={16} />
                  <span>Simulación y capacidad de pago</span>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "10px",
                    fontSize: "12.5px",
                  }}
                >
                  <div>
                    <span style={{ color: "#6b7280" }}>
                      Ingreso mensual registrado:
                    </span>
                    <strong style={{ display: "block", color: "#111" }}>
                      {formatoMoneda(evaluacionFinanciera.ingresoMensual)}
                    </strong>
                  </div>

                  <div>
                    <span style={{ color: "#6b7280" }}>
                      Cuota mensual estimada:
                    </span>
                    <strong style={{ display: "block", color: "#166534" }}>
                      {formatoMoneda(evaluacionFinanciera.cuotaMensual)}
                    </strong>
                  </div>

                  <div>
                    <span style={{ color: "#6b7280" }}>
                      Tasa anual estimada:
                    </span>
                    <strong style={{ display: "block", color: "#111" }}>
                      {(evaluacionFinanciera.tasaAnual * 100).toFixed(2)}%
                    </strong>
                  </div>

                  <div>
                    <span style={{ color: "#6b7280" }}>
                      Ratio de endeudamiento:
                    </span>
                    <strong
                      style={{
                        display: "block",
                        color:
                          evaluacionFinanciera.ratioEndeudamiento > 40
                            ? "#dc2626"
                            : "#166534",
                      }}
                    >
                      {evaluacionFinanciera.ingresoMensual > 0
                        ? `${evaluacionFinanciera.ratioEndeudamiento}%`
                        : "Sin ingreso registrado"}
                    </strong>
                  </div>
                </div>

                {evaluacionFinanciera.ingresoMensual <= 0 ? (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: "8px",
                      fontSize: "12px",
                      background: "#fef3c7",
                      border: "1px solid #f59e0b",
                      color: "#92400e",
                    }}
                  >
                    <ShieldAlert size={15} />
                    No hay ingreso mensual registrado para este socio. La
                    capacidad de pago no puede estimarse correctamente.
                  </div>
                ) : (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: "8px",
                      fontSize: "12px",
                      fontWeight: 600,
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      background: evaluacionFinanciera.requiereSupervision
                        ? "#fef3c7"
                        : "#dcfce7",
                      border: evaluacionFinanciera.requiereSupervision
                        ? "1px solid #f59e0b"
                        : "1px solid #86efac",
                      color: evaluacionFinanciera.requiereSupervision
                        ? "#92400e"
                        : "#166534",
                    }}
                  >
                    {evaluacionFinanciera.requiereSupervision ? (
                      <>
                        <ShieldAlert size={16} />
                        <span>
                          Requiere especial atención del supervisor por superar
                          el 40% de endeudamiento o los $50,000 solicitados.
                        </span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={16} />
                        <span>
                          El cálculo preliminar está dentro de los umbrales
                          indicados. La autorización corresponde al supervisor.
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Botones */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "10px",
                  marginTop: "10px",
                }}
              >
                <button
                  type="button"
                  onClick={() => setModalAbierto(false)}
                  disabled={enviando}
                  style={{
                    padding: "10px 16px",
                    borderRadius: "8px",
                    background: "#f3f4f6",
                    color: "#374151",
                    border: "1px solid #d1d5db",
                    fontWeight: 600,
                    cursor: enviando ? "not-allowed" : "pointer",
                  }}
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={
                    enviando ||
                    clientesActivos.length === 0 ||
                    productos.length === 0 ||
                    cargandoProductos
                  }
                  style={{
                    padding: "10px 20px",
                    borderRadius: "8px",
                    background:
                      enviando ||
                      clientesActivos.length === 0 ||
                      productos.length === 0
                        ? "#9ca3af"
                        : "#d66b20",
                    color: "#fff",
                    border: "none",
                    fontWeight: 700,
                    cursor:
                      enviando ||
                      clientesActivos.length === 0 ||
                      productos.length === 0
                        ? "not-allowed"
                        : "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <HandCoins size={16} />
                  {enviando
                    ? "Enviando solicitud..."
                    : "Enviar solicitud a supervisión"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de ficha de cliente */}
      {clienteSeleccionado && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: "12px",
              maxWidth: "520px",
              width: "100%",
              padding: "24px",
              display: "flex",
              flexDirection: "column",
              gap: "16px",
              boxShadow: "0 10px 25px rgba(0,0,0,0.2)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <h2 style={{ margin: 0, fontSize: "17px", color: "#222" }}>
                Expediente: {clienteSeleccionado.cuenta || "En registro"}
              </h2>

              <button
                type="button"
                onClick={() => setClienteSeleccionado(null)}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "#666",
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "10px",
                fontSize: "13px",
              }}
            >
              <div>
                <strong>Nombre completo:</strong>{" "}
                {clienteSeleccionado.nombre}
              </div>
              <div>
                <strong>RFC:</strong>{" "}
                {clienteSeleccionado.rfc || "No registrado"}
              </div>
              <div>
                <strong>CURP:</strong>{" "}
                {clienteSeleccionado.curp || "No registrada"}
              </div>
              <div>
                <strong>Correo:</strong>{" "}
                {clienteSeleccionado.correo || "Sin correo"}
              </div>
              <div>
                <strong>Teléfono:</strong>{" "}
                {clienteSeleccionado.telefono || "Sin teléfono"}
              </div>

              {clienteSeleccionado.direccion && (
                <div>
                  <strong>Domicilio:</strong>{" "}
                  {clienteSeleccionado.direccion}
                </div>
              )}

              <div>
                <strong>Ingresos mensuales:</strong>{" "}
                {formatoMoneda(clienteSeleccionado.ingreso || 0)}
                {" "}({clienteSeleccionado.tipoIngreso || "Declarado"})
              </div>

              <div>
                <strong>Estado de autorización:</strong>{" "}
                {clienteSeleccionado.estado || "Pendiente"}
              </div>
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                paddingTop: "10px",
              }}
            >
              <button
                type="button"
                onClick={() => setClienteSeleccionado(null)}
                style={{
                  padding: "8px 18px",
                  background: "#d66b20",
                  color: "#fff",
                  border: "none",
                  borderRadius: "8px",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Cerrar ficha
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de detalle de solicitud */}
      {solicitudSeleccionada && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: "12px",
              maxWidth: "520px",
              width: "100%",
              padding: "24px",
              display: "flex",
              flexDirection: "column",
              gap: "16px",
              boxShadow: "0 10px 25px rgba(0,0,0,0.2)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <h2 style={{ margin: 0, fontSize: "17px", color: "#222" }}>
                Solicitud: SOL-
                {String(solicitudSeleccionada.id).padStart(4, "0")}
              </h2>

              <button
                type="button"
                onClick={() => setSolicitudSeleccionada(null)}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "#666",
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "10px",
                fontSize: "13px",
              }}
            >
              <div>
                <strong>Cliente:</strong> {solicitudSeleccionada.cliente}
              </div>
              <div>
                <strong>Producto:</strong> {solicitudSeleccionada.producto}
              </div>
              <div>
                <strong>Monto solicitado:</strong>{" "}
                {formatoMoneda(solicitudSeleccionada.monto)}
              </div>
              <div>
                <strong>Plazo:</strong> {solicitudSeleccionada.plazo}
              </div>
              <div>
                <strong>Fecha de registro:</strong>{" "}
                {solicitudSeleccionada.fecha}
              </div>
              <div>
                <strong>Estado:</strong> {solicitudSeleccionada.estado}
              </div>

              {solicitudSeleccionada.motivo && (
                <div>
                  <strong>Motivo / Justificación:</strong>{" "}
                  {solicitudSeleccionada.motivo}
                </div>
              )}
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                paddingTop: "10px",
              }}
            >
              <button
                type="button"
                onClick={() => setSolicitudSeleccionada(null)}
                style={{
                  padding: "8px 18px",
                  background: "#d66b20",
                  color: "#fff",
                  border: "none",
                  borderRadius: "8px",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Cerrar detalle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Información del proceso */}
      <div className="solicitudes-nota">
        <div className="solicitudes-nota-icon">
          <AlertCircle size={19} />
        </div>

        <div>
          <strong>Proceso de autorización en sucursal</strong>
          <p>
            Al originar una solicitud financiera o dar de alta a un socio, el
            expediente se remite a la bandeja del Supervisor para su cotejo,
            análisis de riesgo y dictamen. El ejecutivo no puede autorizar
            créditos propios. Solo los socios aprobados y activos pueden
            iniciar solicitudes de financiamiento.
          </p>
        </div>
      </div>
    </section>
  );
}

export default Solicitudes;