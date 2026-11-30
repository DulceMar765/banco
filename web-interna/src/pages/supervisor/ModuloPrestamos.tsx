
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
import { getApiUrl } from '../../services/auth'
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

type DesglosePrestamo = {
  cuotaMensualEstimada: number
  tasaAnualPct: number
  capitalTotal: number
  capitalPrimeraCuota: number
  interesesPrimeraCuota: number
  interesesTotales: number
}

type RendimientoAhorro = {
  cuentasActivas: number
  saldoTotal: number
  tasaAnualPromedio: number | null
  rendimientoMensualEstimado: number | null
}

type SolicitudPrestamo = {
  id: string
  rawId?: string
  origen?: 'PRESTAMO' | 'PRODUCTO'
  tipoProducto?: string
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
  desglosePrestamo: DesglosePrestamo | null
  rendimientoAhorro: RendimientoAhorro | null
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
  tasaAutorizadaPct?: number
  estadoDesembolso?: string | null
  fechaAplicacionContable?: string | null
  fechaSolicitud: string
}

const dinero = (cantidad: number) =>
  cantidad.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 0,
  })

const dineroDetallado = (cantidad: number) =>
  cantidad.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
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
  const [seleccionadaId, setSeleccionadaId] = useState<string | null>(null)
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
          getApiUrl('/api/prestamos/solicitudes?incluirProductos=true'),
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
          const tasaPropuesta =
            numeroOpcional(d.tasaPropuestaPct) ??
            (numeroOpcional(d.tasaPropuesta) ?? 0) * 100

          const ingreso = numeroOpcional(d.ingresosComprobados)
          const gastos = numeroOpcional(d.gastosDeclarados)
          const deudas = numeroOpcional(d.deudasActuales)
          const desglosePrestamo = d.desglosePrestamo
            ? {
                cuotaMensualEstimada:
                  numeroOpcional(
                    d.desglosePrestamo.cuotaMensualEstimada
                  ) ?? 0,
                tasaAnualPct:
                  numeroOpcional(d.desglosePrestamo.tasaAnualPct) ??
                  tasaPropuesta,
                capitalTotal:
                  numeroOpcional(d.desglosePrestamo.capitalTotal) ??
                  montoSolicitado,
                capitalPrimeraCuota:
                  numeroOpcional(
                    d.desglosePrestamo.capitalPrimeraCuota
                  ) ?? 0,
                interesesPrimeraCuota:
                  numeroOpcional(
                    d.desglosePrestamo.interesesPrimeraCuota
                  ) ?? 0,
                interesesTotales:
                  numeroOpcional(d.desglosePrestamo.interesesTotales) ?? 0,
              }
            : null
          const rendimientoAhorro = d.rendimientoAhorro
            ? {
                cuentasActivas:
                  numeroOpcional(d.rendimientoAhorro.cuentasActivas) ?? 0,
                saldoTotal:
                  numeroOpcional(d.rendimientoAhorro.saldoTotal) ?? 0,
                tasaAnualPromedio: numeroOpcional(
                  d.rendimientoAhorro.tasaAnualPromedio
                ),
                rendimientoMensualEstimado: numeroOpcional(
                  d.rendimientoAhorro.rendimientoMensualEstimado
                ),
              }
            : null

          const cuota =
            numeroOpcional(d.cuotaEstimada) ??
            desglosePrestamo?.cuotaMensualEstimada ??
            null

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
            id: String(d.id ?? index + 1),
            rawId: d.rawId ? String(d.rawId) : String(d.id ?? index + 1),
            origen: d.origen === 'PRODUCTO' ? 'PRODUCTO' : 'PRESTAMO',
            tipoProducto: String(d.tipoProducto ?? 'LOAN'),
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
            desglosePrestamo,
            rendimientoAhorro,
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

    const esSolicitudProducto = seleccionada.origen === 'PRODUCTO'

    if (
      !esSolicitudProducto &&
      accion === 'APROBAR' &&
      (!Number.isFinite(tasaEditada) ||
        tasaEditada < 5 ||
        tasaEditada > 50)
    ) {
      setErrorValidacion('La tasa debe estar entre 5% y 50%.')
      return
    }

    setProcesando(true)

    try {
      const endpointDecision = esSolicitudProducto
        ? getApiUrl(
            `/api/prestamos/solicitudes-producto/${encodeURIComponent(
              seleccionada.rawId ?? seleccionada.id
            )}/resolver`
          )
        : getApiUrl(`/api/prestamos/${encodeURIComponent(seleccionada.id)}/autorizar`)

      const payloadDecision = esSolicitudProducto
        ? {
            aprobada: accion === 'APROBAR',
            motivo: motivoDecision.trim(),
          }
        : {
            aprobada: accion === 'APROBAR',
            motivo: motivoDecision.trim(),
            tasaPropuesta: tasaEditada,
          }

      const respuesta = await fetch(endpointDecision, {
        method: esSolicitudProducto ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payloadDecision),
      })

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
                tasaAutorizadaPct:
                  numeroOpcional(resultado?.tasaAutorizadaPct) ??
                  tasaEditada,
                estadoDesembolso:
                  resultado?.estadoDesembolso ?? null,
                fechaAplicacionContable:
                  resultado?.fechaAplicacionContable ?? null,
              }
            : solicitud
        )
      )

      setMensajeResultado({
        tipo: accion === 'APROBAR' ? 'aprobado' : 'rechazado',
        texto:
          accion === 'APROBAR'
            ? `${resultado?.estadoDesembolso ?? 'Solicitud autorizada'}: ${seleccionada.folio}.`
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
                  {seleccionada.tasaAutorizadaPct ??
                    seleccionada.tasaPropuesta}% anual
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

              <article
                className="mp-card"
                aria-labelledby="titulo-desglose"
              >
                <h3 id="titulo-desglose" className="mp-titulo">
                  <HandCoins size={16} aria-hidden="true" />
                  Desglose informativo para el socio
                </h3>

                {seleccionada.desglosePrestamo ? (
                  <>
                    <dl className="mp-datos">
                      <div>
                        <dt>Cuota mensual estimada</dt>
                        <dd>
                          {dineroDetallado(
                            seleccionada.desglosePrestamo
                              .cuotaMensualEstimada
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Capital total solicitado</dt>
                        <dd>
                          {dineroDetallado(
                            seleccionada.desglosePrestamo.capitalTotal
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Capital de la primera cuota</dt>
                        <dd>
                          {dineroDetallado(
                            seleccionada.desglosePrestamo
                              .capitalPrimeraCuota
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Interés de la primera cuota</dt>
                        <dd>
                          {dineroDetallado(
                            seleccionada.desglosePrestamo
                              .interesesPrimeraCuota
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Intereses totales estimados</dt>
                        <dd>
                          {dineroDetallado(
                            seleccionada.desglosePrestamo.interesesTotales
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Tasa usada en la estimación</dt>
                        <dd>
                          {seleccionada.desglosePrestamo.tasaAnualPct.toFixed(
                            2
                          )}
                          % anual
                        </dd>
                      </div>
                    </dl>
                    <small className="mp-nota">
                      Estimación calculada por el servidor con el monto, plazo
                      y tasa de la solicitud. No constituye un contrato ni un
                      desembolso.
                    </small>
                  </>
                ) : (
                  <div className="mp-vacio">
                    No hay datos suficientes para estimar la cuota.
                  </div>
                )}
              </article>

              <article
                className="mp-card"
                aria-labelledby="titulo-ahorro-paralelo"
              >
                <h3 id="titulo-ahorro-paralelo" className="mp-titulo">
                  <Wallet size={16} aria-hidden="true" />
                  Rendimiento paralelo en ahorro
                </h3>

                {seleccionada.rendimientoAhorro &&
                seleccionada.rendimientoAhorro.cuentasActivas > 0 ? (
                  <>
                    <dl className="mp-datos">
                      <div>
                        <dt>Saldo en cuentas de ahorro activas</dt>
                        <dd>
                          {dineroDetallado(
                            seleccionada.rendimientoAhorro.saldoTotal
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Tasa anual promedio ponderada</dt>
                        <dd>
                          {seleccionada.rendimientoAhorro.tasaAnualPromedio !==
                          null
                            ? `${seleccionada.rendimientoAhorro.tasaAnualPromedio.toFixed(2)}%`
                            : 'No disponible'}
                        </dd>
                      </div>
                      <div>
                        <dt>Rendimiento mensual estimado</dt>
                        <dd className="is-verde">
                          {seleccionada.rendimientoAhorro
                            .rendimientoMensualEstimado !== null
                            ? dineroDetallado(
                                seleccionada.rendimientoAhorro
                                  .rendimientoMensualEstimado
                              )
                            : 'Tasa no registrada'}
                        </dd>
                      </div>
                    </dl>
                    <small className="mp-nota">
                      Proyección basada en los saldos y tasas de las cuentas
                      activas del socio; no representa intereses ya abonados.
                    </small>
                  </>
                ) : (
                  <div className="mp-vacio">
                    El socio no tiene cuentas de ahorro activas registradas.
                  </div>
                )}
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
                    {seleccionada.origen !== 'PRODUCTO' && (
                      <div className="mp-campo">
                        <label htmlFor="tasa-ajuste">
                          Tasa anual a autorizar (%)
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
                          Tasa validada por el servidor entre 5% y 50%. Si se
                          ajusta, el valor original de la solicitud no se
                          sobrescribe.
                        </small>
                        {tasaEditada !== seleccionada.tasaPropuesta && (
                          <small className="mp-nota">
                            El desglose informativo sigue calculado con la tasa
                            original solicitada; el ajuste quedará documentado
                            en el dictamen.
                          </small>
                        )}
                      </div>
                    )}

                    <div className="mp-campo mp-campo--motivo">
                      <label htmlFor="motivo-decision">
                        Motivo / Justificación obligatoria del dictamen *
                      </label>

                      <textarea
                        id="motivo-decision"
                        maxLength={700}
                        placeholder="Indica el motivo y, si aplica, las condiciones autorizadas. Quedarán registradas en la aprobación..."
                        value={motivoDecision}
                        onChange={(e) =>
                          setMotivoDecision(e.target.value)
                        }
                        disabled={procesando}
                      />

                      <small>
                        El comentario se registra en la aprobación y en la
                        auditoría automática del trigger.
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
                      {procesando
                        ? 'Procesando...'
                        : seleccionada.origen === 'PRODUCTO'
                          ? 'Rechazar solicitud'
                          : 'Rechazar préstamo'}
                    </button>

                    <button
                      type="button"
                      className="mp-btn mp-btn--aprobar"
                      onClick={() => handleDecision('APROBAR')}
                      disabled={procesando}
                    >
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {procesando
                        ? 'Procesando...'
                        : seleccionada.origen === 'PRODUCTO'
                          ? 'Autorizar solicitud'
                          : 'Autorizar préstamo'}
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
                      {seleccionada.estado === 'APROBADO'
                        ? seleccionada.estadoDesembolso ??
                          (seleccionada.origen === 'PRODUCTO'
                            ? 'Solicitud aprobada'
                            : 'Autorizado - Pendiente de Desembolso')
                        : `Dictamen emitido: Solicitud ${seleccionada.estado}`}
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

                    {seleccionada.estado === 'APROBADO' &&
                      seleccionada.origen !== 'PRODUCTO' && (
                      <>
                        <p
                          style={{
                            margin: '0.4rem 0 0',
                            color: '#b45309',
                            fontWeight: 600,
                          }}
                        >
                          El desembolso físico sigue deshabilitado; la
                          autorización no significa que el dinero ya fue
                          entregado.
                        </p>
                        {seleccionada.fechaAplicacionContable && (
                          <p style={{ margin: '0.25rem 0 0' }}>
                            Fecha contable prevista:{' '}
                            {seleccionada.fechaAplicacionContable}
                          </p>
                        )}
                      </>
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

