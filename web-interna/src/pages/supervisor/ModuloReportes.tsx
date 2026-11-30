
import { useMemo, useState, useEffect } from 'react'
import {
  ArrowLeft,
  BarChart3,
  CalendarDays,
  Download,
  FileText,
  HandCoins,
  PackageCheck,
  Search,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react'
import { getApiUrl } from '../../services/auth'
import './ModuloReportes.css'

type Seccion = 'general' | 'escritorio' | 'caja' | 'comparacion'
type Puesto = 'Escritorio' | 'Caja'
type Periodo = 'hoy' | 'semana' | 'mes' | 'todo' | 'personalizado'

type Operacion = {
  id: string
  empleado: string
  puesto: Puesto
  modulo: string
  actividad: string
  accionAuditoria: string
  cliente: string
  tipoPersona: 'Cliente' | 'Externo'
  fecha: string
  resultado: 'Completado' | 'Pendiente' | 'Rechazado'
  importe: number
}

type ResumenReportes = {
  general: {
    clientesNuevos: number
    clientesAtendidos: number
    personasExternas: number
    productosAsignados: number
    pagosRecibidos: number
    montoTotalRecibido: number
    operacionesTotales: number
  }
  escritorio: {
    clientesNuevos: number
    clientesAtendidos: number
    productosAsignados: number
    tramitesRealizados: number
    actualizacionesDatos: number
    personasExternas: number
  }
  caja: {
    pagosRecibidos: number
    clientesPagadores: number
    montoTotalEfectivo: number
    operacionesCaja: number
    clientesAtendidos: number
    personasExternas: number
  }
}

type ModuloReportesProps = {
  onVolver?: () => void
}

const dinero = (cantidad: number) =>
  cantidad.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 0,
  })

