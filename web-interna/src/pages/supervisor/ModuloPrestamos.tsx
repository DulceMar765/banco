
import { useState, useMemo, useEffect } from 'react'
import type { CSSProperties } from 'react'
import {
  ArrowLeft,
  Wallet,
  ShieldCheck,
  History,
  ClipboardList,
  HandCoins,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Percent,
} from 'lucide-react'
import './ModuloPrestamos.css'

type NivelRiesgo = 'bajo' | 'medio' | 'alto' | 'no_evaluado'
type EstadoSolicitud = 'PENDIENTE' | 'APROBADO' | 'RECHAZADO'
type Filtro = 'todas' | 'pendientes' | 'aprobadas' | 'rechazadas'

type HistorialPrestamo = {
  folio: string
  producto: string
  monto: number
  saldo?: number | null
  estado: string
  fechaInicio?: string | null
  fechaVencimiento?: string | null
  comportamientoPagos?: string | null
}

type SolicitudPrestamo = {
  id: number
  folio: string
  cliente: string
  rfc: string
  producto: string
  montoSolicitado: number
  plazoMeses: number
  tasaPropuesta: number
  ingresoComprobado: number | null
  gastosDeclarados: number | null
  cuotaEstimada: number | null
  deudasActuales: number | null
  scoreRiesgo: number | null
  nivelRiesgo: NivelRiesgo
  evaluacionRiesgoDisponible: boolean
  verificacionRFC: {
    verificado: boolean
    estado: string
  }
  historialPrestamos: HistorialPrestamo[]
  esDudoso: boolean
  motivoDudoso?: string
  estado: EstadoSolicitud
  motivoDecision?: string
  fechaSolicitud: string
}

const dinero = (cantidad: number) =>
  cantidad.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 0,
  })

function numeroOpcional(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') {
    return null
  }

  const numero = Number(valor)
  return Number.isFinite(numero) ? numero : null
}

function obtenerEstado(estado: string): EstadoSolicitud {
  if (estado === 'APPROVED') return 'APROBADO'
  if (estado === 'REJECTED') return 'RECHAZADO'
  return 'PENDIENTE'
}

function obtenerSesionSupervisor(): number | null {
  try {
    const sesion = localStorage.getItem('banuat_sesion')

    if (!sesion) return null

    const usuario = JSON.parse(sesion)
    const employeeId = Number(usuario.employeeId)

    return Number.isInteger(employeeId) && employeeId > 0
      ? employeeId
      : null
  } catch {
    return null
  }
}

export function formatearFecha(fecha?: string | null) {
  if (!fecha) return 'No disponible'

  const valor = new Date(fecha)

  if (Number.isNaN(valor.getTime())) return 'No disponible'

  return valor.toLocaleDateString('es-MX')
}

