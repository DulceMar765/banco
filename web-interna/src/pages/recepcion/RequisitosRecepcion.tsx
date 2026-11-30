import { useState, useEffect } from "react";
import { getApiUrl } from "../../services/auth";
import {
  ClipboardList,
  Search,
  FileText,
  FolderOpen,
  Info,
  Eye,
  ShieldCheck,
} from "lucide-react";

import "./RequisitosRecepcion.css";

type DocumentoRequisito = {
  nombre: string;
  descripcion?: string;
  obligatorio: boolean;
};

type TramiteRequisitos = {
  codigo: string;
  nombre: string;
  area: string;
  prioridad: number;
  categoria: "Producto financiero" | "Trámite general";
  detalleExtra?: string;
  documentos: DocumentoRequisito[];
};

type ProductoRequisitoApi = {
  id?: string;
  nombre?: string;
  requirement_name?: string;
  descripcion?: string;
  description?: string;
  obligatorio?: boolean;
  is_mandatory?: boolean;
  orden?: number;
  display_order?: number;
};

type ProductoApi = {
  id: string;
  codigo?: string;
  nombre: string;
  tipo: string;
  productTypeRaw?: string;
  descripcion?: string;
  tasaInteres?: number;
  montoMinimo?: number;
  montoMaximo?: number;
  estado: string;
  requisitos?: string;
  product_requirements?: ProductoRequisitoApi[];
};

type TramiteCatalogoApi = {
  id: number;
  codigo: string;
  nombre: string;
  areaLabel?: string;
  areaDestino?: string;
  prioridad: number;
};

const REQUISITOS_GENERALES_SUCURSAL: Record<string, DocumentoRequisito[]> = {
  "TRAM-CAJA": [
    {
      nombre: "Número de cuenta bancaria oficial o contrato de préstamo",
      obligatorio: true,
    },
    {
      nombre: "Identificación oficial vigente del socio titular",
      obligatorio: true,
    },
  ],
  "TRAM-CONSULTA": [
    {
      nombre: "Identificación oficial con fotografía",
      obligatorio: true,
    },
    {
      nombre: "Número de socio o cuenta para localización de expediente",
      obligatorio: false,
    },
  ],
};

function extraerRequisitosDeProducto(p: ProductoApi): DocumentoRequisito[] {
  if (Array.isArray(p.product_requirements) && p.product_requirements.length > 0) {
    return [...p.product_requirements]
      .sort(
        (a, b) =>
          Number(a.orden ?? a.display_order ?? 0) -
          Number(b.orden ?? b.display_order ?? 0)
      )
      .map((req) => ({
        nombre: String(req.nombre ?? req.requirement_name ?? "").trim(),
        descripcion: String(req.descripcion ?? req.description ?? "").trim(),
        obligatorio:
          req.obligatorio !== undefined
            ? Boolean(req.obligatorio)
            : req.is_mandatory !== undefined
            ? Boolean(req.is_mandatory)
            : true,
      }))
      .filter((req) => req.nombre.length > 0);
  }

  if (typeof p.requisitos === "string" && p.requisitos.trim().length > 0) {
    return p.requisitos
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((nombre) => ({ nombre, obligatorio: true }));
  }

  return [];
}

