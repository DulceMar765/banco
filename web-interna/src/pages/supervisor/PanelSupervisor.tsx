
import { useState, useEffect, useMemo, type FormEvent } from 'react'

import {
  Bell,
  BookOpen,
  ChevronDown,
  FileBarChart,
  Gift,
  HandCoins,
  History,
  LayoutDashboard,
  Mail,
  Megaphone,
  Search,
  Wallet,
  Users,
  LogOut,
  type LucideIcon,
} from 'lucide-react'

import ModuloPrestamos from './ModuloPrestamos'
import ModuloPromociones from './ModuloPromociones'
import ModuloLealtad from './ModuloLealtad'
import ModuloClientes from './ModuloClientes'
import ModuloHistorial from './ModuloHistorial'
import ModuloReportes from './ModuloReportes'
import ModuloCatalogos from './ModuloCatalogos'
import ModuloProductos from './ModuloProductos'
import ModuloCobranza from './ModuloCobranza'
import { getApiUrl, getSesionActual } from '../../services/auth'

import './PanelSupervisor.css'

type Modulo = {
  id: string
  nombre: string
  descripcion: string
  icono: LucideIcon
  pendientes: number
}

const MODULOS: Modulo[] = [
  {
    id: 'prestamos',
    nombre: 'Préstamos',
    descripcion: 'Revisar y autorizar solicitudes de riesgo.',
    icono: HandCoins,
    pendientes: 0,
  },
  {
    id: 'clientes',
    nombre: 'Clientes',
    descripcion: 'Consultar historial de pagos y capacidad de pago.',
    icono: Users,
    pendientes: 0,
  },
  {
    id: 'promociones',
    nombre: 'Promociones',
    descripcion: 'Crear, programar y supervisar ofertas.',
    icono: Megaphone,
    pendientes: 0,
  },
  {
    id: 'lealtad',
    nombre: 'Lealtad',
    descripcion: 'Administrar puntos, canjes y beneficios.',
    icono: Gift,
    pendientes: 0,
  },
  {
    id: 'catalogos',
    nombre: 'Catálogos',
    descripcion: 'Gestionar productos por temporada.',
    icono: BookOpen,
    pendientes: 0,
  },
  {
    id: 'productos',
    nombre: 'Productos financieros',
    descripcion: 'Crear cuentas y establecer sus condiciones.',
    icono: Wallet,
    pendientes: 0,
  },
  {
    id: 'cobranza',
    nombre: 'Cobranza',
    descripcion: 'Clasificar, recuperar y gestionar la venta de cartera vencida.',
    icono: HandCoins,
    pendientes: 0,
  },
  {
    id: 'historial',
    nombre: 'Historial',
    descripcion: 'Consultar las operaciones realizadas.',
    icono: History,
    pendientes: 0,
  },
  {
    id: 'reportes',
    nombre: 'Reportes',
    descripcion: 'Generar informes mensuales y estadísticas.',
    icono: FileBarChart,
    pendientes: 0,
  },
]

const MODULOS_COBRANZA: Modulo[] = [
  {
    id: 'cobranza',
    nombre: 'Cobranza',
    descripcion: 'Clasificar, recuperar y gestionar la venta de cartera vencida.',
    icono: HandCoins,
    pendientes: 0,
  },
  {
    id: 'clientes',
    nombre: 'Clientes (Consulta)',
    descripcion: 'Consultar expediente, historial de pagos y capacidad de pago.',
    icono: Users,
    pendientes: 0,
  },
  {
    id: 'historial',
    nombre: 'Historial',
    descripcion: 'Consultar las operaciones realizadas.',
    icono: History,
    pendientes: 0,
  },
  {
    id: 'reportes',
    nombre: 'Reportes',
    descripcion: 'Generar informes mensuales y estadísticas.',
    icono: FileBarChart,
    pendientes: 0,
  },
]

const IDS_PERMITIDOS_COBRANZA = new Set(
  MODULOS_COBRANZA.map((modulo) => modulo.id)
)