export default function ModuloPrestamos({
  onVolver,
}: {
  onVolver: () => void
}) {
  const [solicitudes, setSolicitudes] = useState<SolicitudPrestamo[]>([])
  const [seleccionadaId, setSeleccionadaId] = useState<number | null>(null)
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [tasaEditada, setTasaEditada] = useState<number>(18)
  const [motivoDecision, setMotivoDecision] = useState('')
  const [mensajeResultado, setMensajeResultado] = useState<{
    tipo: 'aprobado' | 'rechazado'
    texto: string
  } | null>(null)
  const [errorValidacion, setErrorValidacion] = useState('')
  const [cargando, setCargando] = useState(true)
  const [procesando, setProcesando] = useState(false)
  const [errorCarga, setErrorCarga] = useState('')

  // Cargar solicitudes reales desde el backend.
  useEffect(() => {
    const controlador = new AbortController()

    async function cargarSolicitudes() {
      setCargando(true)
      setErrorCarga('')

      try {
        const respuesta = await fetch(
          'http://localhost:3001/api/prestamos/solicitudes',
          { signal: controlador.signal }
        )

        if (!respuesta.ok) {
          throw new Error('No fue posible obtener las solicitudes del servidor.')
        }

        const data = await respuesta.json()

        if (!Array.isArray(data)) {
          throw new Error('El servidor devolvió un formato de solicitudes inválido.')
        }

        const mapeadas: SolicitudPrestamo[] = data.map((d: any, index: number) => {
          const montoSolicitado = numeroOpcional(d.montoSolicitado) ?? 0
          const plazoMeses = numeroOpcional(d.plazoMeses) ?? 0
          const tasaPropuesta = numeroOpcional(d.tasaPropuesta) ?? 0

          const ingreso = numeroOpcional(d.ingresosComprobados)
          const gastos = numeroOpcional(d.gastosDeclarados)
          const deudas = numeroOpcional(d.deudasActuales)

          // La cuota es únicamente una estimación matemática.
          // No representa una evaluación crediticia.
          const cuota =
            plazoMeses > 0
              ? numeroOpcional(d.cuotaEstimada) ??
                Math.round(
                  (montoSolicitado *
                    (1 + tasaPropuesta / 100)) /
                    plazoMeses
                )
              : null

          const historial: HistorialPrestamo[] = Array.isArray(
            d.historialPrestamos
          )
            ? d.historialPrestamos.map((p: any) => ({
                folio: String(p.folio ?? 'Sin folio'),
                producto: String(p.producto ?? 'Producto financiero'),
                monto: numeroOpcional(p.monto) ?? 0,
                saldo: numeroOpcional(p.saldo),
                estado: String(p.estado ?? 'Sin estado'),
                fechaInicio: p.fechaInicio ?? null,
                fechaVencimiento: p.fechaVencimiento ?? null,
                comportamientoPagos: p.comportamientoPagos ?? null,
              }))
            : []

          const evaluacionDisponible =
            d.evaluacionRiesgoDisponible === true

          const nivelRecibido = String(d.nivelRiesgo ?? '').toLowerCase()

          const nivelRiesgo: NivelRiesgo = evaluacionDisponible
            ? nivelRecibido === 'bajo' ||
              nivelRecibido === 'medio' ||
              nivelRecibido === 'alto'
              ? nivelRecibido
              : 'no_evaluado'
            : 'no_evaluado'

          return {
            id: Number(d.id) || index + 1,
            folio: String(
              d.folio ??
                `SOL-${String(d.id ?? index + 1).padStart(3, '0')}`
            ),
            cliente: String(d.cliente ?? 'Socio solicitante'),
            rfc: String(d.rfc ?? ''),
            producto: String(d.producto ?? 'Préstamo'),
            montoSolicitado,
            plazoMeses,
            tasaPropuesta,
            ingresoComprobado: ingreso,
            gastosDeclarados: gastos,
            cuotaEstimada: cuota,
            deudasActuales: deudas,
            scoreRiesgo: evaluacionDisponible
              ? numeroOpcional(d.scoreRiesgo)
              : null,
            nivelRiesgo,
            evaluacionRiesgoDisponible: evaluacionDisponible,
            verificacionRFC: {
              verificado: d.verificacionRFC?.verificado === true,
              estado: String(
                d.verificacionRFC?.estado ?? 'NO_VERIFICADO'
              ),
            },
            historialPrestamos: historial,
            esDudoso: Boolean(d.esDudoso),
            motivoDudoso: d.motivoDudoso,
            estado: obtenerEstado(String(d.estado ?? '')),
            motivoDecision: d.motivoDecision ?? d.comentarioDecision,
            fechaSolicitud: String(
              d.fechaSolicitud ?? d.createdAt ?? ''
            ),
          }
        })

        setSolicitudes(mapeadas)

        if (mapeadas.length > 0) {
          setSeleccionadaId(mapeadas[0].id)
          setTasaEditada(mapeadas[0].tasaPropuesta)
        } else {
          setSeleccionadaId(null)
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return
        }

        console.error('Error al cargar solicitudes:', error)

        setErrorCarga(
          error instanceof Error
            ? error.message
            : 'Ocurrió un error al cargar las solicitudes.'
        )
      } finally {
        if (!controlador.signal.aborted) {
          setCargando(false)
        }
      }
    }

    cargarSolicitudes()

    return () => controlador.abort()
  }, [])

  const solicitudesFiltradas = useMemo(() => {
    return solicitudes.filter((solicitud) => {
      if (filtro === 'pendientes') {
        return solicitud.estado === 'PENDIENTE'
      }

      if (filtro === 'aprobadas') {
        return solicitud.estado === 'APROBADO'
      }

      if (filtro === 'rechazadas') {
        return solicitud.estado === 'RECHAZADO'
      }

      return true
    })
  }, [solicitudes, filtro])

  const seleccionada = useMemo(
    () =>
      solicitudes.find((s) => s.id === seleccionadaId) ??
      solicitudesFiltradas[0] ??
      null,
    [solicitudes, solicitudesFiltradas, seleccionadaId]
  )

  const pendientesCount = useMemo(
    () =>
      solicitudes.filter((s) => s.estado === 'PENDIENTE').length,
    [solicitudes]
  )

  function seleccionarSolicitud(solicitud: SolicitudPrestamo) {
    setSeleccionadaId(solicitud.id)
    setTasaEditada(solicitud.tasaPropuesta)
    setMotivoDecision('')
    setErrorValidacion('')
    setMensajeResultado(null)
  }

  // La interfaz solo cambia cuando el backend confirma la decisión.
  async function handleDecision(accion: 'APROBAR' | 'RECHAZAR') {
    if (!seleccionada || procesando) return

    setErrorValidacion('')
    setMensajeResultado(null)

    if (!motivoDecision.trim()) {
      setErrorValidacion(
        'La justificación o motivo de la decisión es obligatorio.'
      )
      return
    }

    if (tasaEditada < 5 || tasaEditada > 50) {
      setErrorValidacion('La tasa debe estar entre 5% y 50%.')
      return
    }

    const supervisorId = obtenerSesionSupervisor()

    if (!supervisorId) {
      setErrorValidacion(
        'No se pudo identificar al supervisor de la sesión. Cierra sesión e ingresa nuevamente.'
      )
      return
    }

    setProcesando(true)

    try {
      const respuesta = await fetch(
        `http://localhost:3001/api/prestamos/${seleccionada.id}/autorizar`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            aprobada: accion === 'APROBAR',
            motivo: motivoDecision.trim(),
            supervisorId: String(supervisorId),
            tasaPropuesta: tasaEditada,
          }),
        }
      )

      const resultado = await respuesta.json().catch(() => null)

      if (!respuesta.ok) {
        throw new Error(
          resultado?.error ??
            resultado?.mensaje ??
            'El servidor no pudo registrar la decisión.'
        )
      }

      const nuevoEstado: EstadoSolicitud =
        accion === 'APROBAR' ? 'APROBADO' : 'RECHAZADO'

      setSolicitudes((anteriores) =>
        anteriores.map((solicitud) =>
          solicitud.id === seleccionada.id
            ? {
                ...solicitud,
                estado: nuevoEstado,
                motivoDecision: motivoDecision.trim(),
                tasaPropuesta: tasaEditada,
              }
            : solicitud
        )
      )

      setMensajeResultado({
        tipo: accion === 'APROBAR' ? 'aprobado' : 'rechazado',
        texto:
          accion === 'APROBAR'
            ? `La solicitud ${seleccionada.folio} fue autorizada por el supervisor.`
            : `La solicitud ${seleccionada.folio} fue rechazada por el supervisor.`,
      })

      setMotivoDecision('')
    } catch (error) {
      console.error('Error al registrar el dictamen:', error)

      setErrorValidacion(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar la decisión. Intenta nuevamente.'
      )
    } finally {
      setProcesando(false)
    }
  }

  // Solo se calcula el remanente cuando existen todos los datos necesarios.
  const capacidadDisponible =
    seleccionada &&
    seleccionada.ingresoComprobado !== null &&
    seleccionada.gastosDeclarados !== null &&
    seleccionada.deudasActuales !== null &&
    seleccionada.cuotaEstimada !== null

  const ingresoNeto = capacidadDisponible
    ? seleccionada.ingresoComprobado! -
      seleccionada.gastosDeclarados! -
      seleccionada.deudasActuales! -
      seleccionada.cuotaEstimada!
    : null

  const porcentajeCapacidad =
    capacidadDisponible &&
    seleccionada.ingresoComprobado! > 0
      ? Math.min(
          100,
          Math.round(
            ((seleccionada.gastosDeclarados! +
              seleccionada.deudasActuales! +
              seleccionada.cuotaEstimada!) /
              seleccionada.ingresoComprobado!) *
              100
          )
        )
      : null

  return (
    <main className="mp">
      <header className="mp-encabezado">
        <button
          type="button"
          className="mp-volver"
          onClick={onVolver}
          aria-label="Volver al panel"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Panel
        </button>

        <div>
          <h1>Gestión de préstamos</h1>
          <p>
            Revisión, evaluación y autorización de solicitudes de préstamos de socios.
          </p>
        </div>

        <span className="mp-contador">
          <strong>{pendientesCount}</strong> pendientes
        </span>
      </header>

      <div className="mp-layout">
        <section
          className="mp-card mp-lista"
          aria-labelledby="titulo-solicitudes"
        >
          <div className="mp-lista__cabecera">
            <h2 id="titulo-solicitudes">Solicitudes</h2>
          </div>

          <div className="mp-filtros" role="tablist">
            {(
              ['todas', 'pendientes', 'aprobadas', 'rechazadas'] as Filtro[]
            ).map((f) => (
              <button
                key={f}
                type="button"
                className={filtro === f ? 'is-activo' : ''}
                onClick={() => setFiltro(f)}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>

          {cargando ? (
            <div className="mp-vacio">
              <ClipboardList size={32} />
              <p>Cargando solicitudes...</p>
            </div>
          ) : errorCarga ? (
            <div className="mp-vacio" role="alert">
              <AlertTriangle size={32} />
              <p>{errorCarga}</p>
            </div>
          ) : solicitudesFiltradas.length === 0 ? (
            <div className="mp-vacio">
              <ClipboardList size={32} />
              <p>No hay solicitudes para este filtro.</p>
            </div>
          ) : (
            <div className="mp-lista__items">
              {solicitudesFiltradas.map((s) => {
                const esActivo = s.id === seleccionada?.id

                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`mp-item ${esActivo ? 'is-activo' : ''}`}
                    onClick={() => seleccionarSolicitud(s)}
                  >
                    <div className="mp-item__fila">
                      <span className="mp-item__folio">{s.folio}</span>

                      <span
                        className={`mp-nivel mp-nivel--${s.nivelRiesgo}`}
                      >
                        {s.evaluacionRiesgoDisponible
                          ? `Riesgo ${s.nivelRiesgo}`
                          : 'Sin evaluación'}
                      </span>
                    </div>

                    <div className="mp-item__cliente">{s.cliente}</div>

                    <div className="mp-item__meta">
                      <strong>{dinero(s.montoSolicitado)}</strong>

                      <span
                        className={`mp-estado mp-estado--${
                          s.estado === 'APROBADO'
                            ? 'aprobado'
                            : s.estado === 'RECHAZADO'
                              ? 'rechazado'
                              : 'vigente'
                        }`}
                      >
                        {s.estado}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {!seleccionada ? (
          <section className="mp-detalle">
            <div
              className="mp-card"
              style={{ padding: '3rem', textAlign: 'center' }}
            >
              <ClipboardList size={32} />
              <p style={{ marginTop: '0.75rem', color: '#6b7280' }}>
                No hay solicitudes para mostrar.
              </p>
            </div>
          </section>
        ) : (
          <section className="mp-detalle">
            <article className="mp-card mp-cliente">
              <div>
                <span className="mp-etiqueta">
                  {seleccionada.producto} • Folio {seleccionada.folio}
                </span>

                <h2>{seleccionada.cliente}</h2>

                <p className="mp-cliente__datos">
                  Monto:{' '}
                  <strong>{dinero(seleccionada.montoSolicitado)}</strong>
                  {' '}• Plazo: {seleccionada.plazoMeses} meses • Tasa:{' '}
                  {seleccionada.tasaPropuesta}% anual
                </p>
              </div>

              {seleccionada.esDudoso &&
                seleccionada.estado === 'PENDIENTE' && (
                  <div className="mp-alerta" role="alert">
                    <AlertTriangle size={18} aria-hidden="true" />
                    <div>
                      <strong>Atención - Revisión especial</strong>
                      <p>
                        {seleccionada.motivoDudoso ??
                          'Esta solicitud requiere revisión del supervisor.'}
                      </p>
                    </div>
                  </div>
                )}
            </article>

            <div className="mp-grid">
              <article
                className="mp-card"
                aria-labelledby="titulo-capacidad"
              >
                <h3 id="titulo-capacidad" className="mp-titulo">
                  <Wallet size={16} aria-hidden="true" />
                  Capacidad de pago
                </h3>

                <dl className="mp-datos">
                  <div>
                    <dt>Ingresos comprobados</dt>
                    <dd className="is-verde">
                      {seleccionada.ingresoComprobado !== null
                        ? dinero(seleccionada.ingresoComprobado)
                        : 'Sin información registrada'}
                    </dd>
                  </div>

                  <div>
                    <dt>Gastos mensuales declarados</dt>
                    <dd className="is-rojo">
                      {seleccionada.gastosDeclarados !== null
                        ? `-${dinero(seleccionada.gastosDeclarados)}`
                        : 'Sin información registrada'}
                    </dd>
                  </div>

                  <div>
                    <dt>Otras deudas registradas</dt>
                    <dd className="is-rojo">
                      {seleccionada.deudasActuales !== null
                        ? `-${dinero(seleccionada.deudasActuales)}`
                        : 'Sin información registrada'}
                    </dd>
                  </div>

                  <div>
                    <dt>Cuota mensual estimada</dt>
                    <dd>
                      {seleccionada.cuotaEstimada !== null
                        ? dinero(seleccionada.cuotaEstimada)
                        : 'No disponible'}
                    </dd>
                  </div>

                  <div>
                    <dt>Remanente libre disponible</dt>
                    <dd
                      className={
                        ingresoNeto === null
                          ? ''
                          : ingresoNeto > 0
                            ? 'is-verde'
                            : 'is-rojo'
                      }
                    >
                      {ingresoNeto !== null
                        ? dinero(ingresoNeto)
                        : 'No se puede calcular'}
                    </dd>
                  </div>
                </dl>

                {porcentajeCapacidad !== null ? (
                  <div className="mp-barra">
                    <div className="mp-barra__texto">
                      <span>Compromiso de ingresos</span>
                      <strong>{porcentajeCapacidad}%</strong>
                    </div>

                    <div className="mp-barra__pista">
                      <span
                        className={`mp-barra__relleno ${
                          porcentajeCapacidad > 70
                            ? 'mp-barra__relleno--alto'
                            : porcentajeCapacidad > 40
                              ? 'mp-barra__relleno--medio'
                              : 'mp-barra__relleno--bajo'
                        }`}
                        style={{
                          width: `${porcentajeCapacidad}%`,
                        }}
                      />

                      <span
                        className="mp-barra__limite"
                        style={{ left: '40%' }}
                        title="Umbral de referencia: 40%"
                      />
                    </div>

                    <small>
                      Porcentaje calculado con los ingresos, gastos, deudas y
                      cuota disponibles.
                    </small>
                  </div>
                ) : (
                  <div className="mp-vacio">
                    <p>
                      No es posible calcular el compromiso de ingresos porque
                      faltan datos financieros registrados.
                    </p>
                  </div>
                )}
              </article>

              <article
                className="mp-card"
                aria-labelledby="titulo-riesgo"
              >
                <h3 id="titulo-riesgo" className="mp-titulo">
                  <ShieldCheck size={16} aria-hidden="true" />
                  Riesgo de impago
                </h3>

                {seleccionada.evaluacionRiesgoDisponible &&
                seleccionada.scoreRiesgo !== null ? (
                  <div className="mp-riesgo">
                    <div
                      className={`mp-medidor ${
                        seleccionada.nivelRiesgo === 'bajo'
                          ? 'mp-medidor--bajo'
                          : seleccionada.nivelRiesgo === 'alto'
                            ? 'mp-medidor--alto'
                            : ''
                      }`}
                      style={
                        {
                          '--valor': `${seleccionada.scoreRiesgo}%`,
                        } as CSSProperties
                      }
                    >
                      <div className="mp-medidor__centro">
                        <strong>{seleccionada.scoreRiesgo}</strong>
                        <span>Puntaje</span>
                      </div>
                    </div>

                    <div className="mp-riesgo__info">
                      <span
                        className={`mp-nivel mp-nivel--${seleccionada.nivelRiesgo}`}
                      >
                        Nivel {seleccionada.nivelRiesgo.toUpperCase()}
                      </span>

                      <p>
                        Evaluación registrada:{' '}
                        <strong>
                          {seleccionada.scoreRiesgo}/100
                        </strong>
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="mp-vacio">
                    <ShieldCheck size={28} />
                    <p>
                      <strong>Evaluación no disponible</strong>
                    </p>
                    <p>
                      No existe un puntaje de riesgo registrado para esta
                      solicitud. No se asignará una calificación automática.
                    </p>
                  </div>
                )}

                <div className="mp-rfc">
                  <div>
                    <span className="mp-etiqueta">
                      RFC del solicitante
                    </span>

                    <span className="mp-rfc__valor">
                      {seleccionada.rfc || 'No registrado'}
                    </span>
                  </div>

                  {seleccionada.verificacionRFC.verificado ? (
                    <span className="mp-rfc__ok">
                      <CheckCircle2 size={16} aria-hidden="true" />
                      Verificación confirmada
                    </span>
                  ) : (
                    <span className="mp-nivel mp-nivel--no-evaluado">
                      <AlertTriangle size={14} aria-hidden="true" />
                      No verificado
                    </span>
                  )}
                </div>
              </article>
            </div>

            <article
              className="mp-card"
              aria-labelledby="titulo-historial"
            >
              <h3 id="titulo-historial" className="mp-titulo">
                <History size={16} aria-hidden="true" />
                Historial de préstamos y cumplimiento
              </h3>

              {seleccionada.historialPrestamos.length === 0 ? (
                <div className="mp-vacio">
                  <History size={30} />
                  <p>
                    <strong>Sin historial crediticio registrado</strong>
                  </p>
                  <p>
                    No se encontraron préstamos anteriores asociados a este
                    cliente.
                  </p>
                </div>
              ) : (
                <div className="mp-tabla-envoltura">
                  <table className="mp-tabla">
                    <thead>
                      <tr>
                        <th>Folio</th>
                        <th>Tipo</th>
                        <th>Monto</th>
                        <th>Comportamiento de pagos</th>
                        <th>Estado</th>
                      </tr>
                    </thead>

                    <tbody>
                      {seleccionada.historialPrestamos.map(
                        (prestamo, index) => (
                          <tr key={`${prestamo.folio}-${index}`}>
                            <td>{prestamo.folio}</td>
                            <td>{prestamo.producto}</td>
                            <td>{dinero(prestamo.monto)}</td>
                            <td>
                              {prestamo.comportamientoPagos ??
                                'Sin información de pagos'}
                            </td>
                            <td>
                              <span className="mp-estado mp-estado--aprobado">
                                {prestamo.estado}
                              </span>
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </article>

            <article
              className="mp-card mp-decision"
              aria-labelledby="titulo-decision"
            >
              <h3 id="titulo-decision" className="mp-titulo">
                <HandCoins size={16} aria-hidden="true" />
                Resolución y Dictamen del Supervisor
              </h3>

              {seleccionada.estado === 'PENDIENTE' ? (
                <>
                  <div className="mp-decision__campos">
                    <div className="mp-campo">
                      <label htmlFor="tasa-ajuste">
                        Tasa de interés propuesta anual (%)
                      </label>

                      <div className="mp-tasa">
                        <input
                          id="tasa-ajuste"
                          type="number"
                          step="0.5"
                          min="5"
                          max="50"
                          value={tasaEditada}
                          onChange={(e) =>
                            setTasaEditada(Number(e.target.value))
                          }
                        />
                        <Percent size={16} aria-hidden="true" />
                      </div>

                      <input
                        type="range"
                        min="8"
                        max="35"
                        step="0.5"
                        value={Math.min(35, Math.max(8, tasaEditada))}
                        onChange={(e) =>
                          setTasaEditada(Number(e.target.value))
                        }
                        aria-label="Ajustar tasa con deslizador"
                      />

                      <small>
                        Rango de referencia para el supervisor: 8% a 35%.
                      </small>
                    </div>

                    <div className="mp-campo mp-campo--motivo">
                      <label htmlFor="motivo-decision">
                        Motivo / Justificación obligatoria del dictamen *
                      </label>

                      <textarea
                        id="motivo-decision"
                        placeholder="Indica el motivo detallado de autorización o rechazo para auditoría..."
                        value={motivoDecision}
                        onChange={(e) =>
                          setMotivoDecision(e.target.value)
                        }
                        disabled={procesando}
                      />

                      <small>
                        La justificación se envía al servidor para su registro.
                      </small>
                    </div>
                  </div>

                  {errorValidacion && (
                    <div className="mp-error" role="alert">
                      {errorValidacion}
                    </div>
                  )}

                  <div className="mp-acciones">
                    <button
                      type="button"
                      className="mp-btn mp-btn--rechazar"
                      onClick={() => handleDecision('RECHAZAR')}
                      disabled={procesando}
                    >
                      <XCircle size={16} aria-hidden="true" />
                      {procesando ? 'Procesando...' : 'Rechazar préstamo'}
                    </button>

                    <button
                      type="button"
                      className="mp-btn mp-btn--aprobar"
                      onClick={() => handleDecision('APROBAR')}
                      disabled={procesando}
                    >
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {procesando ? 'Procesando...' : 'Autorizar préstamo'}
                    </button>
                  </div>
                </>
              ) : (
                <div
                  className={`mp-resultado mp-resultado--${
                    seleccionada.estado === 'APROBADO'
                      ? 'aprobado'
                      : 'rechazado'
                  }`}
                >
                  {seleccionada.estado === 'APROBADO' ? (
                    <CheckCircle2 size={20} aria-hidden="true" />
                  ) : (
                    <XCircle size={20} aria-hidden="true" />
                  )}

                  <div>
                    <strong>
                      Dictamen emitido: Solicitud {seleccionada.estado}
                    </strong>

                    {seleccionada.motivoDecision && (
                      <p
                        style={{
                          margin: '0.25rem 0 0',
                          fontWeight: 'normal',
                          opacity: 0.9,
                        }}
                      >
                        Justificación: "{seleccionada.motivoDecision}"
                      </p>
                    )}

                    {seleccionada.estado === 'APROBADO' && (
                      <p
                        style={{
                          margin: '0.4rem 0 0',
                          color: '#b45309',
                          fontWeight: 600,
                        }}
                      >
                        Autorizado - Pendiente de desembolso. La aprobación
                        no significa que el dinero ya haya sido entregado.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {mensajeResultado && (
                <div
                  className={`mp-resultado mp-resultado--${mensajeResultado.tipo}`}
                  style={{ marginTop: '1rem' }}
                  role="status"
                >
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <span>{mensajeResultado.texto}</span>
                </div>
              )}
            </article>
          </section>
        )}
      </div>
    </main>
  )
}

