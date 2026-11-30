
import { useState, useEffect } from "react";
import {
  Wallet,
  HandCoins,
  CreditCard,
  FileText,
  CalendarDays,
  CircleDollarSign,
  ChevronRight,
  Clock3,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

import { fetchSocio } from "../../services/auth";
import "./ProductosCliente.css";

type Productos = {
  cuentas: any[];
  prestamos: any[];
  solicitudes: any[];
  catalogoDisponible: any[];
  catalogoHabilitado?: boolean;
};

const estadoSolicitud = (estado: string, tipoProducto?: string) => {
  switch (estado) {
    case "DRAFT":
    case "SUBMITTED":
      return "Enviada · Pendiente";
    case "UNDER_REVIEW":
    case "IN_REVIEW":
      return "En revisión";
    case "DISBURSED":
      return "Desembolsada";
    case "APPROVED":
      return tipoProducto === "LOAN"
        ? "Aprobada · Pendiente de desembolso"
        : "Aprobada";
    case "REJECTED":
      return "Rechazada";
    case "CANCELLED":
      return "Cancelada";
    default:
      return estado;
  }
};

export default function ProductosCliente() {
  const [productos, setProductos] = useState<Productos>({
    cuentas: [],
    prestamos: [],
    solicitudes: [],
    catalogoDisponible: [],
    catalogoHabilitado: true,
  });

  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const cargarProductos = async () => {
      try {
        setCargando(true);
        setError("");

        const res = await fetchSocio("/api/socio/productos");

        const data = await res.json();

        if (!res.ok || data.error) {
          throw new Error(data.error || "No fue posible consultar tus productos.");
        }

        setProductos({
          cuentas: Array.isArray(data.cuentas) ? data.cuentas : [],
          prestamos: Array.isArray(data.prestamos) ? data.prestamos : [],
          solicitudes: Array.isArray(data.solicitudes) ? data.solicitudes : [],
          catalogoDisponible: Array.isArray(data.catalogoDisponible)
            ? data.catalogoDisponible
            : [],
          catalogoHabilitado: data.catalogoHabilitado !== false,
        });
      } catch (err) {
        console.error("Error al cargar productos:", err);
        setError(
          err instanceof Error
            ? err.message
            : "No fue posible cargar tus productos."
        );
      } finally {
        setCargando(false);
      }
    };

    cargarProductos();
  }, []);

  const totalProductos =
    productos.cuentas.length + productos.prestamos.length;

  const saldoTotalCuentas = productos.cuentas.reduce(
    (acc, c) => acc + (Number(c.saldo) || 0),
    0
  );

  const formatoDinero = (cantidad: number) =>
    Number(cantidad || 0).toLocaleString("es-MX", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <section className="productos-cliente">

      <div className="prc-page-heading">
        <div>
          <span className="prc-eyebrow">
            INFORMACIÓN FINANCIERA
          </span>

          <h1>Mis productos</h1>

          <p>
            Consulta los productos financieros asociados a tu cuenta BANUAT.
          </p>
        </div>

        <div className="prc-heading-icon">
          <Wallet size={27} />
        </div>
      </div>

      {error && (
        <div className="prc-empty-state">
          <AlertCircle size={24} />
          <p>{error}</p>
        </div>
      )}

      {cargando ? (
        <div className="prc-empty-state">
          <p>Consultando tus productos financieros...</p>
        </div>
      ) : (
        <>
          <div className="prc-summary-grid">

            <div className="prc-summary-card">
              <div className="prc-summary-icon prc-orange">
                <Wallet size={21} />
              </div>

              <div>
                <span>Productos contratados</span>
                <strong>{totalProductos}</strong>
                <small>Productos asociados a tu cuenta</small>
              </div>
            </div>

            <div className="prc-summary-card">
              <div className="prc-summary-icon prc-green">
                <HandCoins size={21} />
              </div>

              <div>
                <span>Préstamos</span>
                <strong>{productos.prestamos.length}</strong>
                <small>Préstamos con contrato</small>
              </div>
            </div>

            <div className="prc-summary-card">
              <div className="prc-summary-icon prc-purple">
                <CircleDollarSign size={21} />
              </div>

              <div>
                <span>Saldo en ahorro</span>
                <strong>
                  ${formatoDinero(saldoTotalCuentas)} MXN
                </strong>
                <small>Disponible en tus cuentas</small>
              </div>
            </div>

          </div>

          {/* SOLICITUDES FINANCIERAS */}

          <div className="prc-section-heading">
            <div>
              <h2>Mis solicitudes financieras</h2>
              <p>
                Consulta el estado de tus solicitudes de préstamos y otros productos.
              </p>
            </div>

            <FileText size={21} />
          </div>

          <div className="prc-products-card">

            <div className="prc-card-header">
              <div className="prc-card-header-icon">
                <FileText size={22} />
              </div>

              <div>
                <h3>Seguimiento de solicitudes</h3>
                <span>Estado de tus solicitudes de productos BANUAT</span>
              </div>
            </div>

            {productos.solicitudes.length === 0 ? (
              <div className="prc-empty-state">
                <FileText size={27} />

                <h3>Sin solicitudes pendientes</h3>

                <p>
                  Cuando realices una solicitud de producto,
                  podrás consultar aquí su estado.
                </p>
              </div>
            ) : (
              <div style={{ padding: "16px 24px" }}>
                {productos.solicitudes.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      padding: "18px 0",
                      borderBottom: "1px solid #f0f0f0",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: "16px",
                        flexWrap: "wrap",
                      }}
                    >
                      <div>
                        <strong
                          style={{
                            fontSize: "16px",
                            color: "#4b2e1f",
                            display: "block",
                          }}
                        >
                          {s.nombre}
                        </strong>

                        <span
                          style={{
                            fontSize: "13px",
                            color: "#777",
                          }}
                        >
                          Folio: <code>{s.folio}</code>
                          {s.tipoProducto && ` · ${s.tipoProducto}`}
                        </span>
                      </div>

                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 600,
                          color:
                            s.estado === "APPROVED" || s.estado === "DISBURSED"
                              ? "#15803d"
                              : s.estado === "UNDER_REVIEW" ||
                                s.estado === "IN_REVIEW"
                              ? "#b45309"
                              : s.estado === "REJECTED"
                                ? "#b91c1c"
                                : "#555",
                        }}
                      >
                        {s.estado === "APPROVED" || s.estado === "DISBURSED" ? (
                          <CheckCircle2
                            size={14}
                            style={{
                              display: "inline",
                              verticalAlign: "middle",
                              marginRight: "5px",
                            }}
                          />
                        ) : (
                          <Clock3
                            size={14}
                            style={{
                              display: "inline",
                              verticalAlign: "middle",
                              marginRight: "5px",
                            }}
                          />
                        )}

                        {estadoSolicitud(s.estado, s.tipoProducto)}
                      </span>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: "12px",
                        marginTop: "12px",
                      }}
                    >
                      <div>
                        <span style={{ fontSize: "12px", color: "#888" }}>
                          Monto solicitado
                        </span>

                        <strong
                          style={{
                            display: "block",
                            color: "#4b2e1f",
                          }}
                        >
                          ${formatoDinero(s.montoSolicitado)} MXN
                        </strong>
                      </div>

                      <div>
                        <span style={{ fontSize: "12px", color: "#888" }}>
                          Plazo
                        </span>

                        <strong
                          style={{
                            display: "block",
                            color: "#4b2e1f",
                          }}
                        >
                          {s.plazoMeses} meses
                        </strong>
                      </div>

                      <div>
                        <span style={{ fontSize: "12px", color: "#888" }}>
                          Tasa
                        </span>

                        <strong
                          style={{
                            display: "block",
                            color: "#4b2e1f",
                          }}
                        >
                          {s.tasa}
                        </strong>
                      </div>
                    </div>

                    {s.comentario && (
                      <p
                        style={{
                          fontSize: "13px",
                          color: "#666",
                          marginTop: "12px",
                        }}
                      >
                        Comentario: {s.comentario}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

          </div>

          {/* PRÉSTAMOS CONTRATADOS */}

          <div className="prc-section-heading">
            <div>
              <h2>Mis préstamos</h2>
              <p>
                Consulta los préstamos que ya tienen contrato y desembolso.
              </p>
            </div>

            <HandCoins size={21} />
          </div>

          <div className="prc-products-card">

            <div className="prc-card-header">
              <div className="prc-card-header-icon">
                <HandCoins size={22} />
              </div>

              <div>
                <h3>Préstamos contratados</h3>
                <span>Información de tus créditos</span>
              </div>
            </div>

            {productos.prestamos.length === 0 ? (
              <div className="prc-empty-state">
                <FileText size={27} />

                <h3>Sin préstamos contratados</h3>

                <p>
                  Aquí aparecerán los préstamos que ya tengan
                  contrato y desembolso registrado.
                </p>
              </div>
            ) : (
              <div style={{ padding: "16px 24px" }}>
                {productos.prestamos.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "12px",
                      padding: "16px 0",
                      borderBottom: "1px solid #f0f0f0",
                    }}
                  >
                    <div>
                      <strong
                        style={{
                          fontSize: "16px",
                          color: "#4b2e1f",
                          display: "block",
                        }}
                      >
                        {p.nombre}
                      </strong>

                      <span style={{ fontSize: "13px", color: "#777" }}>
                        Contrato: <code>{p.numero}</code> ·
                        Plazo: {p.plazoMeses} meses · Tasa: {p.tasa}
                      </span>
                    </div>

                    <div style={{ textAlign: "right" }}>
                      <span
                        style={{
                          fontSize: "12px",
                          color: "#888",
                          display: "block",
                        }}
                      >
                        Saldo pendiente
                      </span>

                      <strong
                        style={{
                          fontSize: "18px",
                          color: "#b45309",
                        }}
                      >
                        ${formatoDinero(p.saldoPendiente)} MXN
                      </strong>
                    </div>
                  </div>
                ))}
              </div>
            )}

          </div>

          {/* CUENTAS DE AHORRO */}

          <div className="prc-section-heading">
            <div>
              <h2>Otros productos asociados</h2>
              <p>
                Consulta las cuentas financieras vinculadas a tu cuenta.
              </p>
            </div>

            <CreditCard size={21} />
          </div>

          <div className="prc-products-card">

            <div className="prc-card-header">
              <div className="prc-card-header-icon prc-green">
                <CreditCard size={22} />
              </div>

              <div>
                <h3>Productos BANUAT</h3>
                <span>Información de tus cuentas</span>
              </div>
            </div>

            {productos.cuentas.length === 0 ? (
              <div className="prc-empty-state">
                <Wallet size={27} />

                <h3>Sin cuentas asociadas</h3>

                <p>
                  Cuando tengas una cuenta registrada,
                  aparecerá en este apartado.
                </p>
              </div>
            ) : (
              <div style={{ padding: "16px 24px" }}>
                {productos.cuentas.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "12px",
                      padding: "16px 0",
                      borderBottom: "1px solid #f0f0f0",
                    }}
                  >
                    <div>
                      <strong
                        style={{
                          fontSize: "16px",
                          color: "#4b2e1f",
                          display: "block",
                        }}
                      >
                        {c.nombre}
                      </strong>

                      <span style={{ fontSize: "13px", color: "#777" }}>
                        Cuenta: <code>{c.numero}</code> ·
                        Rendimiento: {c.tasa}
                      </span>
                    </div>

                    <div style={{ textAlign: "right" }}>
                      <span
                        style={{
                          fontSize: "12px",
                          color: "#888",
                          display: "block",
                        }}
                      >
                        Saldo disponible
                      </span>

                      <strong
                        style={{
                          fontSize: "18px",
                          color: "#16a34a",
                        }}
                      >
                        ${formatoDinero(c.saldo)} MXN
                      </strong>
                    </div>
                  </div>
                ))}
              </div>
            )}

          </div>

          <div className="prc-section" style={{ marginTop: "20px" }}>
            <div className="prc-section-header">
              <div className="prc-section-title">
                <CreditCard size={20} />
                <h2>Catálogo de productos disponibles en BANUAT</h2>
              </div>
              <span className="prc-badge">
                {productos.catalogoDisponible.length} disponibles
              </span>
            </div>

            {productos.catalogoHabilitado === false ? (
              <div className="prc-empty-state">
                <AlertCircle size={24} />
                <h3>Catálogo temporalmente en mantenimiento</h3>
                <p>
                  La consulta de nuevos productos para socios se encuentra
                  pausada temporalmente por Administración.
                </p>
              </div>
            ) : productos.catalogoDisponible.length === 0 ? (
              <div className="prc-empty-state">
                <p>No hay productos activos disponibles en este momento.</p>
              </div>
            ) : (
              <div style={{ padding: "16px 24px", display: "grid", gap: "12px" }}>
                {productos.catalogoDisponible.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "12px",
                      padding: "12px 16px",
                      borderRadius: "12px",
                      border: "1px solid #ece5db",
                      background: "#faf8f5",
                    }}
                  >
                    <div>
                      <strong style={{ color: "#4b2e1f", display: "block" }}>
                        {item.nombre} ·{" "}
                        <span style={{ color: "#b45309", fontSize: "13px" }}>
                          {item.tipo}
                        </span>
                      </strong>
                      <span style={{ fontSize: "13px", color: "#666" }}>
                        {item.descripcion}
                      </span>
                    </div>
                    <div style={{ textAlign: "right", fontSize: "13px" }}>
                      <strong style={{ color: "#15803d", display: "block" }}>
                        {item.tasa}
                      </strong>
                      <span style={{ color: "#777" }}>
                        ${formatoDinero(item.montoMinimo)} – $
                        {formatoDinero(item.montoMaximo)} MXN
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="prc-information">
            <div className="prc-information-icon">
              <CalendarDays size={21} />
            </div>

            <div>
              <strong>Información de tus productos</strong>

              <p>
                Las solicitudes aprobadas todavía requieren el proceso
                de desembolso para convertirse en préstamos contratados.
              </p>
            </div>

            <ChevronRight size={19} />
          </div>
        </>
      )}
    </section>
  );
}