type PanelSupervisorProps = {
  onLogout?: () => void
  modoCobranza?: boolean
}

type ActividadReciente = {
  id: string
  departamento: string
  titulo: string
  detalle: string
  fecha: string
}

type SolicitudPrestamoResumen = {
  id: string
  estado: string
  cliente: string
  producto: string
  folio: string
  montoSolicitado: number
  rfc: string
}

type ClienteResumen = {
  id: string
  nombre: string
  correo: string
  rfc: string
}

type CasoCobranzaResumen = {
  id: string
  cliente: string
  prestamo: string
  diasHabilesAtraso: number
  clasificacion: string
}

type AlertaSupervisor = {
  id: string
  modulo: 'prestamos' | 'cobranza'
  titulo: string
  detalle: string
}

type OperacionResumen = {
  id: string
  modulo: string
  actividad: string
  cliente: string
  referencia: string
  fecha: string
  hora: string
  resultado: string
}

type ResultadoBusqueda = {
  id: string
  tipo: 'Cliente' | 'Préstamo' | 'Cobranza'
  detalle: string
  modulo: 'clientes' | 'prestamos' | 'cobranza'
}

function normalizarTexto(valor: string) {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

async function obtenerLista<T>(ruta: string, etiqueta: string): Promise<T[]> {
  const respuesta = await fetch(getApiUrl(ruta))
  if (!respuesta.ok) {
    throw new Error(`No fue posible cargar ${etiqueta} (${respuesta.status}).`)
  }

  const datos: unknown = await respuesta.json()
  if (!Array.isArray(datos)) {
    throw new Error(`El servidor devolvió un formato inválido para ${etiqueta}.`)
  }

  return datos as T[]
}

export default function PanelSupervisor({
  onLogout,
  modoCobranza = false,
}: PanelSupervisorProps = {}) {
  const esCobranza = Boolean(modoCobranza)
  const modulosMenu = esCobranza ? MODULOS_COBRANZA : MODULOS
  const [activoRaw, setActivo] = useState(esCobranza ? 'cobranza' : 'inicio')
  const activo =
    esCobranza && !IDS_PERMITIDOS_COBRANZA.has(activoRaw)
      ? 'cobranza'
      : activoRaw
  const [solicitudesPrestamo, setSolicitudesPrestamo] = useState<SolicitudPrestamoResumen[]>([])
  const [clientes, setClientes] = useState<ClienteResumen[]>([])
  const [casosCobranza, setCasosCobranza] = useState<CasoCobranzaResumen[]>([])
  const [actividadReciente, setActividadReciente] = useState<ActividadReciente[]>([])
  const [notificacionesAbiertas, setNotificacionesAbiertas] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [errorCarga, setErrorCarga] = useState('')
  const [sesion] = useState(getSesionActual)

  useEffect(() => {
    let montado = true
    Promise.all([
      esCobranza
        ? Promise.resolve([] as SolicitudPrestamoResumen[])
        : obtenerLista<SolicitudPrestamoResumen>(
            '/api/prestamos/solicitudes?incluirProductos=true',
            'solicitudes de préstamo'
          ),
      obtenerLista<OperacionResumen>(
        '/api/reportes/operaciones',
        'actividad operativa'
      ),
      obtenerLista<CasoCobranzaResumen>('/api/cobranza', 'casos de cobranza'),
      obtenerLista<ClienteResumen>('/api/clientes', 'clientes'),
    ])
      .then(([prestamos, operaciones, cobranza, clientesCargados]) => {
        if (!montado) return

        setSolicitudesPrestamo(prestamos)
        setCasosCobranza(cobranza)
        setClientes(clientesCargados)
        setActividadReciente(
          operaciones.slice(0, 10).map((operacion) => ({
            id: operacion.id,
            departamento: operacion.modulo,
            titulo: operacion.actividad,
            detalle: [operacion.cliente, operacion.referencia, operacion.resultado]
              .filter(Boolean)
              .join(' · '),
            fecha: `${operacion.fecha}, ${operacion.hora}`,
          }))
        )
        setErrorCarga('')
      })
      .catch((error) => {
        if (montado) {
          console.error('Error al cargar datos del panel del supervisor:', error)
          setErrorCarga(
            error instanceof Error
              ? error.message
              : 'No fue posible cargar los datos del panel.'
          )
        }
      })

    return () => {
      montado = false
    }
  }, [activo, esCobranza])

  const prestamosPendientes = solicitudesPrestamo.filter((solicitud) => {
    const estado = solicitud.estado.toUpperCase()
    return estado === 'SUBMITTED' || estado === 'UNDER_REVIEW'
  })

  const alertas: AlertaSupervisor[] = [
    ...(esCobranza
      ? []
      : prestamosPendientes.map((solicitud) => ({
          id: `prestamo-${solicitud.id}`,
          modulo: 'prestamos' as const,
          titulo: 'Solicitud de préstamo por revisar',
          detalle: `${solicitud.cliente} · ${solicitud.folio} · ${solicitud.estado}`,
        }))),
    ...casosCobranza
      .filter(
        (caso) =>
          caso.diasHabilesAtraso > 60 ||
          caso.clasificacion.toLowerCase() === 'vencida'
      )
      .map((caso) => ({
        id: `cobranza-${caso.id}`,
        modulo: 'cobranza' as const,
        titulo: 'Caso crítico de cobranza',
        detalle: `${caso.cliente} · ${caso.prestamo} · ${caso.diasHabilesAtraso} días hábiles de atraso`,
      })),
  ]

  const resultadosBusqueda = useMemo<ResultadoBusqueda[]>(() => {
    const termino = normalizarTexto(busqueda.trim())
    if (!termino) return []

    const coincidenciasClientes = clientes
      .filter((cliente) =>
        normalizarTexto(`${cliente.nombre} ${cliente.correo} ${cliente.rfc}`).includes(
          termino
        )
      )
      .slice(0, 4)
      .map((cliente) => ({
        id: `cliente-${cliente.id}`,
        tipo: 'Cliente' as const,
        detalle: `${cliente.nombre}${cliente.rfc ? ` · RFC ${cliente.rfc}` : ''}`,
        modulo: 'clientes' as const,
      }))

    if (esCobranza) {
      const coincidenciasCobranza = casosCobranza
        .filter((caso) =>
          normalizarTexto(
            `${caso.cliente} ${caso.prestamo} ${caso.clasificacion}`
          ).includes(termino)
        )
        .slice(0, 4)
        .map((caso) => ({
          id: `cobranza-${caso.id}`,
          tipo: 'Cobranza' as const,
          detalle: `${caso.cliente} · ${caso.prestamo} (${caso.diasHabilesAtraso} días)`,
          modulo: 'cobranza' as const,
        }))

      return [...coincidenciasCobranza, ...coincidenciasClientes].slice(0, 6)
    }

    const coincidenciasPrestamos = solicitudesPrestamo
      .filter((solicitud) =>
        normalizarTexto(
          `${solicitud.cliente} ${solicitud.producto} ${solicitud.folio} ${solicitud.rfc}`
        ).includes(termino)
      )
      .slice(0, 4)
      .map((solicitud) => ({
        id: `prestamo-${solicitud.id}`,
        tipo: 'Préstamo' as const,
        detalle: `${solicitud.cliente} · ${solicitud.folio}`,
        modulo: 'prestamos' as const,
      }))

    return [...coincidenciasClientes, ...coincidenciasPrestamos].slice(0, 6)
  }, [busqueda, clientes, solicitudesPrestamo, casosCobranza, esCobranza])

  function navegarAResultado(resultado: ResultadoBusqueda) {
    setActivo(resultado.modulo)
    setBusqueda('')
  }

  function manejarEnvioBusqueda(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    if (resultadosBusqueda[0]) {
      navegarAResultado(resultadosBusqueda[0])
      return
    }

    const termino = normalizarTexto(busqueda)
    if (esCobranza) {
      setActivo(/cobranza|cartera|mora|vencid/.test(termino) ? 'cobranza' : 'clientes')
    } else {
      setActivo(/prestamo|credito|solicitud/.test(termino) ? 'prestamos' : 'clientes')
    }
    setBusqueda('')
  }

  const volverVistaPrincipal = () => {
    setActivo(esCobranza ? 'cobranza' : 'inicio')
  }

  const nombreUsuario =
    sesion?.nombre || sesion?.correo?.split('@')[0] || 'Usuario'
  const inicialesUsuario =
    nombreUsuario
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((parte) => parte[0])
      .join('')
      .toUpperCase() || 'U'

  return (
    <div className="sp-fondo">
      <div className="sp-app">

        {/* MENÚ LATERAL */}
        <aside className="sp-sidebar" aria-label="Navegación principal">

          <div className="sp-sidebar__marca" aria-hidden="true">
            B
          </div>

          <nav className="sp-sidebar__nav">

            {!esCobranza && (
              <button
                type="button"
                className={`sp-sidebar__item ${
                  activo === 'inicio' ? 'is-activo' : ''
                }`}
                aria-label="Inicio"
                aria-current={activo === 'inicio' ? 'page' : undefined}
                onClick={() => setActivo('inicio')}
              >
                <LayoutDashboard size={20} />
              </button>
            )}

            {modulosMenu.map(({ id, nombre, icono: Icono }) => (
              <button
                key={id}
                type="button"
                className={`sp-sidebar__item ${
                  activo === id ? 'is-activo' : ''
                }`}
                aria-label={nombre}
                title={nombre}
                aria-current={activo === id ? 'page' : undefined}
                onClick={() => setActivo(id)}
              >
                <Icono size={20} />
              </button>
            ))}

            {onLogout && (
              <button
                type="button"
                className="sp-sidebar__item"
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
                onClick={onLogout}
                style={{ marginTop: 'auto', color: '#ef4444' }}
              >
                <LogOut size={20} />
              </button>
            )}

          </nav>
        </aside>

        {/* CONTENIDO PRINCIPAL */}
        <div className="sp-contenido">

          {/* BARRA SUPERIOR */}
          <header className="sp-topbar">

            <div className="sp-buscar-contenedor">
              <form className="sp-buscar" role="search" onSubmit={manejarEnvioBusqueda}>
                <Search size={16} aria-hidden="true" />
                <label className="sr-only" htmlFor="supervisor-busqueda">
                  {esCobranza
                    ? 'Buscar clientes o casos de cobranza'
                    : 'Buscar clientes o préstamos'}
                </label>
                <input
                  id="supervisor-busqueda"
                  type="search"
                  placeholder={
                    esCobranza
                      ? 'Buscar cliente o caso de cobranza'
                      : 'Buscar cliente o préstamo'
                  }
                  value={busqueda}
                  onChange={(evento) => setBusqueda(evento.target.value)}
                  aria-controls="supervisor-resultados-busqueda"
                  aria-expanded={busqueda.trim().length > 0}
                />
              </form>

              {busqueda.trim() && (
                <div
                  id="supervisor-resultados-busqueda"
                  className="sp-buscar__resultados"
                  role="listbox"
                  aria-label="Resultados de búsqueda"
                >
                  {resultadosBusqueda.length === 0 ? (
                    <p>No hay coincidencias. Presiona Enter para abrir el módulo.</p>
                  ) : (
                    resultadosBusqueda.map((resultado) => (
                      <button
                        key={resultado.id}
                        type="button"
                        role="option"
                        aria-selected="false"
                        onClick={() => navegarAResultado(resultado)}
                      >
                        <strong>{resultado.tipo}</strong>
                        <span>{resultado.detalle}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="sp-topbar__acciones">

              <button
                type="button"
                className="sp-icono-btn"
                aria-label="Mensajes"
              >
                <Mail size={18} />
              </button>

              <div className="sp-notificaciones">
                <button
                  type="button"
                  className="sp-icono-btn sp-icono-btn--alerta"
                  aria-label={`Notificaciones: ${alertas.length}`}
                  aria-expanded={notificacionesAbiertas}
                  aria-controls="supervisor-notificaciones"
                  onClick={() => setNotificacionesAbiertas((abiertas) => !abiertas)}
                >
                  <Bell size={18} />
                  {alertas.length > 0 && (
                    <span className="sp-notificaciones__badge" aria-hidden="true">
                      {alertas.length}
                    </span>
                  )}
                </button>

                {notificacionesAbiertas && (
                  <div
                    id="supervisor-notificaciones"
                    className="sp-notificaciones__panel"
                    role="status"
                  >
                    <div className="sp-notificaciones__cabecera">
                      <strong>Notificaciones</strong>
                      <button
                        type="button"
                        onClick={() => setNotificacionesAbiertas(false)}
                        aria-label="Cerrar notificaciones"
                      >
                        ×
                      </button>
                    </div>
                    {alertas.length === 0 ? (
                      <p className="sp-notificaciones__vacio">
                        No hay alertas pendientes.
                      </p>
                    ) : (
                      <ul className="sp-notificaciones__lista">
                        {alertas.slice(0, 5).map((alerta) => (
                          <li key={alerta.id}>
                            <strong>{alerta.titulo}</strong>
                            <span>{alerta.detalle}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setActivo(alerta.modulo)
                                setNotificacionesAbiertas(false)
                              }}
                            >
                              Abrir módulo
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="sp-usuario">
                <span className="sp-usuario__avatar" aria-hidden="true">
                  {inicialesUsuario}
                </span>

                <span className="sp-usuario__datos">
                  <span className="sp-usuario__nombre">{nombreUsuario}</span>
                  <span className="sp-usuario__correo">
                    {sesion?.correo || 'Correo no disponible'}
                  </span>
                </span>

                <ChevronDown size={16} aria-hidden="true" />
              </div>

              {onLogout && (
                <button
                  type="button"
                  className="sp-icono-btn sp-logout-btn"
                  title="Cerrar sesión"
                  aria-label="Cerrar sesión"
                  onClick={onLogout}
                >
                  <LogOut size={16} />
                  <span>Salir</span>
                </button>
              )}

            </div>
          </header>

          {/* MÓDULO DE PRÉSTAMOS (EXCLUSIVO SUPERVISOR) */}
          {!esCobranza && activo === 'prestamos' ? (
            <ModuloPrestamos
              onVolver={volverVistaPrincipal}
            />

          ) : !esCobranza && activo === 'promociones' ? (

            /* MÓDULO DE PROMOCIONES (EXCLUSIVO SUPERVISOR) */
            <ModuloPromociones
              onVolver={volverVistaPrincipal}
            />

          ) : !esCobranza && activo === 'lealtad' ? (
            <ModuloLealtad
              onVolver={volverVistaPrincipal}
            />

          ) : activo === 'clientes' ? (
            esCobranza ? (
              <div className="sp-clientes-consulta">
                <style>{`
                  .sp-clientes-consulta .mc-edit-button,
                  .sp-clientes-consulta .mc-edit-section {
                    display: none !important;
                  }
                `}</style>
                <div
                  style={{
                    margin: '0 0 12px',
                    padding: '10px 16px',
                    borderRadius: '10px',
                    backgroundColor: '#eff6ff',
                    border: '1px solid #bfdbfe',
                    color: '#1e40af',
                    fontSize: '13px',
                    fontWeight: 600,
                  }}
                >
                  Modo consulta · Área de Cobranza: Expedientes y capacidad de pago en solo lectura.
                </div>
                <ModuloClientes onVolver={volverVistaPrincipal} />
              </div>
            ) : (
              <ModuloClientes
                onVolver={volverVistaPrincipal}
              />
            )

          ) : activo === 'historial' ? (
            <ModuloHistorial
              onVolver={volverVistaPrincipal}
            />

          ) : activo === 'reportes' ? (
            <ModuloReportes
              onVolver={volverVistaPrincipal}
            />

          ) : !esCobranza && activo === 'catalogos' ? (
            <ModuloCatalogos
              onVolver={volverVistaPrincipal}
            />

          ) : !esCobranza && activo === 'productos' ? (
            <ModuloProductos
              onVolver={volverVistaPrincipal}
            />

          ) : activo === 'cobranza' || esCobranza ? (
            /* MÓDULO DE COBRANZA */
            <ModuloCobranza
              onVolver={volverVistaPrincipal}
            />

          ) : activo === 'inicio' ? (

            /* PÁGINA PRINCIPAL */
            <main className="sp-grid">

              {/* RESUMEN */}
              <section
                className="sp-card sp-resumen"
                aria-labelledby="titulo-resumen"
              >
                <div className="sp-card__cabecera">
                  <h2 id="titulo-resumen">
                    Solicitudes de préstamo
                  </h2>

                  <span className="sp-chip">
                    Resumen <ChevronDown size={14} aria-hidden="true" />
                  </span>
                </div>

                {prestamosPendientes.length > 0 ? (
                  <div style={{ padding: '16px 0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '14px', color: '#555' }}>
                        Tienes <strong>{prestamosPendientes.length}</strong> solicitud(es) de préstamo pendientes de revisión o dudosas.
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivo('prestamos')}
                        style={{
                          padding: '6px 14px',
                          background: '#1d4ed8',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '6px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          fontSize: '12px',
                        }}
                      >
                        Revisar bandeja
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {prestamosPendientes.slice(0, 3).map((sol) => (
                        <div
                          key={sol.id}
                          onClick={() => setActivo('prestamos')}
                          style={{
                            padding: '10px 14px',
                            background: '#f8fafc',
                            borderRadius: '8px',
                            border: '1px solid #e2e8f0',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <div>
                            <strong style={{ fontSize: '13px', color: '#1e293b' }}>{sol.cliente}</strong>
                            <div style={{ fontSize: '11px', color: '#64748b' }}>
                              {sol.producto} · {sol.folio}
                            </div>
                          </div>
                          <span style={{ fontWeight: 700, color: '#0f766e', fontSize: '13px' }}>
                            ${Number(sol.montoSolicitado).toLocaleString('es-MX')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="sp-vacio">
                    <HandCoins size={30} />
                    <p>No hay solicitudes pendientes.</p>
                    <small>
                      Cuando el personal de escritorio registre solicitudes de préstamo,
                      aparecerán aquí para tu revisión inmediata.
                    </small>
                  </div>
                )}
              </section>

              {/* PERFIL DEL SUPERVISOR */}
              <section
                className="sp-card sp-perfil"
                aria-label="Perfil del supervisor"
              >
                <div>
                  <span className="sp-perfil__saludo">
                    Bienvenido
                  </span>

                  <h2 className="sp-perfil__nombre">
                    {nombreUsuario}
                  </h2>

                  <span className="sp-perfil__rol">
                    Supervisor general
                  </span>
                  <span className="sp-perfil__correo">
                    {sesion?.correo || 'Correo no disponible'}
                  </span>
                </div>
              </section>

              {/* REPORTES */}
              <section
                className="sp-card sp-reportes"
                aria-labelledby="titulo-reportes"
              >
                <div className="sp-card__cabecera">
                  <h2 id="titulo-reportes">
                    Alertas prioritarias
                  </h2>

                  <span className="sp-chip">
                    {alertas.length} activas
                  </span>
                </div>

                {errorCarga && (
                  <p className="sp-error" role="alert">{errorCarga}</p>
                )}

                {alertas.length === 0 ? (
                  <div className="sp-vacio">
                    <FileBarChart size={30} />
                    <p>No hay alertas prioritarias.</p>
                    <small>
                      Se mostrarán solicitudes pendientes y casos de cobranza con más de 60 días hábiles de atraso.
                    </small>
                  </div>
                ) : (
                  <ul className="sp-alertas__lista">
                    {alertas.slice(0, 6).map((alerta) => (
                      <li key={alerta.id}>
                        <span>
                          <strong>{alerta.titulo}</strong>
                          <small>{alerta.detalle}</small>
                        </span>
                        <button
                          type="button"
                          onClick={() => setActivo(alerta.modulo)}
                        >
                          Revisar
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* ACTIVIDAD */}
              <section
                className="sp-card sp-actividad"
                aria-labelledby="titulo-actividad"
              >
                <div className="sp-card__cabecera">
                  <h2 id="titulo-actividad">
                    Actividad reciente
                  </h2>
                </div>

                {actividadReciente.length === 0 ? (
                  <div className="sp-vacio">
                    <History size={30} />
                    <p>No hay actividad registrada.</p>
                    <small>
                      Cuando el sistema registre préstamos,
                      promociones, movimientos y operaciones,
                      aparecerán aquí.
                    </small>
                  </div>
                ) : (
                  <ul className="sp-actividad__lista">
                    {actividadReciente.slice(0, 6).map((actividad) => (
                      <li key={actividad.id}>
                        <time>{actividad.fecha.split(',')[0]}</time>
                        <div className="sp-actividad__item">
                          <span className="sp-punto" aria-hidden="true" />
                          <span title={`${actividad.titulo}. ${actividad.detalle}`}>
                            <strong>{actividad.titulo}</strong>
                            <small>{actividad.detalle}</small>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* MÓDULOS */}
              <section
                className="sp-card sp-modulos"
                aria-labelledby="titulo-modulos"
              >
                <div className="sp-card__cabecera">
                  <h2 id="titulo-modulos">
                    Módulos
                  </h2>

                  <span className="sp-card__sub">
                    Función principal
                  </span>
                </div>

                <ul className="sp-modulos__lista">
                  {MODULOS.map(
                    ({ id, nombre, descripcion, icono: Icono, pendientes }) => (
                      <li key={id}>
                        <button
                          type="button"
                          className={`sp-modulo ${
                            activo === id ? 'is-activo' : ''
                          }`}
                          onClick={() => setActivo(id)}
                        >
                          <span
                            className="sp-modulo__icono"
                            aria-hidden="true"
                          >
                            <Icono size={20} />
                          </span>

                          <span className="sp-modulo__texto">
                            <strong>{nombre}</strong>
                            <span>{descripcion}</span>
                          </span>

                          {((id === 'prestamos' ? prestamosPendientes.length : pendientes) > 0) && (
                            <span
                              className="sp-modulo__badge"
                              aria-label={`${id === 'prestamos' ? prestamosPendientes.length : pendientes} pendientes`}
                            >
                              {id === 'prestamos' ? prestamosPendientes.length : pendientes}
                            </span>
                          )}
                        </button>
                      </li>
                    )
                  )}
                </ul>
              </section>

            </main>

          ) : (

            /* RESTO DE LOS MÓDULOS */
            <main className="sp-grid">
              <section
                className="sp-card"
                style={{ padding: '2rem' }}
              >
                <h2>
                  {MODULOS.find((m) => m.id === activo)?.nombre}
                </h2>

                <p>
                  {MODULOS.find((m) => m.id === activo)?.descripcion}
                </p>

                <div className="sp-vacio">
                  <p>
                    Este módulo todavía no tiene información registrada.
                  </p>

                  <small>
                    Aquí se mostrarán las funciones y registros
                    correspondientes cuando se desarrolle el módulo.
                  </small>
                </div>

                <button
                  type="button"
                  onClick={() => setActivo('inicio')}
                >
                  Volver al inicio
                </button>
              </section>
            </main>
          )}

        </div>
      </div>
    </div>
  )
}
