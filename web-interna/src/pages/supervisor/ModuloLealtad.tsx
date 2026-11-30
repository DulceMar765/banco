
import { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeft,
  Award,
  Gift,
  Coins,
  Plus,
  ShoppingBag,
  CalendarDays,
  Users,
  Settings,
  CheckCircle,
  Clock,
  Star,
} from 'lucide-react'

import { getApiUrl } from '../../services/auth'
import './ModuloLealtad.css'

type Cliente = {
  id: string
  nombre: string
  puntos: number
  estado: string
}

type Producto = {
  id: string
  nombre: string
  temporada: string
  proveedor: string
  puntos: number
  estado: 'Disponible' | 'Agotado'
  stock: number
}

type Proveedor = {
  id: string
  nombre: string
}

type Temporada = {
  id: string
  nombre: string
  activa: boolean
}

type Movimiento = {
  id: string
  cliente: string
  concepto: string
  puntos: number
  fecha: string
}

type SolicitudPuntos = {
  id: number
  cliente: string
  categoria: string
  asunto: string
  descripcion: string
  respuesta: string
  fecha: string
  estado: 'Pendiente' | 'Atendida'
}

type Props = {
  onVolver: () => void
}

const EQUIVALENCIA = 100

export default function ModuloLealtad({ onVolver }: Props) {
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [productos, setProductos] = useState<Producto[]>([])
  const [movimientos, setMovimientos] = useState<Movimiento[]>([])
  const [proveedores, setProveedores] = useState<Proveedor[]>([])
  const [temporadas, setTemporadas] = useState<Temporada[]>([])
  const [solicitudesPuntos, setSolicitudesPuntos] = useState<SolicitudPuntos[]>([])
  const [respuestasSolicitudes, setRespuestasSolicitudes] = useState<Record<number, string>>({})

  const [puntosAhorro, setPuntosAhorro] = useState(0)
  const [puntosProducto, setPuntosProducto] = useState(0)

  const [mostrarProducto, setMostrarProducto] = useState(false)
  const [procesando, setProcesando] = useState(false)
  const [cargando, setCargando] = useState(true)

  const [nuevoProducto, setNuevoProducto] = useState({
    nombre: '',
    descripcion: '',
    temporadaId: '',
    proveedorId: '',
    puntos: '',
    stock: '25',
  })

  const [mensaje, setMensaje] = useState('')

  const cargarDatos = useCallback(async () => {
    try {
      const urls = [
        '/api/lealtad/clientes',
        '/api/lealtad/resumen',
        '/api/lealtad/catalogo',
        '/api/lealtad/movimientos',
        '/api/lealtad/catalogo/opciones',
      ]
      const respuestas = await Promise.all(
        urls.map((url) => fetch(getApiUrl(url)))
      )
      const datos = await Promise.all(
        respuestas.map((respuesta) => respuesta.json().catch(() => ({})))
      )
      const indiceError = respuestas.findIndex((respuesta) => !respuesta.ok)
      if (indiceError !== -1) {
        throw new Error(
          datos[indiceError]?.error || 'No fue posible consultar la información de lealtad.'
        )
      }

      const [clientesReales, resumen, catalogo, movimientosReales, opciones] = datos
      if (!Array.isArray(clientesReales) || !Array.isArray(catalogo) ||
        !Array.isArray(movimientosReales)) {
        throw new Error('El servidor devolvió datos de lealtad inválidos.')
      }

      setClientes(
        clientesReales.map((cliente: { id: string; nombre: string; puntos: string; estado: string }) => ({
          id: String(cliente.id),
          nombre: cliente.nombre,
          puntos: Number(cliente.puntos),
            estado: cliente.estado === 'ACTIVE' ? 'Activo' : 'Inactivo',
        }))
      )
      setProductos(
        catalogo.map((producto: {
          id: string
          nombre: string
          temporada: string
          proveedor: string
          puntosRequeridos: number
          stock: number
          disponible: boolean
        }) => ({
          id: String(producto.id),
          nombre: producto.nombre,
          temporada: producto.temporada,
          proveedor: producto.proveedor,
          puntos: Number(producto.puntosRequeridos),
          stock: Number(producto.stock),
          estado: producto.disponible ? 'Disponible' : 'Agotado',
        }))
      )
      setMovimientos(
        movimientosReales.map((movimiento: {
          id: string
          cliente: string
          concepto: string
          puntos: string
          fecha: string
        }) => ({
          id: String(movimiento.id),
          cliente: movimiento.cliente,
          concepto: movimiento.concepto,
          puntos: Number(movimiento.puntos),
          fecha: new Date(movimiento.fecha).toLocaleString('es-MX'),
        }))
      )
      setProveedores(
        Array.isArray(opciones?.proveedores) ? opciones.proveedores : []
      )
      setTemporadas(
        Array.isArray(opciones?.temporadas) ? opciones.temporadas : []
      )
      setPuntosAhorro(Number(resumen.metricas.puntosPorAhorro))
      setPuntosProducto(Number(resumen.metricas.puntosPorAbono))
      return true
    } catch (error) {
      setMensaje(
        error instanceof Error
          ? error.message
          : 'No fue posible consultar la información de lealtad.'
      )
      return false
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    void cargarDatos()
  }, [cargarDatos])

  useEffect(() => {
    let activo = true
    fetch(getApiUrl('/api/admin/dudas'))
      .then(async (respuesta) => {
        const datos = await respuesta.json().catch(() => ({}))
        if (!respuesta.ok || !Array.isArray(datos)) {
          throw new Error(datos.error || 'No fue posible consultar las solicitudes de puntos.')
        }
        return datos.filter((solicitud: SolicitudPuntos) =>
          solicitud.categoria === 'Beneficios y promociones' &&
          solicitud.asunto.startsWith('Solicitud ')
        )
      })
      .then((solicitudes) => {
        if (activo) setSolicitudesPuntos(solicitudes)
      })
      .catch((error) => {
        if (activo) {
          setMensaje(
            error instanceof Error
              ? error.message
              : 'No fue posible consultar las solicitudes de puntos.'
          )
        }
      })

    return () => {
      activo = false
    }
  }, [])

  const responderSolicitudPuntos = async (solicitud: SolicitudPuntos) => {
    const respuesta = respuestasSolicitudes[solicitud.id]?.trim()
    if (!respuesta) {
      setMensaje('Escribe la resolución del supervisor antes de responder.')
      return
    }

    setProcesando(true)
    try {
      const res = await fetch(
        getApiUrl(`/api/admin/dudas/${solicitud.id}/responder`),
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ respuesta }),
        }
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo guardar la resolución.')
      }

      setSolicitudesPuntos((actuales) =>
        actuales.map((actual) =>
          actual.id === solicitud.id
            ? { ...actual, respuesta, estado: 'Atendida' }
            : actual
        )
      )
      setRespuestasSolicitudes((actuales) => ({
        ...actuales,
        [solicitud.id]: '',
      }))
      setMensaje('Resolución registrada. El sistema no descontó puntos ni realizó un abono contable.')
    } catch (error) {
      setMensaje(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar la resolución.'
      )
    } finally {
      setProcesando(false)
    }
  }

  const totalPuntos = clientes.reduce(
    (total, cliente) => total + cliente.puntos,
    0
  )

  const valorPuntos = totalPuntos / EQUIVALENCIA

  const clientesActivos = clientes.filter((cliente) => cliente.estado === 'Activo').length

  const agregarProducto = async () => {
    if (
      !nuevoProducto.nombre.trim() ||
      !nuevoProducto.proveedorId ||
      !nuevoProducto.temporadaId ||
      !nuevoProducto.puntos ||
      !nuevoProducto.stock
    ) {
      setMensaje('Completa nombre, proveedor, temporada, costo en puntos e inventario.')
      return
    }

    const puntos = Number(nuevoProducto.puntos)
    const stock = Number(nuevoProducto.stock)

    if (!Number.isSafeInteger(puntos) || puntos <= 0) {
      setMensaje('Los puntos deben ser mayores que cero.')
      return
    }
    if (!Number.isSafeInteger(stock) || stock < 0) {
      setMensaje('El inventario debe ser un número entero igual o mayor que cero.')
      return
    }

    setProcesando(true)
    try {
      const respuesta = await fetch(getApiUrl('/api/lealtad/catalogo'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: nuevoProducto.nombre.trim(),
          descripcion: nuevoProducto.descripcion.trim(),
          proveedorId: nuevoProducto.proveedorId,
          temporadaId: nuevoProducto.temporadaId,
          puntos,
          stock,
        }),
      })
      const data = await respuesta.json().catch(() => ({}))
      if (!respuesta.ok) throw new Error(data.error || 'No se pudo crear el producto.')

      if (!(await cargarDatos())) return
      setNuevoProducto({
        nombre: '',
        descripcion: '',
        temporadaId: '',
        proveedorId: '',
        puntos: '',
        stock: '25',
      })
      setMostrarProducto(false)
      setMensaje('Recompensa registrada correctamente.')
    } catch (error) {
      setMensaje(error instanceof Error ? error.message : 'No se pudo crear el producto.')
    } finally {
      setProcesando(false)
    }
  }

  const canjearProducto = async (clienteId: string, productoId: string) => {
    const cliente = clientes.find((c) => c.id === clienteId)
    const producto = productos.find((p) => p.id === productoId)

    if (!cliente || !producto) return

    if (producto.estado !== 'Disponible' || producto.stock < 1) {
      setMensaje('Este producto no está disponible.')
      return
    }

    if (cliente.puntos < producto.puntos) {
      setMensaje('El cliente no tiene suficientes puntos.')
      return
    }

    setProcesando(true)
    try {
      const respuesta = await fetch(getApiUrl('/api/lealtad/canjear'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: clienteId,
          catalogItemId: productoId,
        }),
      })
      const data = await respuesta.json().catch(() => ({}))
      if (!respuesta.ok) throw new Error(data.error || 'No se pudo realizar el canje.')

      if (!(await cargarDatos())) return
      setMensaje('Canje realizado correctamente.')
    } catch (error) {
      setMensaje(error instanceof Error ? error.message : 'No se pudo realizar el canje.')
    } finally {
      setProcesando(false)
    }
  }

  return (
    <main className="ml-contenedor">

      {/* ENCABEZADO */}
      <header className="ml-encabezado">
        <div>
          <button
            type="button"
            className="ml-volver"
            onClick={onVolver}
          >
            <ArrowLeft size={17} />
            Volver al panel
          </button>

          <span className="ml-etiqueta">ADMINISTRACIÓN DE BENEFICIOS</span>

          <h1>Lealtad y puntos</h1>

          <p>
            Administra la acumulación de puntos, los beneficios
            de clientes y los catálogos de recompensas.
          </p>
        </div>

        <div className="ml-encabezado-icono">
          <Award size={34} />
        </div>
      </header>

      {/* MENSAJE */}
      {mensaje && (
        <div className="ml-mensaje">
          <CheckCircle size={17} />
          <span>{mensaje}</span>
          <button
            type="button"
            onClick={() => setMensaje('')}
            aria-label="Cerrar mensaje"
          >
            ×
          </button>
        </div>
      )}
      {cargando && (
        <div className="ml-vacio" role="status">Cargando información de lealtad...</div>
      )}

      <section className="ml-panel">
        <div className="ml-panel-titulo">
          <div>
            <span className="ml-etiqueta">REVISIÓN DE SUPERVISIÓN</span>
            <h2>Solicitudes de uso de puntos</h2>
            <p>Revisa y responde solicitudes de reducción de tasa o abono a cuenta.</p>
          </div>
          <Clock size={23} />
        </div>

        {solicitudesPuntos.length === 0 ? (
          <div className="ml-vacio">
            <Gift size={32} />
            <p>No hay solicitudes de uso de puntos pendientes.</p>
          </div>
        ) : (
          <div className="ml-solicitudes-puntos">
            {solicitudesPuntos.map((solicitud) => (
              <article className="ml-solicitud-puntos" key={solicitud.id}>
                <div className="ml-solicitud-puntos-cabecera">
                  <div>
                    <strong>{solicitud.asunto}</strong>
                    <span>{solicitud.cliente} · {solicitud.fecha}</span>
                  </div>
                  <span className={`ml-estado ${solicitud.estado === 'Pendiente' ? 'ml-estado--pendiente' : 'ml-estado--activo'}`}>
                    {solicitud.estado}
                  </span>
                </div>
                <p className="ml-solicitud-puntos-descripcion">{solicitud.descripcion}</p>
                {solicitud.respuesta ? (
                  <div className="ml-solicitud-puntos-respuesta">
                    <strong>Resolución registrada</strong>
                    <p>{solicitud.respuesta}</p>
                  </div>
                ) : (
                  <div className="ml-solicitud-puntos-acciones">
                    <textarea
                      value={respuestasSolicitudes[solicitud.id] || ''}
                      onChange={(event) =>
                        setRespuestasSolicitudes((actuales) => ({
                          ...actuales,
                          [solicitud.id]: event.target.value,
                        }))
                      }
                      rows={3}
                      maxLength={2000}
                      placeholder="Escribe la resolución o los pasos para continuar..."
                      aria-label={`Resolución para la solicitud de ${solicitud.cliente}`}
                    />
                    <button
                      type="button"
                      className="ml-boton-principal"
                      onClick={() => responderSolicitudPuntos(solicitud)}
                      disabled={procesando}
                    >
                      {procesando ? 'Guardando...' : 'Registrar resolución'}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
        <p className="ml-solicitudes-puntos-nota">
          La resolución queda registrada y notificada al socio. No se descuentan puntos
          ni se abona saldo automáticamente; el descuento de tasa requiere equivalencia
          autorizada y el abono debe completarse por el flujo contable correspondiente.
        </p>
      </section>

      {/* INDICADORES */}
      <section className="ml-indicadores">

        <article className="ml-indicador">
          <div className="ml-indicador-icono ml-icono-verde">
            <Users size={21} />
          </div>
          <span>Clientes registrados</span>
          <strong>{clientes.length}</strong>
          <small>Clientes en el programa</small>
        </article>

        <article className="ml-indicador">
          <div className="ml-indicador-icono ml-icono-dorado">
            <Coins size={21} />
          </div>
          <span>Puntos acumulados</span>
          <strong>{totalPuntos.toLocaleString('es-MX')}</strong>
          <small>Saldo total de puntos</small>
        </article>

        <article className="ml-indicador">
          <div className="ml-indicador-icono ml-icono-azul">
            <Gift size={21} />
          </div>
          <span>Valor equivalente</span>
          <strong>
            ${valorPuntos.toLocaleString('es-MX', {
              minimumFractionDigits: 2,
            })}
          </strong>
          <small>100 puntos = $1</small>
        </article>

        <article className="ml-indicador">
          <div className="ml-indicador-icono ml-icono-morado">
            <Star size={21} />
          </div>
          <span>Clientes elegibles</span>
          <strong>{clientesActivos}</strong>
          <small>Cuentas de lealtad activas</small>
        </article>

      </section>

      {/* CONFIGURACIÓN DE PUNTOS */}
      <section className="ml-panel">
        <div className="ml-panel-titulo">
          <div>
            <span className="ml-etiqueta">RF-28 Y RF-29</span>
            <h2>Configuración de puntos</h2>
            <p>Reglas de acumulación vigentes en el servidor.</p>
          </div>
          <Settings size={23} />
        </div>

        <div className="ml-config-grid">

          <div className="ml-config-item">
            <span>Puntos por ahorro</span>
            <strong className="ml-config-valor">{puntosAhorro} puntos</strong>
            <small>Cuota vigente consultada desde el servidor.</small>
          </div>

          <div className="ml-config-item">
            <span>Puntos por abono a préstamo</span>
            <strong className="ml-config-valor">{puntosProducto} puntos</strong>
            <small>Cuota vigente consultada desde el servidor.</small>
          </div>

          <div className="ml-equivalencia">
            <Coins size={24} />
            <div>
              <span>Equivalencia fija</span>
              <strong>100 puntos = $1.00</strong>
              <small>No editable · RF-29</small>
            </div>
          </div>

        </div>
      </section>

      {/* CLIENTES */}
      <section className="ml-panel">
        <div className="ml-panel-titulo">
          <div>
            <span className="ml-etiqueta">RF-28 Y RF-30</span>
            <h2>Clientes y beneficios</h2>
            <p>Consulta los puntos y administra los beneficios disponibles.</p>
          </div>

        </div>

        {clientes.length === 0 ? (
          <div className="ml-vacio">
            <Users size={35} />
            <h3>No hay clientes con cuenta registrada</h3>
            <p>
              Los clientes se incorporan automáticamente al abrir una cuenta.
            </p>
          </div>
        ) : (
          <div className="ml-tabla-contenedor">
            <table className="ml-tabla">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Puntos</th>
                  <th>Estado de lealtad</th>
                </tr>
              </thead>

              <tbody>
                {clientes.map((cliente) => (
                  <tr key={cliente.id}>
                    <td><strong>{cliente.nombre}</strong></td>
                    <td>{cliente.puntos}</td>
                    <td>
                      <span className={cliente.estado === 'Activo' ? 'ml-estado ml-estado--activo' : 'ml-estado ml-estado--pendiente'}>
                        {cliente.estado}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* CATÁLOGO */}
      <section className="ml-panel">
        <div className="ml-panel-titulo">
          <div>
            <span className="ml-etiqueta">RF-30 Y RF-31</span>
            <h2>Catálogo de recompensas</h2>
            <p>Administra productos, temporadas y proveedores.</p>
          </div>

          <button
            type="button"
            className="ml-boton-principal"
            onClick={() => setMostrarProducto(!mostrarProducto)}
            disabled={cargando || procesando}
          >
            <Plus size={17} />
            Agregar producto
          </button>
        </div>

        {mostrarProducto && (
          <div className="ml-formulario">
            <h3>Nuevo producto de catálogo</h3>
            {(proveedores.length === 0 || temporadas.length === 0) && (
              <div className="ml-mensaje" role="status">
                Registra al menos un proveedor activo y una temporada para
                vincular la recompensa en el catálogo.
              </div>
            )}

            <div className="ml-form-grid">
              <label>
                Nombre del producto
                <input
                  value={nuevoProducto.nombre}
                  onChange={(e) =>
                    setNuevoProducto({
                      ...nuevoProducto,
                      nombre: e.target.value,
                    })
                  }
                  placeholder="Nombre del producto"
                />
              </label>

              <label>
                Temporada
                <select
                  value={nuevoProducto.temporadaId}
                  onChange={(e) =>
                    setNuevoProducto({
                      ...nuevoProducto,
                      temporadaId: e.target.value,
                    })
                  }
                >
                  <option value="">Selecciona temporada</option>
                  {temporadas.map((temporada) => (
                    <option key={temporada.id} value={temporada.id}>
                      {temporada.nombre}{temporada.activa ? '' : ' (borrador)'}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Proveedor
                <select
                  value={nuevoProducto.proveedorId}
                  onChange={(e) =>
                    setNuevoProducto({
                      ...nuevoProducto,
                      proveedorId: e.target.value,
                    })
                  }
                >
                  <option value="">Selecciona proveedor</option>
                  {proveedores.map((proveedor) => (
                    <option key={proveedor.id} value={proveedor.id}>
                      {proveedor.nombre}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Costo en puntos
                <input
                  type="number"
                  min="1"
                  value={nuevoProducto.puntos}
                  onChange={(e) =>
                    setNuevoProducto({
                      ...nuevoProducto,
                      puntos: e.target.value,
                    })
                  }
                  placeholder="Ej. 500"
                />
              </label>

              <label>
                Existencias
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={nuevoProducto.stock}
                  onChange={(e) =>
                    setNuevoProducto({
                      ...nuevoProducto,
                      stock: e.target.value,
                    })
                  }
                />
              </label>

              <label>
                Descripción (opcional)
                <input
                  maxLength={500}
                  value={nuevoProducto.descripcion}
                  onChange={(e) =>
                    setNuevoProducto({
                      ...nuevoProducto,
                      descripcion: e.target.value,
                    })
                  }
                  placeholder="Descripción de la recompensa"
                />
              </label>
            </div>

            <div className="ml-form-acciones">
              <button
                type="button"
                className="ml-boton-secundario"
                onClick={() => setMostrarProducto(false)}
                disabled={procesando}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="ml-boton-principal"
                onClick={agregarProducto}
                disabled={procesando || proveedores.length === 0 || temporadas.length === 0}
              >
                {procesando ? 'Guardando...' : 'Guardar producto'}
              </button>
            </div>
          </div>
        )}

        {productos.length === 0 ? (
          <div className="ml-vacio">
            <ShoppingBag size={35} />
            <h3>El catálogo está vacío</h3>
            <p>
              Agrega productos y asigna puntos para que los clientes
              puedan canjearlos.
            </p>
          </div>
        ) : (
          <div className="ml-productos">
            {productos.map((producto) => (
              <article className="ml-producto" key={producto.id}>
                <div className="ml-producto-icono">
                  <Gift size={25} />
                </div>

                <div className="ml-producto-info">
                  <span className="ml-temporada">
                    <CalendarDays size={13} />
                    {producto.temporada}
                  </span>

                  <h3>{producto.nombre}</h3>
                  <p>Proveedor: {producto.proveedor}</p>

                  <strong>{producto.puntos} puntos</strong>
                  <p>Existencias: {producto.stock}</p>
                </div>

                <div className="ml-producto-acciones">
                  <span className={`ml-estado ${producto.estado === 'Disponible' ? 'ml-estado--activo' : 'ml-estado--pendiente'}`}>
                    {producto.estado}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* CANJES */}
      <section className="ml-panel">
        <div className="ml-panel-titulo">
          <div>
            <span className="ml-etiqueta">RF-30</span>
            <h2>Canje de puntos</h2>
            <p>Canjea puntos por productos disponibles del catálogo.</p>
          </div>
          <Gift size={23} />
        </div>

        {clientes.length === 0 || productos.length === 0 ? (
          <div className="ml-vacio">
            <Gift size={32} />
            <p>Necesitas registrar clientes y productos para realizar canjes.</p>
          </div>
        ) : (
          <div className="ml-canje-lista">
            {clientes.map((cliente) => (
              <article className="ml-canje-cliente" key={cliente.id}>
                <div>
                  <strong>{cliente.nombre}</strong>
                  <span>{cliente.puntos} puntos disponibles</span>
                </div>

                <div className="ml-canje-acciones">
                  {productos
                    .filter((p) => p.estado === 'Disponible')
                    .map((producto) => (
                      <button
                        key={producto.id}
                        type="button"
                        className="ml-boton-secundario"
                        disabled={procesando || cliente.puntos < producto.puntos}
                        onClick={() => canjearProducto(cliente.id, producto.id)}
                      >
                        Canjear {producto.nombre}
                      </button>
                    ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* HISTORIAL */}
      <section className="ml-panel">
        <div className="ml-panel-titulo">
          <div>
            <span className="ml-etiqueta">MOVIMIENTOS</span>
            <h2>Historial de puntos</h2>
            <p>Consulta las acumulaciones y canjes realizados.</p>
          </div>
          <Clock size={23} />
        </div>

        {movimientos.length === 0 ? (
          <div className="ml-vacio">
            <Clock size={32} />
            <p>{cargando ? 'Cargando movimientos...' : 'No hay movimientos registrados.'}</p>
          </div>
        ) : (
          <div className="ml-tabla-contenedor">
            <table className="ml-tabla">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Concepto</th>
                  <th>Fecha</th>
                  <th>Puntos</th>
                </tr>
              </thead>

              <tbody>
                {movimientos.map((movimiento) => (
                  <tr key={movimiento.id}>
                    <td>{movimiento.cliente}</td>
                    <td>{movimiento.concepto}</td>
                    <td>{movimiento.fecha}</td>
                    <td className={movimiento.puntos > 0 ? 'ml-puntos-positivos' : 'ml-puntos-negativos'}>
                      {movimiento.puntos > 0 ? '+' : ''}
                      {movimiento.puntos}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* NOTA */}
      <div className="ml-nota">
        <CheckCircle size={17} />
        <p>
          La equivalencia de puntos es fija: 100 puntos equivalen a $1.00.
          Los ajustes de interés y las reglas de acumulación son configurables.
          La elegibilidad mostrada es una referencia administrativa.
        </p>
      </div>

    </main>
  )
}
