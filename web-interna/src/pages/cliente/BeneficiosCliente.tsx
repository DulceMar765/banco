import { useState, useEffect } from "react";
import {
  Gift,
  Star,
  Trophy,
  Sparkles,
  Percent,
  Coins,
  ArrowRight,
  CircleHelp,
  TicketPercent,
  HandCoins,
  ShoppingBag,
  ShieldCheck,
  TrendingUp,
  X,
  LoaderCircle,
  CheckCircle2,
  AlertCircle,
  Send,
} from "lucide-react";

import { fetchSocio, getSesionActual } from "../../services/auth";
import "./BeneficiosCliente.css";

type CategoriaBeneficio =
  | "Todos"
  | "Puntos"
  | "Descuentos"
  | "Promociones";

type ProductoCanje = {
  id: string;
  nombre: string;
  puntosRequeridos: string;
  proveedor: string;
  temporada: string;
  stock: number;
  disponible: boolean;
};

type CuentaSocio = {
  id: string;
  numero: string;
  saldo: number;
  estado: string;
};

type PrestamoSocio = {
  id: string;
  numero: string;
  nombre: string;
  estado: string;
};

type ModalUso = "intereses" | "canje" | null;
type OpcionCanje = "productos" | "saldo";

function puntosEnPesos(puntos: string): string {
  if (!/^\d+$/.test(puntos)) return "0.00";
  const cantidad = BigInt(puntos);
  const pesos = cantidad / BigInt(100);
  const centavos = (cantidad % BigInt(100)).toString().padStart(2, "0");
  return `${pesos.toLocaleString("es-MX")}.${centavos}`;
}

function formatearPuntos(puntos: string): string {
  return /^\d+$/.test(puntos) ? BigInt(puntos).toLocaleString("es-MX") : "0";
}

function formatearMxn(valor: string): string {
  const [pesosRaw, centavosRaw = "00"] = valor.split(".");
  if (!/^\d+$/.test(pesosRaw)) return "0.00";
  return `${BigInt(pesosRaw).toLocaleString("es-MX")}.${centavosRaw.padEnd(2, "0").slice(0, 2)}`;
}