const RequisitosRecepcion = () => {
  const [busqueda, setBusqueda] = useState("");
  const [tramites, setTramites] = useState<TramiteRequisitos[]>([]);
  const [cargando, setCargando] = useState(true);
  const [catalogoPausado, setCatalogoPausado] = useState(false);

  useEffect(() => {
    let cancelado = false;

    Promise.all([
      fetch(getApiUrl("/api/turnos/catalogo-tramites")).then((r) => r.json()),
      fetch(getApiUrl("/api/productos")).then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([dataTramites, dataProductos]) => {
        if (cancelado) return;

        const catalogo: TramiteCatalogoApi[] = Array.isArray(dataTramites)
          ? dataTramites
          : Array.isArray(dataTramites?.catalogo)
          ? dataTramites.catalogo
          : [];

        if (Array.isArray(dataTramites) && catalogo.length === 0) {
          setCatalogoPausado(true);
          setTramites([]);
          return;
        }

        setCatalogoPausado(false);

        const listaProductos: ProductoApi[] = Array.isArray(dataProductos)
          ? dataProductos.filter((p: ProductoApi) => p.estado === "Activo")
          : [];

        const productosMapeados: TramiteRequisitos[] = listaProductos.map(
          (p) => {
            const docs = extraerRequisitosDeProducto(p);
            const esCredito =
              p.productTypeRaw === "LOAN" || p.tipo === "Crédito";

            return {
              codigo: p.codigo || `PRD-${p.id}`,
              nombre: `${p.nombre} (${p.tipo})`,
              area: "Escritorio / Ejecutivo",
              prioridad: esCredito ? 10 : 8,
              categoria: "Producto financiero",
              detalleExtra: p.descripcion || undefined,
              documentos: docs,
            };
          }
        );

        // Consolidar requisitos reales por tipo para orientar trámites generales de puerta
        const reqsCreditoUnificados = new Map<string, DocumentoRequisito>();
        const reqsAhorroUnificados = new Map<string, DocumentoRequisito>();

        for (const prod of listaProductos) {
          const docs = extraerRequisitosDeProducto(prod);
          const destino =
            prod.productTypeRaw === "LOAN" || prod.tipo === "Crédito"
              ? reqsCreditoUnificados
              : reqsAhorroUnificados;
          for (const d of docs) {
            const clave = d.nombre.toLowerCase();
            if (!destino.has(clave)) {
              destino.set(clave, d);
            }
          }
        }

        const tramitesGenerales: TramiteRequisitos[] = catalogo.map((t) => {
          let documentos: DocumentoRequisito[] = [];

          if (t.codigo === "TRAM-PRESTAMO" && reqsCreditoUnificados.size > 0) {
            documentos = Array.from(reqsCreditoUnificados.values());
          } else if (
            t.codigo === "TRAM-APERTURA" &&
            reqsAhorroUnificados.size > 0
          ) {
            documentos = Array.from(reqsAhorroUnificados.values());
          } else if (REQUISITOS_GENERALES_SUCURSAL[t.codigo]) {
            documentos = REQUISITOS_GENERALES_SUCURSAL[t.codigo];
          } else {
            documentos = [
              { nombre: "Identificación oficial vigente", obligatorio: true },
            ];
          }

          return {
            codigo: t.codigo,
            nombre: t.nombre,
            area: t.areaLabel || t.areaDestino || "Sucursal",
            prioridad: t.prioridad,
            categoria: "Trámite general",
            documentos,
          };
        });

        setTramites([...productosMapeados, ...tramitesGenerales]);
      })
      .catch((err) => {
        if (!cancelado) {
          console.error("Error sincronizando catálogo de requisitos:", err);
        }
      })
      .finally(() => {
        if (!cancelado) {
          setCargando(false);
        }
      });

    return () => {
      cancelado = true;
    };
  }, []);

  const tramitesFiltrados = tramites.filter((t) => {
    const docsTexto = t.documentos.map((d) => d.nombre).join(" ");
    return `${t.nombre} ${t.codigo} ${t.area} ${t.categoria} ${docsTexto}`
      .toLowerCase()
      .includes(busqueda.toLowerCase());
  });

  return (
    <div className="rr-container">
      {/* ENCABEZADO */}
      <div className="rr-header">
        <div>
          <span className="rr-eyebrow">
            <ClipboardList size={15} />
            CONSULTA DE INFORMACIÓN
          </span>

          <h1>Requisitos de trámites y productos</h1>

          <p>
            Consulta los requisitos oficiales sincronizados con cada producto
            financiero activo y orienta correctamente a quienes visitan la
            sucursal.
          </p>
        </div>

        <div className="rr-header-icon">
          <ClipboardList size={30} />
        </div>
      </div>

      {/* AVISO */}
      <div className="rr-notice">
        <div className="rr-notice-icon">
          <Info size={21} />
        </div>

        <div>
          <h3>Requisitos sincronizados en tiempo real</h3>
          <p>
            Los requisitos documentales provienen directamente de la tabla{" "}
            <code>product_requirements</code> configurada por Supervisión y
            Administración. Desde recepción verifica físicamente que la persona
            cuente con ellos.
          </p>
        </div>
      </div>

      {/* BÚSQUEDA */}
      <section className="rr-search-section">
        <div className="rr-section-heading">
          <div>
            <h2>Catálogo de requisitos</h2>
            <p>
              Busca por nombre de producto, código, área o documento requerido.
            </p>
          </div>
        </div>

        <div className="rr-search">
          <Search size={19} />

          <input
            type="text"
            placeholder="Buscar producto financiero o trámite..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
      </section>

      {/* CONTENIDO */}
      <section className="rr-content">
        <div className="rr-content-header">
          <div className="rr-content-title">
            <FolderOpen size={21} />
            <h2>Productos activos y trámites ({tramitesFiltrados.length})</h2>
          </div>

          <span className="rr-readonly">
            <ShieldCheck size={14} />
            Solo lectura
          </span>
        </div>

        {cargando ? (
          <div className="rr-empty">
            <h3>Sincronizando requisitos desde el servidor...</h3>
            <p>Consultando productos financieros activos y trámites vigentes.</p>
          </div>
        ) : tramitesFiltrados.length === 0 ? (
          <div className="rr-empty">
            <div className="rr-empty-icon">
              <FileText size={34} />
            </div>

            <h3>
              {catalogoPausado
                ? "Catálogo temporalmente deshabilitado por Administración"
                : "No hay requisitos disponibles"}
            </h3>

            <p>
              {catalogoPausado
                ? "La consulta de catálogos para el área de Recepción fue pausada temporalmente desde Administración."
                : "No se encontraron productos ni trámites que coincidan con el término de búsqueda."}
            </p>
          </div>
        ) : (
          <div
            style={{
              padding: "16px 24px",
              display: "flex",
              flexDirection: "column",
              gap: "16px",
            }}
          >
            {tramitesFiltrados.map((t) => (
              <div
                key={`${t.categoria}-${t.codigo}`}
                style={{
                  padding: "16px 20px",
                  backgroundColor: "#fafafa",
                  border: "1px solid #ededed",
                  borderRadius: "12px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "12px",
                    marginBottom: "10px",
                  }}
                >
                  <div>
                    <span
                      style={{
                        fontSize: "10px",
                        fontWeight: 800,
                        textTransform: "uppercase",
                        letterSpacing: "0.6px",
                        color:
                          t.categoria === "Producto financiero"
                            ? "#047857"
                            : "#b45309",
                      }}
                    >
                      {t.categoria}
                    </span>
                    <strong
                      style={{
                        fontSize: "16px",
                        color: "#382b23",
                        display: "block",
                        marginTop: "2px",
                      }}
                    >
                      {t.nombre}
                    </strong>
                    <span
                      style={{
                        fontSize: "12px",
                        color: "#888",
                        display: "block",
                        marginTop: "2px",
                      }}
                    >
                      Área: <strong>{t.area}</strong> · Prioridad: {t.prioridad}
                    </span>
                    {t.detalleExtra && (
                      <span
                        style={{
                          fontSize: "12px",
                          color: "#6b7280",
                          display: "block",
                          marginTop: "4px",
                        }}
                      >
                        {t.detalleExtra}
                      </span>
                    )}
                  </div>

                  <span
                    style={{
                      fontSize: "11px",
                      padding: "4px 10px",
                      backgroundColor: "#fff0e5",
                      color: "#e87519",
                      borderRadius: "12px",
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {t.codigo}
                  </span>
                </div>

                <div style={{ marginTop: "10px" }}>
                  <span
                    style={{
                      fontSize: "13px",
                      fontWeight: 700,
                      color: "#555",
                    }}
                  >
                    Documentación física requerida:
                  </span>

                  {t.documentos.length === 0 ? (
                    <p
                      style={{
                        margin: "6px 0 0",
                        fontSize: "13px",
                        color: "#888",
                      }}
                    >
                      Este producto no registra requisitos específicos
                      adicionales en el catálogo actual.
                    </p>
                  ) : (
                    <ul
                      style={{
                        margin: "6px 0 0 18px",
                        padding: 0,
                        fontSize: "13px",
                        color: "#4b5563",
                        lineHeight: "1.75",
                      }}
                    >
                      {t.documentos.map((doc, i) => (
                        <li key={i} style={{ listStyleType: "disc" }}>
                          <span style={{ fontWeight: 500, color: "#1f2937" }}>
                            {doc.nombre}
                          </span>{" "}
                          <span
                            style={{
                              fontSize: "11px",
                              padding: "1px 7px",
                              borderRadius: "999px",
                              marginLeft: "4px",
                              fontWeight: 600,
                              backgroundColor: doc.obligatorio
                                ? "#fef3c7"
                                : "#f3f4f6",
                              color: doc.obligatorio ? "#92400e" : "#6b7280",
                            }}
                          >
                            {doc.obligatorio ? "Obligatorio" : "Opcional"}
                          </span>
                          {doc.descripcion && (
                            <span
                              style={{
                                display: "block",
                                fontSize: "12px",
                                color: "#6b7280",
                              }}
                            >
                              {doc.descripcion}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* INFORMACIÓN INFERIOR */}
      <section className="rr-guidelines">
        <div className="rr-guidelines-icon">
          <Eye size={22} />
        </div>

        <div>
          <h3>Función de recepción</h3>
          <p>
            Tu función es informar a la persona sobre los documentos necesarios
            y comprobar visualmente que los lleve consigo. No debes cargar,
            modificar ni consultar archivos digitales.
          </p>
        </div>
      </section>
    </div>
  );
};

export default RequisitosRecepcion;