const fechaBonita = (fecha: string) =>
  new Date(`${fecha}T12:00:00`).toLocaleDateString('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })

const fechaLocal = (fecha: Date) => {
  const year = fecha.getFullYear()
  const month = String(fecha.getMonth() + 1).padStart(2, '0')
  const day = String(fecha.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export default function ModuloReportes({ onVolver }: ModuloReportesProps) {
  const [seccion, setSeccion] = useState<Seccion>('general')
  const [periodo, setPeriodo] = useState<Periodo>('mes')
  const [fechaInicio, setFechaInicio] = useState('')
  const [fechaFin, setFechaFin] = useState('')
  const [empleado, setEmpleado] = useState('todos')
  const [busqueda, setBusqueda] = useState('')
  const [operaciones, setOperaciones] = useState<Operacion[]>([])
  const [empleadosDisponibles, setEmpleadosDisponibles] = useState<string[]>([])
  const [resumenServidor, setResumenServidor] = useState<ResumenReportes | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [fechaActual] = useState(() => new Date())

  const parametrosReporte = useMemo(() => {
    const hoy = fechaLocal(fechaActual)
    let inicio = ''
    let fin = ''

    if (periodo === 'hoy') {
      inicio = hoy
      fin = hoy
    } else if (periodo === 'semana') {
      const inicioSemana = new Date(fechaActual)
      inicioSemana.setDate(fechaActual.getDate() - fechaActual.getDay())
      inicio = fechaLocal(inicioSemana)
      fin = hoy
    } else if (periodo === 'mes') {
      inicio = fechaLocal(new Date(fechaActual.getFullYear(), fechaActual.getMonth(), 1))
      fin = hoy
    } else if (periodo === 'personalizado') {
      inicio = fechaInicio
      fin = fechaFin
    }

    const params = new URLSearchParams({
      fechaInicio: inicio,
      fechaFin: fin,
      puesto:
        seccion === 'escritorio'
          ? 'Escritorio'
          : seccion === 'caja'
            ? 'Caja'
            : 'todos',
      empleado,
    })
    return params.toString()
  }, [empleado, fechaActual, fechaFin, fechaInicio, periodo, seccion])
  const rangoPersonalizadoInvalido =
    periodo === 'personalizado' &&
    (!fechaInicio || !fechaFin || fechaInicio > fechaFin)

  useEffect(() => {
    if (rangoPersonalizadoInvalido) {
      setCargando(false)
      setError('Selecciona un rango válido: fecha inicial y final, con fecha final igual o posterior.')
      return
    }

    let activo = true
    const controller = new AbortController()
    setCargando(true)
    setError('')

    Promise.all([
      fetch(getApiUrl(`/api/reportes/operaciones?${parametrosReporte}`), {
        signal: controller.signal,
      }),
      fetch(getApiUrl(`/api/reportes/resumen?${parametrosReporte}`), {
        signal: controller.signal,
      }),
    ])
      .then(async ([operacionesRespuesta, resumenRespuesta]) => {
        const [operacionesData, resumenData] = await Promise.all([
          operacionesRespuesta.json().catch(() => ({})),
          resumenRespuesta.json().catch(() => ({})),
        ])
        if (!operacionesRespuesta.ok) {
          throw new Error(
            operacionesData.error || 'No se pudieron cargar las operaciones.'
          )
        }
        if (!resumenRespuesta.ok) {
          throw new Error(
            resumenData.error || 'No se pudo cargar el resumen de reportes.'
          )
        }
        if (!Array.isArray(operacionesData)) {
          throw new Error('El servidor devolvió un listado de operaciones inválido.')
        }
        if (
          !resumenData?.general ||
          !resumenData?.escritorio ||
          !resumenData?.caja
        ) {
          throw new Error('El servidor devolvió un resumen de reportes inválido.')
        }
        return [operacionesData, resumenData] as const
      })
      .then(([data, resumen]) => {
        if (!activo) return
        const mapeadas: Operacion[] = data.map((d: any) => ({
          id: String(d.id),
          empleado: String(d.empleado || 'Personal de sucursal'),
          puesto: d.puesto === 'Caja' ? 'Caja' : 'Escritorio',
          modulo: String(d.modulo || ''),
          actividad: String(d.actividad || 'Operación en sucursal'),
          accionAuditoria: String(d.accionAuditoria || ''),
          cliente: String(d.cliente || 'Persona atendida'),
          tipoPersona: d.tipoPersona === 'Externo' ? 'Externo' : 'Cliente',
          fecha: String(d.fecha || '').slice(0, 10),
          resultado:
            d.resultado === 'Pendiente' || d.resultado === 'Rechazado'
              ? d.resultado
              : 'Completado',
          importe: Number(d.importe) || 0,
        }))
        setOperaciones(mapeadas)
        setEmpleadosDisponibles((actuales) =>
          [...new Set([...actuales, ...mapeadas.map((op) => op.empleado)])].sort()
        )
        setResumenServidor(resumen as ResumenReportes)
      })
      .catch((loadError: Error) => {
        if (activo && loadError.name !== 'AbortError') {
          setError(loadError.message)
          setOperaciones([])
          setResumenServidor(null)
        }
      })
      .finally(() => {
        if (activo) setCargando(false)
      })

    return () => {
      activo = false
      controller.abort()
    }
  }, [parametrosReporte, rangoPersonalizadoInvalido])

  const empleados = empleadosDisponibles

  const operacionesFiltradas = useMemo(() => {
    return operaciones.filter((op) => {
      const coincideBusqueda =
        `${op.empleado} ${op.actividad} ${op.cliente}`
          .toLowerCase()
          .includes(busqueda.toLowerCase())

      return coincideBusqueda
    })
  }, [operaciones, busqueda])

  const aplicarResumenServidor =
    periodo === 'todo' &&
    empleado === 'todos' &&
    !busqueda.trim() &&
    resumenServidor !== null
  const resumenSeleccionado =
    seccion === 'escritorio'
      ? resumenServidor?.escritorio
      : seccion === 'caja'
        ? resumenServidor?.caja
        : resumenServidor?.general

  const completadas = operacionesFiltradas.filter(
    (op) => op.resultado === 'Completado'
  )
  const clientesAtendidos = new Set(
    completadas.filter((op) => op.tipoPersona === 'Cliente').map((op) => op.cliente)
  ).size
  const externosAtendidos = new Set(
    completadas.filter((op) => op.tipoPersona === 'Externo').map((op) => op.empleado + op.fecha + op.id)
  ).size
  const clientesNuevos = completadas.filter(
    (op) => op.actividad === 'Registro de cliente'
  ).length
  const productosAsignados = completadas.filter(
    (op) => op.actividad === 'Asignación de producto'
  ).length
  const pagos = completadas.filter(
    (op) => op.puesto === 'Caja' && op.actividad.toLowerCase().includes('pago') ||
      op.puesto === 'Caja' && op.actividad.toLowerCase().includes('abono')
  )
  const totalRecibido = pagos.reduce((total, op) => total + op.importe, 0)
  const operacionesEscritorio = completadas.filter((op) => op.puesto === 'Escritorio')
  const operacionesCaja = completadas.filter((op) => op.puesto === 'Caja')
  const clientesEscritorio = new Set(
    operacionesEscritorio
      .filter((op) => op.tipoPersona === 'Cliente')
      .map((op) => op.cliente)
  ).size
  const personasExternasEscritorio = operacionesEscritorio.filter(
    (op) => op.tipoPersona === 'Externo'
  ).length
  const tramitesEscritorio = operacionesFiltradas.filter(
    (op) => op.puesto === 'Escritorio' &&
      (op.modulo === 'Préstamos' || /solicitud|trámite/i.test(op.actividad))
  ).length
  const actualizacionesEscritorio = operacionesFiltradas.filter(
    (op) => op.puesto === 'Escritorio' &&
      op.accionAuditoria === 'UPDATE' &&
      op.modulo === 'Clientes'
  ).length
  const pagosCaja = operacionesCaja.filter(
    (op) => /pago|abono/i.test(op.actividad)
  )
  const clientesPagadores = new Set(
    pagosCaja
      .filter((op) => op.tipoPersona === 'Cliente')
      .map((op) => op.cliente)
  ).size
  const clientesCaja = new Set(
    operacionesCaja
      .filter((op) => op.tipoPersona === 'Cliente')
      .map((op) => op.cliente)
  ).size
  const personasExternasCaja = operacionesCaja.filter(
    (op) => op.tipoPersona === 'Externo'
  ).length
  const montoEfectivoCaja = operacionesCaja
    .filter((op) => /pago|abono|depósito/i.test(op.actividad))
    .reduce((total, op) => total + op.importe, 0)
  const escritorioMetricas = aplicarResumenServidor && resumenServidor
    ? resumenServidor.escritorio
    : {
        clientesNuevos,
        clientesAtendidos: clientesEscritorio,
        productosAsignados,
        tramitesRealizados: tramitesEscritorio,
        actualizacionesDatos: actualizacionesEscritorio,
        personasExternas: personasExternasEscritorio,
      }
  const cajaMetricas = aplicarResumenServidor && resumenServidor
    ? resumenServidor.caja
    : {
        pagosRecibidos: pagosCaja.length,
        clientesPagadores,
        montoTotalEfectivo: montoEfectivoCaja,
        operacionesCaja: operacionesCaja.length,
        clientesAtendidos: clientesCaja,
        personasExternas: personasExternasCaja,
      }
  const pendientes = operacionesFiltradas.filter(
    (op) => op.resultado === 'Pendiente'
  ).length
  const rechazadas = operacionesFiltradas.filter(
    (op) => op.resultado === 'Rechazado'
  ).length

  const empleadosResumen = empleados
    .filter((nombre) => empleado === 'todos' || empleado === nombre)
    .map((nombre) => {
      const registros = operacionesFiltradas.filter(
        (op) => op.empleado === nombre && op.resultado === 'Completado'
      )
      const esCaja = registros.some((op) => op.puesto === 'Caja')
      const nuevos = registros.filter((op) => op.actividad === 'Registro de cliente').length
      const asignaciones = registros.filter((op) => op.actividad === 'Asignación de producto').length
      const pagosEmpleado = registros.filter(
        (op) => op.puesto === 'Caja' && /pago|abono/i.test(op.actividad)
      )
      const importe = pagosEmpleado.reduce((total, op) => total + op.importe, 0)
      const externos = registros.filter((op) => op.tipoPersona === 'Externo').length
      const atenciones = registros.filter(
        (op) => op.actividad.toLowerCase().includes('atención')
      ).length + pagosEmpleado.length

      return {
        nombre,
        puesto: esCaja ? 'Caja' : 'Escritorio',
        nuevos,
        asignaciones,
        pagos: pagosEmpleado.length,
        importe,
        externos,
        atenciones,
        total: registros.length,
      }
    })

  const maxActividad = Math.max(
    1,
    ...empleadosResumen.map((item) => item.total)
  )

  const clientesAtendidosReporte =
    aplicarResumenServidor && resumenSeleccionado
      ? resumenSeleccionado.clientesAtendidos
      : clientesAtendidos
  const clientesNuevosReporte =
    aplicarResumenServidor && resumenSeleccionado
      ? 'clientesNuevos' in resumenSeleccionado
        ? resumenSeleccionado.clientesNuevos
        : 0
      : clientesNuevos
  const productosAsignadosReporte =
    aplicarResumenServidor && resumenSeleccionado
      ? 'productosAsignados' in resumenSeleccionado
        ? resumenSeleccionado.productosAsignados
        : 0
      : productosAsignados
  const totalRecibidoReporte =
    aplicarResumenServidor && resumenSeleccionado
      ? 'montoTotalEfectivo' in resumenSeleccionado
        ? resumenSeleccionado.montoTotalEfectivo
        : 'montoTotalRecibido' in resumenSeleccionado
          ? resumenSeleccionado.montoTotalRecibido
          : 0
      : totalRecibido

  const tituloSeccion: Record<Seccion, string> = {
    general: 'Reporte general',
    escritorio: 'Personal de escritorio',
    caja: 'Personal de caja',
    comparacion: 'Comparación del personal',
  }

  const descargarCSV = () => {
    const encabezados = [
      'Fecha',
      'Empleado',
      'Puesto',
      'Actividad',
      'Cliente o persona',
      'Tipo de persona',
      'Resultado',
      'Importe',
    ]

    const filas = operacionesFiltradas.map((op) => [
      op.fecha,
      op.empleado,
      op.puesto,
      op.actividad,
      op.cliente,
      op.tipoPersona,
      op.resultado,
      op.importe,
    ])

    const contenido = [encabezados, ...filas]
      .map((fila) => fila.map((valor) => `"${String(valor).replace(/"/g, '""')}"`).join(','))
      .join('\n')

    const archivo = new Blob(['\uFEFF' + contenido], {
      type: 'text/csv;charset=utf-8;',
    })
    const url = URL.createObjectURL(archivo)
    const enlace = document.createElement('a')
    enlace.href = url
    enlace.download = 'reporte-banuat.csv'
    enlace.click()
    URL.revokeObjectURL(url)
  }

  return (
    <main className="mr-contenedor">
      <header className="mr-encabezado">
        <div className="mr-encabezado__izquierda">
          <button
            type="button"
            className="mr-volver"
            onClick={onVolver}
            aria-label="Volver al inicio"
          >
            <ArrowLeft size={19} />
          </button>
          <div>
            <span className="mr-etiqueta">SUPERVISIÓN</span>
            <h1>Reportes</h1>
            <p>Rendimiento, atenciones y operaciones del personal.</p>
          </div>
        </div>

        <button
          type="button"
          className="mr-exportar"
          onClick={descargarCSV}
          disabled={cargando || operacionesFiltradas.length === 0}
        >
          <Download size={17} />
          Exportar CSV
        </button>
      </header>

      <section className="mr-filtros">
        <label className="mr-filtro">
          <CalendarDays size={17} />
          <span>Periodo</span>
          <select value={periodo} onChange={(e) => setPeriodo(e.target.value as Periodo)}>
            <option value="hoy">Hoy</option>
            <option value="semana">Esta semana</option>
            <option value="mes">Este mes</option>
            <option value="todo">Todo el registro</option>
            <option value="personalizado">Rango personalizado</option>
          </select>
        </label>

        {periodo === 'personalizado' && (
          <>
            <label className="mr-filtro">
              <span>Desde</span>
              <input
                type="date"
                value={fechaInicio}
                onChange={(e) => setFechaInicio(e.target.value)}
              />
            </label>
            <label className="mr-filtro">
              <span>Hasta</span>
              <input
                type="date"
                min={fechaInicio || undefined}
                value={fechaFin}
                onChange={(e) => setFechaFin(e.target.value)}
              />
            </label>
          </>
        )}

        <label className="mr-filtro">
          <Users size={17} />
          <span>Empleado</span>
          <select value={empleado} onChange={(e) => setEmpleado(e.target.value)}>
            <option value="todos">Todo el personal</option>
            {empleados.map((nombre) => (
              <option key={nombre} value={nombre}>{nombre}</option>
            ))}
          </select>
        </label>

        <label className="mr-busqueda">
          <Search size={17} />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar empleado, cliente u operación..."
          />
        </label>
      </section>

      {error && <div className="mr-error" role="alert">{error}</div>}
      {cargando && <div className="mr-cargando" role="status">Cargando reportes desde MySQL...</div>}

      <nav className="mr-pestanas" aria-label="Secciones de reportes">
        {([
          ['general', 'General'],
          ['escritorio', 'Escritorio'],
          ['caja', 'Caja'],
          ['comparacion', 'Comparación'],
        ] as [Seccion, string][]).map(([id, nombre]) => (
          <button
            type="button"
            key={id}
            className={seccion === id ? 'mr-pestana activa' : 'mr-pestana'}
            onClick={() => setSeccion(id)}
          >
            {nombre}
          </button>
        ))}
      </nav>

      <div className="mr-titulo-seccion">
        <div>
          <h2>{tituloSeccion[seccion]}</h2>
          <p>Información correspondiente al periodo seleccionado.</p>
        </div>
        <span className="mr-registros">
          {operacionesFiltradas.length} operaciones
        </span>
      </div>

      <section className="mr-indicadores">
        <article className="mr-indicador">
          <span className="mr-indicador__icono azul"><Users size={21} /></span>
          <div>
            <span>Clientes atendidos</span>
            <strong>{clientesAtendidosReporte}</strong>
            <small>Clientes únicos con operación completada</small>
          </div>
        </article>

        <article className="mr-indicador">
          <span className="mr-indicador__icono verde"><UserPlus size={21} /></span>
          <div>
            <span>Clientes nuevos</span>
            <strong>{clientesNuevosReporte}</strong>
            <small>Registros completados</small>
          </div>
        </article>

        <article className="mr-indicador">
          <span className="mr-indicador__icono morado"><PackageCheck size={21} /></span>
          <div>
            <span>Productos asignados</span>
            <strong>{productosAsignadosReporte}</strong>
            <small>Asignaciones completadas</small>
          </div>
        </article>

        <article className="mr-indicador">
          <span className="mr-indicador__icono naranja"><Wallet size={21} /></span>
          <div>
            <span>Dinero recibido</span>
            <strong>{dinero(totalRecibidoReporte)}</strong>
            <small>{pagos.length} pagos o abonos completados</small>
          </div>
        </article>
      </section>

      <section className="mr-resumen-secundario">
        <div>
          <span>Personas externas atendidas</span>
          <strong>{externosAtendidos}</strong>
        </div>
        <div>
          <span>Operaciones completadas</span>
          <strong>{completadas.length}</strong>
        </div>
        <div>
          <span>Pendientes</span>
          <strong>{pendientes}</strong>
        </div>
        <div>
          <span>Rechazadas</span>
          <strong>{rechazadas}</strong>
        </div>
      </section>

      {seccion === 'general' && (
        <section className="mr-panel">
          <div className="mr-panel__cabecera">
            <div>
              <h3>Actividad por tipo de personal</h3>
              <p>Operaciones completadas por área.</p>
            </div>
            <BarChart3 size={21} />
          </div>

          <div className="mr-comparacion-areas">
            {(['Escritorio', 'Caja'] as Puesto[]).map((puesto) => {
              const cantidad = completadas.filter((op) => op.puesto === puesto).length
              const porcentaje = completadas.length
                ? Math.round((cantidad / completadas.length) * 100)
                : 0

              return (
                <div className="mr-area" key={puesto}>
                  <div className="mr-area__datos">
                    <strong>{puesto}</strong>
                    <span>{cantidad} operaciones · {porcentaje}%</span>
                  </div>
                  <div className="mr-barra">
                    <span
                      className={puesto === 'Caja' ? 'caja' : 'escritorio'}
                      style={{ width: `${porcentaje}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {seccion === 'escritorio' && (
        <section className="mr-panel">
          <div className="mr-panel__cabecera">
            <div>
              <h3>Actividades de escritorio</h3>
              <p>Registros, asignaciones y atención al público.</p>
            </div>
            <UserPlus size={21} />
          </div>

          <div className="mr-tarjetas-actividad">
            <div><UserPlus size={19} /><span>Clientes nuevos</span><strong>{escritorioMetricas.clientesNuevos}</strong></div>
            <div><Users size={19} /><span>Clientes atendidos</span><strong>{escritorioMetricas.clientesAtendidos}</strong></div>
            <div><PackageCheck size={19} /><span>Productos asignados</span><strong>{escritorioMetricas.productosAsignados}</strong></div>
            <div><FileText size={19} /><span>Solicitudes y trámites</span><strong>{escritorioMetricas.tramitesRealizados}</strong></div>
            <div><FileText size={19} /><span>Actualizaciones de expediente</span><strong>{escritorioMetricas.actualizacionesDatos}</strong></div>
            <div><Users size={19} /><span>Personas externas</span><strong>{escritorioMetricas.personasExternas}</strong></div>
          </div>
        </section>
      )}

      {seccion === 'caja' && (
        <section className="mr-panel">
          <div className="mr-panel__cabecera">
            <div>
              <h3>Actividades de caja</h3>
              <p>Pagos, abonos e importe recibido.</p>
            </div>
            <HandCoins size={21} />
          </div>

          <div className="mr-tarjetas-actividad">
            <div><Wallet size={19} /><span>Pagos y abonos</span><strong>{cajaMetricas.pagosRecibidos}</strong></div>
            <div><Users size={19} /><span>Clientes pagadores</span><strong>{cajaMetricas.clientesPagadores}</strong></div>
            <div><TrendingUp size={19} /><span>Dinero recibido</span><strong>{dinero(cajaMetricas.montoTotalEfectivo)}</strong></div>
            <div><PackageCheck size={19} /><span>Operaciones de caja</span><strong>{cajaMetricas.operacionesCaja}</strong></div>
            <div><Users size={19} /><span>Clientes atendidos</span><strong>{cajaMetricas.clientesAtendidos}</strong></div>
            <div><Users size={19} /><span>Personas externas</span><strong>{cajaMetricas.personasExternas}</strong></div>
          </div>
        </section>
      )}

      {seccion === 'comparacion' && (
        <section className="mr-panel">
          <div className="mr-panel__cabecera">
            <div>
              <h3>Productividad por empleado</h3>
              <p>Comparación de operaciones completadas. Se muestran indicadores propios de cada puesto.</p>
            </div>
            <TrendingUp size={21} />
          </div>

          <div className="mr-ranking">
            {empleadosResumen
              .sort((a, b) => b.total - a.total)
              .map((item) => (
                <div className="mr-ranking__fila" key={item.nombre}>
                  <div className="mr-ranking__persona">
                    <span className="mr-avatar">{item.nombre.split(' ').map((p) => p[0]).slice(0, 2).join('')}</span>
                    <div>
                      <strong>{item.nombre}</strong>
                      <small>{item.puesto}</small>
                    </div>
                  </div>
                  <div className="mr-ranking__barra">
                    <span style={{ width: `${(item.total / maxActividad) * 100}%` }} />
                  </div>
                  <strong className="mr-ranking__total">{item.total}</strong>
                </div>
              ))}
          </div>

          <div className="mr-tabla-contenedor">
            <table className="mr-tabla">
              <thead>
                <tr>
                  <th>Empleado</th>
                  <th>Puesto</th>
                  <th>Nuevos</th>
                  <th>Asignaciones</th>
                  <th>Pagos</th>
                  <th>Importe</th>
                  <th>Atenciones</th>
                </tr>
              </thead>
              <tbody>
                {empleadosResumen.map((item) => (
                  <tr key={item.nombre}>
                    <td><strong>{item.nombre}</strong></td>
                    <td>{item.puesto}</td>
                    <td>{item.nuevos}</td>
                    <td>{item.asignaciones}</td>
                    <td>{item.pagos}</td>
                    <td>{dinero(item.importe)}</td>
                    <td>{item.atenciones}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="mr-panel mr-panel--tabla">
        <div className="mr-panel__cabecera">
          <div>
            <h3>Detalle de operaciones</h3>
            <p>Consulta qué hizo cada empleado y cuándo.</p>
          </div>
          <FileText size={21} />
        </div>

        <div className="mr-tabla-contenedor">
          <table className="mr-tabla">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Empleado</th>
                <th>Puesto</th>
                <th>Actividad</th>
                <th>Cliente / persona</th>
                <th>Resultado</th>
                <th>Importe</th>
              </tr>
            </thead>
            <tbody>
              {operacionesFiltradas.map((op) => (
                <tr key={op.id}>
                  <td>{fechaBonita(op.fecha)}</td>
                  <td><strong>{op.empleado}</strong></td>
                  <td>{op.puesto}</td>
                  <td>{op.actividad}</td>
                  <td>
                    {op.cliente}
                    <small className="mr-tipo-persona">{op.tipoPersona}</small>
                  </td>
                  <td>
                    <span className={`mr-estado ${op.resultado.toLowerCase()}`}>
                      {op.resultado}
                    </span>
                  </td>
                  <td>{op.importe ? dinero(op.importe) : '—'}</td>
                </tr>
              ))}

              {operacionesFiltradas.length === 0 && (
                <tr>
                  <td colSpan={7} className="mr-sin-resultados">
                    No se encontraron operaciones con los filtros seleccionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

    </main>
  )
}