export default function BeneficiosCliente() {
  const [categoriaActiva, setCategoriaActiva] =
    useState<CategoriaBeneficio>("Todos");
  const [modalUso, setModalUso] = useState<ModalUso>(null);
  const [opcionCanje, setOpcionCanje] = useState<OpcionCanje>("productos");
  const [catalogoPuntos, setCatalogoPuntos] = useState<ProductoCanje[]>([]);
  const [cuentasSocio, setCuentasSocio] = useState<CuentaSocio[]>([]);
  const [prestamosSocio, setPrestamosSocio] = useState<PrestamoSocio[]>([]);
  const [cuentaSeleccionada, setCuentaSeleccionada] = useState("");
  const [prestamoSeleccionado, setPrestamoSeleccionado] = useState("");
  const [puntosSolicitados, setPuntosSolicitados] = useState("");
  const [cargandoUso, setCargandoUso] = useState(false);
  const [enviandoSolicitud, setEnviandoSolicitud] = useState(false);
  const [errorUso, setErrorUso] = useState("");
  const [resultadoUso, setResultadoUso] = useState("");

  const [datosBeneficios, setDatosBeneficios] = useState<{
    puntosActuales: string;
    valorEnEfectivoMxn: string;
    reglaConversion: string;
    segmentosRendimiento: any[];
    beneficiosCooperativa: string[];
    promocionesVigentes?: {
      id: string;
      titulo: string;
      descripcion: string;
      inicio: string;
      fin: string;
    }[];
    catalogoHabilitado?: boolean;
    historialPuntos?: {
      id: string;
      concepto: string;
      puntos: string;
      tipo: string;
      fecha: string;
      hora: string;
    }[];
  }>({
    puntosActuales: "0",
    valorEnEfectivoMxn: "0.00",
    reglaConversion: "100 puntos = $1.00 MXN",
    segmentosRendimiento: [],
    beneficiosCooperativa: [],
    promocionesVigentes: [],
    catalogoHabilitado: true,
    historialPuntos: [],
  });

  const cargarBeneficios = async () => {
    try {
      const res = await fetchSocio("/api/socio/beneficios");
      const data = await res.json();
      if (!res.ok || data?.error) {
        throw new Error(data?.error || "No fue posible consultar tus puntos.");
      }
      setDatosBeneficios(data);
    } catch (err) {
      console.error("Error al cargar beneficios:", err);
      setErrorUso(
        err instanceof Error ? err.message : "No fue posible consultar tus puntos."
      );
    }
  };

  useEffect(() => {
    let activo = true;
    fetchSocio("/api/socio/beneficios")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || data?.error) {
          throw new Error(data?.error || "No fue posible consultar tus puntos.");
        }
        return data;
      })
      .then((data) => {
        if (activo) setDatosBeneficios(data);
      })
      .catch((err) => {
        console.error("Error al cargar beneficios:", err);
        if (activo) {
          setErrorUso(
            err instanceof Error
              ? err.message
              : "No fue posible consultar tus puntos."
          );
        }
      });

    return () => {
      activo = false;
    };
  }, []);

  useEffect(() => {
    let activo = true;
    fetchSocio("/api/lealtad/catalogo")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || data?.error) {
          throw new Error(data?.error || "No fue posible consultar las recompensas.");
        }
        return data;
      })
      .then((data) => {
        if (activo) setCatalogoPuntos(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        console.error("Error al cargar recompensas:", err);
        if (activo) {
          setErrorUso(
            err instanceof Error
              ? err.message
              : "No fue posible consultar las recompensas."
          );
        }
      });

    return () => {
      activo = false;
    };
  }, []);

  const cargarDatosCanje = async () => {
    setCargandoUso(true);
    setErrorUso("");

    try {
      const [resCatalogo, resProductos] = await Promise.all([
        fetchSocio("/api/lealtad/catalogo"),
        fetchSocio("/api/socio/productos"),
      ]);
      const [catalogo, productos] = await Promise.all([
        resCatalogo.json(),
        resProductos.json(),
      ]);

      if (!resCatalogo.ok || catalogo?.error) {
        throw new Error(catalogo?.error || "No fue posible cargar el catálogo.");
      }
      if (!resProductos.ok || productos?.error) {
        throw new Error(productos?.error || "No fue posible cargar tus cuentas.");
      }

      setCatalogoPuntos(Array.isArray(catalogo) ? catalogo : []);
      const cuentas = Array.isArray(productos.cuentas) ? productos.cuentas : [];
      const cuentasActivas = cuentas.filter(
        (cuenta: CuentaSocio) => cuenta.estado === "ACTIVE"
      );
      setCuentasSocio(cuentasActivas);
      setPrestamosSocio(Array.isArray(productos.prestamos) ? productos.prestamos : []);
      setCuentaSeleccionada((actual) =>
        cuentasActivas.some((cuenta: CuentaSocio) => cuenta.id === actual)
          ? actual
          : cuentasActivas[0]?.id || ""
      );
      setPrestamoSeleccionado("");
    } catch (err) {
      setErrorUso(
        err instanceof Error ? err.message : "No fue posible cargar las opciones."
      );
    } finally {
      setCargandoUso(false);
    }
  };

  const abrirUso = (tipo: Exclude<ModalUso, null>) => {
    setModalUso(tipo);
    setResultadoUso("");
    setErrorUso("");
    setPuntosSolicitados("");
    setOpcionCanje("productos");
    void cargarDatosCanje();
  };

  const enviarSolicitudPuntos = async () => {
    setEnviandoSolicitud(true);
    setErrorUso("");
    setResultadoUso("");

    try {
      const payload =
        modalUso === "intereses"
          ? {
              tipo: "REDUCCION_INTERESES",
              prestamoId: prestamoSeleccionado || undefined,
            }
          : {
              tipo: "ABONO_CUENTA",
              cuentaId: cuentaSeleccionada,
              puntos: puntosSolicitados,
            };
      const res = await fetchSocio("/api/socio/solicitudes-puntos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok || data?.error) {
        throw new Error(data?.error || "No fue posible enviar la solicitud.");
      }

      setResultadoUso(
        `Solicitud #${data.solicitudId} enviada al supervisor. No se descontaron puntos.`
      );
      setPuntosSolicitados("");
    } catch (err) {
      setErrorUso(
        err instanceof Error ? err.message : "No fue posible enviar la solicitud."
      );
    } finally {
      setEnviandoSolicitud(false);
    }
  };

  const canjearProducto = async (producto: ProductoCanje) => {
    const sesion = getSesionActual();
    if (!sesion?.customerId) {
      setErrorUso("No se pudo identificar tu cuenta de socio. Vuelve a iniciar sesión.");
      return;
    }

    setEnviandoSolicitud(true);
    setErrorUso("");
    setResultadoUso("");

    try {
      const res = await fetchSocio("/api/lealtad/canjear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: sesion.customerId,
          catalogItemId: producto.id,
          quantity: 1,
        }),
      });
      const data = await res.json();

      if (!res.ok || data?.error) {
        throw new Error(data?.error || "No fue posible completar el canje.");
      }

      setResultadoUso(
        `Canje realizado. Se descontaron ${BigInt(producto.puntosRequeridos).toLocaleString("es-MX")} puntos.`
      );
      await Promise.all([cargarBeneficios(), cargarDatosCanje()]);
    } catch (err) {
      setErrorUso(
        err instanceof Error ? err.message : "No fue posible completar el canje."
      );
    } finally {
      setEnviandoSolicitud(false);
    }
  };

  const categorias: CategoriaBeneficio[] = [
    "Todos",
    "Puntos",
    "Descuentos",
    "Promociones",
  ];

  const beneficios = [
    {
      id: 1,
      titulo: "Devengo Diario de Rendimientos",
      descripcion: "Intereses calculados diariamente sobre tu saldo promedio y abonados el día de corte.",
      categoria: "Puntos" as CategoriaBeneficio,
      icono: TrendingUp,
      clase: "verde",
    },
    {
      id: 2,
      titulo: "Puntos por Ahorro Mensual",
      descripcion: "Acumulación garantizada de puntos por aportaciones y depósitos de ahorro.",
      categoria: "Puntos" as CategoriaBeneficio,
      icono: Coins,
      clase: "naranja",
    },
    {
      id: 3,
      titulo: "Puntos por Abonos a Préstamos",
      descripcion: "Generas puntos extra automáticos con cada cuota y abono de capital cubierto puntualmente.",
      categoria: "Puntos" as CategoriaBeneficio,
      icono: HandCoins,
      clase: "naranja",
    },
    {
      id: 4,
      titulo: "Reducción de Tasa de Interés",
      descripcion: "Canjea tus puntos acumulados para disminuir la tasa de interés ordinaria en tu próximo préstamo.",
      categoria: "Descuentos" as CategoriaBeneficio,
      icono: TicketPercent,
      clase: "morado",
    },
    {
      id: 5,
      titulo: "Seguro Cooperativo de Ahorro",
      descripcion: "Protección integral para tus depósitos y respaldo patrimonial familiar.",
      categoria: "Promociones" as CategoriaBeneficio,
      icono: ShieldCheck,
      clase: "verde",
    },
    {
      id: 6,
      titulo: "Catálogo de Recompensas de Temporada",
      descripcion: "Canje directo de puntos por artículos, electrónicos y certificados con proveedores asociados.",
      categoria: "Promociones" as CategoriaBeneficio,
      icono: ShoppingBag,
      clase: "morado",
    },
  ];

  const promocionesDinamicas = (datosBeneficios.promocionesVigentes || []).map(
    (promo, idx) => ({
      id: 100 + idx,
      titulo: promo.titulo,
      descripcion: `${promo.descripcion} (Vigencia: ${promo.inicio} al ${promo.fin})`,
      categoria: "Promociones" as CategoriaBeneficio,
      icono: Sparkles,
      clase: "verde",
    })
  );

  const beneficiosCombinados = [...promocionesDinamicas, ...beneficios];

  const beneficiosFiltrados = beneficiosCombinados.filter(
    (beneficio) =>
      categoriaActiva === "Todos" ||
      beneficio.categoria === categoriaActiva
  );

  return (
    <section className="beneficios-cliente">

      {/* ENCABEZADO */}
      <div className="bec-encabezado">
        <div>
          <span className="bec-etiqueta">EXPERIENCIA BANUAT</span>
          <h1>Beneficios y promociones</h1>
          <p>
            Descubre los beneficios y recompensas disponibles para ti.
          </p>
        </div>

        <div className="bec-encabezado-icono">
          <Gift size={28} />
        </div>
      </div>

      {/* TARJETA DE PUNTOS */}
      <div className="bec-puntos">
        <div className="bec-puntos-contenido">
          <div className="bec-puntos-titulo">
            <div className="bec-puntos-icono">
              <Star size={22} />
            </div>

            <span>PROGRAMA DE LEALTAD</span>
          </div>

          <h2>Mis puntos BANUAT</h2>

          <p>
            Equivalencia oficial inalterable: 100 puntos = $1.00 MXN.
          </p>

          <div className="bec-puntos-total">
            <strong>{formatearPuntos(datosBeneficios.puntosActuales)}</strong>
            <span>puntos disponibles (${formatearMxn(datosBeneficios.valorEnEfectivoMxn)} MXN)</span>
          </div>

          <div className="bec-puntos-nota">
            <Sparkles size={16} />
            <span>Todos los socios con cuenta BANUAT participan activamente en el programa.</span>
          </div>
        </div>

        <div className="bec-puntos-decoracion">
          <div className="bec-circulo bec-circulo-uno"></div>
          <div className="bec-circulo bec-circulo-dos"></div>
          <Trophy size={95} strokeWidth={1.1} />
        </div>
      </div>

      {/* RESUMEN DE BENEFICIOS */}
      <div className="bec-resumen">
        <article className="bec-resumen-card">
          <div className="bec-resumen-icono naranja">
            <Coins size={22} />
          </div>

          <div>
            <span>Puntos acumulados</span>
            <strong>{formatearPuntos(datosBeneficios.puntosActuales)}</strong>
            <small>Valor: ${formatearMxn(datosBeneficios.valorEnEfectivoMxn)} MXN</small>
          </div>
        </article>

        <article className="bec-resumen-card">
          <div className="bec-resumen-icono verde">
            <TicketPercent size={22} />
          </div>

          <div>
            <span>Beneficios disponibles</span>
            <strong>{beneficios.length}</strong>
            <small>Ventajas cooperativas</small>
          </div>
        </article>

        <article className="bec-resumen-card">
          <div className="bec-resumen-icono morado">
            <Gift size={22} />
          </div>

          <div>
            <span>Promociones activas</span>
            <strong>{(datosBeneficios.promocionesVigentes || []).length}</strong>
            <small>Ofertas BANUAT vigentes</small>
          </div>
        </article>
      </div>

      {/* FORMAS DE UTILIZAR PUNTOS */}
      <div className="bec-seccion">
        <div className="bec-seccion-encabezado">
          <div>
            <h2>¿Cómo utilizar tus puntos?</h2>
            <p>Conoce las opciones contempladas en el programa de lealtad.</p>
          </div>
        </div>

        <div className="bec-usos-grid">
          <button
            type="button"
            className="bec-uso-card"
            onClick={() => abrirUso("intereses")}
            aria-label="Solicitar una reducción de intereses usando tus puntos"
          >
            <div className="bec-uso-icono naranja">
              <HandCoins size={24} />
            </div>

            <div>
              <h3>Reducción de intereses</h3>
              <p>
                Utiliza tus puntos para reducir puntos porcentuales de la tasa en créditos y préstamos personales.
              </p>
            </div>

            <span className="bec-uso-flecha">
              <ArrowRight size={17} />
            </span>
          </button>

          <button
            type="button"
            className="bec-uso-card"
            onClick={() => abrirUso("canje")}
            aria-label="Canjear puntos por productos o solicitar un abono a tu cuenta"
          >
            <div className="bec-uso-icono verde">
              <ShoppingBag size={24} />
            </div>

            <div>
              <h3>Canje de productos</h3>
              <p>
                Canjea tus puntos por artículos del catálogo oficial o abónalos directamente como saldo en tu cuenta.
              </p>
            </div>

            <span className="bec-uso-flecha">
              <ArrowRight size={17} />
            </span>
          </button>
        </div>
      </div>

      <div className="bec-seccion">
        <div className="bec-seccion-encabezado">
          <div>
            <h2>Recompensas activas</h2>
            <p>Canjea artículos del catálogo oficial con tus puntos disponibles.</p>
          </div>
          <div className="bec-categoria-icono">
            <Gift size={21} />
          </div>
        </div>

        {errorUso && !modalUso && (
          <div role="alert" style={{ color: "#b91c1c", background: "#fef2f2", padding: "12px 16px", borderRadius: "10px", marginBottom: "12px" }}>
            {errorUso}
          </div>
        )}
        {resultadoUso && !modalUso && (
          <div role="status" style={{ color: "#166534", background: "#f0fdf4", padding: "12px 16px", borderRadius: "10px", marginBottom: "12px" }}>
            {resultadoUso}
          </div>
        )}

        {datosBeneficios.catalogoHabilitado === false ? (
          <div className="bec-estado-modal">
            El catálogo de beneficios está temporalmente deshabilitado.
          </div>
        ) : catalogoPuntos.length === 0 ? (
          <div className="bec-estado-modal">
            No hay recompensas activas disponibles en este momento.
          </div>
        ) : (
          <div className="bec-lista-canje">
            {catalogoPuntos.map((producto) => {
              const puntosProducto = /^\d+$/.test(producto.puntosRequeridos)
                ? BigInt(producto.puntosRequeridos)
                : BigInt(0);
              const puntosActuales = /^\d+$/.test(datosBeneficios.puntosActuales)
                ? BigInt(datosBeneficios.puntosActuales)
                : BigInt(0);
              const alcanza = puntosProducto > BigInt(0) && puntosActuales >= puntosProducto;
              const disponible = producto.disponible && producto.stock > 0;
              return (
                <article className="bec-producto-canje" key={producto.id}>
                  <div className="bec-producto-canje-icono">
                    <Gift size={20} />
                  </div>
                  <div className="bec-producto-canje-detalle">
                    <strong>{producto.nombre}</strong>
                    <span>{producto.proveedor} · {producto.temporada}</span>
                    <small>
                      {puntosProducto.toLocaleString("es-MX")} puntos · {producto.stock} disponibles
                    </small>
                  </div>
                  <button
                    type="button"
                    className="bec-boton-secundario"
                    onClick={() => canjearProducto(producto)}
                    disabled={!alcanza || !disponible || enviandoSolicitud}
                  >
                    {enviandoSolicitud ? "Procesando…" : alcanza ? "Canjear" : "Puntos insuficientes"}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* BENEFICIOS Y PROMOCIONES */}
      <div className="bec-seccion">
        <div className="bec-seccion-encabezado">
          <div>
            <h2>Beneficios disponibles</h2>
            <p>Consulta las opciones y promociones de BANUAT.</p>
          </div>

          <div className="bec-categoria-icono">
            <Percent size={21} />
          </div>
        </div>

        <div className="bec-filtros">
          {categorias.map((categoria) => (
            <button
              key={categoria}
              type="button"
              className={
                categoriaActiva === categoria ? "activo" : ""
              }
              onClick={() => setCategoriaActiva(categoria)}
            >
              {categoria}
            </button>
          ))}
        </div>

        <div className="bec-beneficios-grid">
          {beneficiosFiltrados.map((beneficio) => {
            const Icono = beneficio.icono;

            return (
              <article
                className="bec-beneficio-card"
                key={beneficio.id}
              >
                <div className={`bec-beneficio-icono ${beneficio.clase}`}>
                  <Icono size={25} />
                </div>

                <span className="bec-beneficio-categoria">
                  {beneficio.categoria}
                </span>

                <h3>{beneficio.titulo}</h3>

                <p>{beneficio.descripcion}</p>

                <button type="button" className="bec-beneficio-link">
                  Consultar beneficio
                  <ArrowRight size={16} />
                </button>
              </article>
            );
          })}
        </div>
      </div>

      {/* HISTORIAL Y DETALLE DE PUNTOS */}
      {datosBeneficios.historialPuntos && datosBeneficios.historialPuntos.length > 0 && (
        <div className="bec-seccion">
          <div className="bec-seccion-encabezado">
            <div>
              <h2>Historial de movimientos de puntos</h2>
              <p>Desglose transparente de tus puntos obtenidos y canjeados.</p>
            </div>
          </div>

          <div style={{
            background: "#ffffff",
            borderRadius: "14px",
            border: "1px solid #e5e7eb",
            overflow: "hidden",
            boxShadow: "0 1px 3px rgba(0,0,0,0.05)"
          }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
              <thead>
                <tr style={{ background: "#f9fafb", borderBottom: "1px solid #e5e7eb" }}>
                  <th style={{ padding: "12px 18px", color: "#6b7280", fontSize: "0.85rem", fontWeight: 600 }}>Fecha / Hora</th>
                  <th style={{ padding: "12px 18px", color: "#6b7280", fontSize: "0.85rem", fontWeight: 600 }}>Concepto</th>
                  <th style={{ padding: "12px 18px", color: "#6b7280", fontSize: "0.85rem", fontWeight: 600 }}>Tipo</th>
                  <th style={{ padding: "12px 18px", color: "#6b7280", fontSize: "0.85rem", fontWeight: 600, textAlign: "right" }}>Puntos</th>
                </tr>
              </thead>
              <tbody>
                {datosBeneficios.historialPuntos.map((m) => (
                  <tr key={m.id} style={{ borderBottom: "1px solid #f3f4f6" }}>
                    <td style={{ padding: "12px 18px", fontSize: "0.9rem", color: "#374151" }}>
                      {m.fecha} · <span style={{ color: "#9ca3af" }}>{m.hora}</span>
                    </td>
                    <td style={{ padding: "12px 18px", fontSize: "0.9rem", color: "#111827", fontWeight: 500 }}>
                      {m.concepto}
                    </td>
                    <td style={{ padding: "12px 18px" }}>
                      <span style={{
                        padding: "3px 8px",
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                        fontWeight: 600,
                        backgroundColor: m.tipo === "EARN" ? "#dcfce7" : "#fee2e2",
                        color: m.tipo === "EARN" ? "#166534" : "#991b1b"
                      }}>
                        {m.tipo === "EARN" ? "Acumulado" : "Canjeado"}
                      </span>
                    </td>
                    <td style={{
                      padding: "12px 18px",
                      fontSize: "0.95rem",
                      fontWeight: 700,
                      textAlign: "right",
                      color: BigInt(m.puntos) >= BigInt(0) ? "#16a34a" : "#dc2626"
                    }}>
                      {BigInt(m.puntos) >= BigInt(0)
                        ? `+${BigInt(m.puntos).toLocaleString("es-MX")}`
                        : BigInt(m.puntos).toLocaleString("es-MX")} pts
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INFORMACION */}
      <div className="bec-informacion">
        <div className="bec-informacion-icono">
          <CircleHelp size={22} />
        </div>

        <div>
          <strong>Información del programa de beneficios</strong>
          <p>
            Los puntos, promociones y beneficios están protegidos por el marco normativo de BANUAT.
            El saldo de puntos no caduca mientras mantengas activa tu cuenta de ahorro.
          </p>
        </div>
      </div>

      {modalUso && (
        <div
          className="bec-modal-fondo"
          onClick={(event) => {
            if (event.target === event.currentTarget) setModalUso(null);
          }}
        >
          <section
            className="bec-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bec-modal-titulo"
          >
            <header className="bec-modal-encabezado">
              <div>
                <span className="bec-etiqueta-modal">PROGRAMA DE LEALTAD</span>
                <h2 id="bec-modal-titulo">
                  {modalUso === "intereses" ? "Reducción de intereses" : "Canje de puntos"}
                </h2>
              </div>
              <button
                type="button"
                className="bec-modal-cerrar"
                onClick={() => setModalUso(null)}
                aria-label="Cerrar"
              >
                <X size={20} />
              </button>
            </header>

            {modalUso === "intereses" ? (
              <>
                <p className="bec-modal-descripcion">
                  Envía tu solicitud al supervisor para que revise la reducción de tasa
                  disponible. La equivalencia de puntos se definirá antes de cualquier
                  descuento.
                </p>

                {cargandoUso ? (
                  <div className="bec-estado-modal">
                    <LoaderCircle className="bec-girando" size={20} />
                    Consultando tus préstamos...
                  </div>
                ) : (
                  <label className="bec-campo-modal">
                    <span>¿En qué préstamo quieres solicitar la reducción?</span>
                    <select
                      value={prestamoSeleccionado}
                      onChange={(event) => setPrestamoSeleccionado(event.target.value)}
                    >
                      <option value="">Próximo crédito personal</option>
                      {prestamosSocio
                        .filter((prestamo) => prestamo.estado === "ACTIVE")
                        .map((prestamo) => (
                          <option key={prestamo.id} value={prestamo.id}>
                            {prestamo.nombre} · {prestamo.numero}
                          </option>
                        ))}
                    </select>
                  </label>
                )}

                <div className="bec-aviso-modal">
                  <AlertCircle size={18} />
                  <span>
                    Tu solicitud quedará pendiente de aprobación del supervisor. No se descuentan ni
                      reservan puntos hasta que se defina y apruebe la equivalencia.
                  </span>
                </div>

                <button
                  type="button"
                  className="bec-boton-principal"
                  onClick={enviarSolicitudPuntos}
                  disabled={
                    cargandoUso ||
                    enviandoSolicitud ||
                    BigInt(datosBeneficios.puntosActuales) <= BigInt(0)
                  }
                >
                  {enviandoSolicitud ? (
                    <LoaderCircle className="bec-girando" size={18} />
                  ) : (
                    <Send size={18} />
                  )}
                  Enviar solicitud a revisión
                </button>
              </>
            ) : (
              <>
                <p className="bec-modal-descripcion">
                  Elige un producto del catálogo para canjearlo ahora o solicita que tus
                  puntos se abonen como saldo en una cuenta.
                </p>

                <div className="bec-opciones-canje" role="tablist" aria-label="Opciones de canje">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={opcionCanje === "productos"}
                    className={opcionCanje === "productos" ? "activo" : ""}
                    onClick={() => {
                      setOpcionCanje("productos");
                      setResultadoUso("");
                      setErrorUso("");
                    }}
                  >
                    <ShoppingBag size={17} />
                    Productos
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={opcionCanje === "saldo"}
                    className={opcionCanje === "saldo" ? "activo" : ""}
                    onClick={() => {
                      setOpcionCanje("saldo");
                      setResultadoUso("");
                      setErrorUso("");
                    }}
                  >
                    <Coins size={17} />
                    Abono a cuenta
                  </button>
                </div>

                {cargandoUso ? (
                  <div className="bec-estado-modal">
                    <LoaderCircle className="bec-girando" size={20} />
                    Cargando opciones de canje...
                  </div>
                ) : opcionCanje === "productos" ? (
                  datosBeneficios.catalogoHabilitado === false ? (
                    <div className="bec-estado-modal">
                      El catálogo de beneficios está temporalmente deshabilitado.
                    </div>
                  ) : catalogoPuntos.length === 0 ? (
                    <div className="bec-estado-modal">
                      No hay productos disponibles para canjear en este momento.
                    </div>
                  ) : (
                    <div className="bec-lista-canje">
                      {catalogoPuntos.map((producto) => {
                        const puntosProducto = BigInt(producto.puntosRequeridos);
                        const alcanza =
                          puntosProducto <= BigInt(datosBeneficios.puntosActuales);
                        const disponible = producto.disponible && producto.stock > 0;
                        return (
                          <article className="bec-producto-canje" key={producto.id}>
                            <div className="bec-producto-canje-icono">
                              <Gift size={20} />
                            </div>
                            <div className="bec-producto-canje-detalle">
                              <strong>{producto.nombre}</strong>
                              <span>
                                {producto.proveedor} · {producto.temporada}
                              </span>
                              <small>
                                {puntosProducto.toLocaleString("es-MX")} puntos
                                · {producto.stock} disponibles
                              </small>
                            </div>
                            <button
                              type="button"
                              className="bec-boton-secundario"
                              onClick={() => canjearProducto(producto)}
                              disabled={!alcanza || !disponible || enviandoSolicitud}
                            >
                              Canjear
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <div className="bec-formulario-saldo">
                    <label className="bec-campo-modal">
                      <span>Cuenta donde se abonaría el saldo</span>
                      <select
                        value={cuentaSeleccionada}
                        onChange={(event) => setCuentaSeleccionada(event.target.value)}
                        disabled={cuentasSocio.length === 0}
                      >
                        {cuentasSocio.length === 0 ? (
                          <option value="">No hay cuentas activas</option>
                        ) : (
                          cuentasSocio.map((cuenta) => (
                            <option key={cuenta.id} value={cuenta.id}>
                              {cuenta.numero} · Saldo ${cuenta.saldo.toLocaleString("es-MX", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })} MXN
                            </option>
                          ))
                        )}
                      </select>
                    </label>

                    <label className="bec-campo-modal">
                      <span>Puntos que deseas solicitar</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={19}
                        value={puntosSolicitados}
                        onChange={(event) => {
                          if (/^\d*$/.test(event.target.value)) {
                            setPuntosSolicitados(event.target.value);
                          }
                        }}
                        placeholder="Ej. 500"
                        aria-describedby="bec-valor-puntos"
                      />
                    </label>
                    <p className="bec-valor-puntos" id="bec-valor-puntos">
                      Valor estimado: ${puntosEnPesos(puntosSolicitados)} MXN
                      <span> · Conversión fija: 100 puntos = $1 MXN</span>
                    </p>
                    <div className="bec-aviso-modal">
                      <AlertCircle size={18} />
                      <span>
                        El abono requiere aprobación del supervisor. Los puntos no se descuentan ni
                        reservan al enviar la solicitud y el saldo se verificará al resolverla.
                      </span>
                    </div>
                    <button
                      type="button"
                      className="bec-boton-principal"
                      onClick={enviarSolicitudPuntos}
                      disabled={
                        cargandoUso ||
                        enviandoSolicitud ||
                        !cuentaSeleccionada ||
                        !/^[1-9]\d*$/.test(puntosSolicitados) ||
                        BigInt(puntosSolicitados || "0") >
                          BigInt(datosBeneficios.puntosActuales)
                      }
                    >
                      {enviandoSolicitud ? (
                        <LoaderCircle className="bec-girando" size={18} />
                      ) : (
                        <Send size={18} />
                      )}
                      Solicitar abono a cuenta
                    </button>
                  </div>
                )}
              </>
            )}

            {(errorUso || resultadoUso) && (
              <div
                className={`bec-mensaje-modal ${errorUso ? "error" : "exito"}`}
                role={errorUso ? "alert" : "status"}
                aria-live="polite"
              >
                {errorUso ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
                <span>{errorUso || resultadoUso}</span>
              </div>
            )}
          </section>
        </div>
      )}

    </section>
  );
}
