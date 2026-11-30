
import { useMemo, useState, useEffect } from 'react'
import { getApiUrl } from '../../services/auth'
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  Check,
  Eye,
  Megaphone,
  Pencil,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react'
import './ModuloCatalogos.css'

type EstadoCatalogo = 'Publicado' | 'Inactivo'

type Promocion = {
  id: string
  nombre: string
  descripcion: string
  beneficio: string
  vigencia: string
}

type Catalogo = {
  id: string
  nombre: string
  descripcion: string
  inicio: string
  fin: string
  estado: EstadoCatalogo
  promociones: Promocion[]
}

type ModuloCatalogosProps = {
  onVolver?: () => void
}

const estadoClase = (estado: EstadoCatalogo) => {
  if (estado === 'Publicado') return 'mcatalogo-estado publicado'
  return 'mcatalogo-estado inactivo'
}

export default function ModuloCatalogos({ onVolver }: ModuloCatalogosProps) {
  const [catalogos, setCatalogos] = useState<Catalogo[]>([])
  const [cargando, setCargando] = useState(true)
  const [disponibilidadHabilitada, setDisponibilidadHabilitada] = useState(true)
  const [errorCarga, setErrorCarga] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [filtroEstado, setFiltroEstado] = useState('Todos')
  const [catalogoSeleccionado, setCatalogoSeleccionado] = useState<string | null>(null)
  const [modalAbierto, setModalAbierto] = useState(false)
  const [modalDetalle, setModalDetalle] = useState(false)
  const [editando, setEditando] = useState<string | null>(null)

  const [nombre, setNombre] = useState('')
  const [inicio, setInicio] = useState('')
  const [fin, setFin] = useState('')
  const [procesando, setProcesando] = useState(false)

  const cargarCatalogos = async (signal?: AbortSignal) => {
    try {
      const respuesta = await fetch(
        getApiUrl('/api/catalogos/temporadas'),
        { signal }
      )
      if (
        respuesta.status === 403 ||
        respuesta.headers.get('x-catalog-available') === 'false'
      ) {
        setDisponibilidadHabilitada(false)
        setCatalogos([])
        return
      }

      const data = await respuesta.json().catch(() => null)
      if (!respuesta.ok) {
        throw new Error(
          data?.error || 'No se pudieron cargar las temporadas.'
        )
      }
      if (!Array.isArray(data)) {
        throw new Error('El servidor devolvió un listado de temporadas inválido.')
      }

      setDisponibilidadHabilitada(true)
      setCatalogos(
        data.map((item: any) => ({
          id: String(item.id),
          nombre: String(item.nombre ?? ''),
          descripcion: String(item.descripcion ?? ''),
          inicio: String(item.inicio ?? ''),
          fin: String(item.fin ?? ''),
          estado: item.estado === 'Publicado' ? 'Publicado' : 'Inactivo',
          promociones: Array.isArray(item.promociones)
            ? item.promociones.map((promo: any) => ({
                id: String(promo.id),
                nombre: String(promo.nombre ?? ''),
                descripcion: String(promo.descripcion ?? ''),
                beneficio: String(promo.beneficio ?? ''),
                vigencia: String(promo.vigencia ?? ''),
              }))
            : [],
        }))
      )
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setErrorCarga(
        error instanceof Error
          ? error.message
          : 'No se pudieron cargar las temporadas.'
      )
    } finally {
      if (!signal?.aborted) setCargando(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void cargarCatalogos(controller.signal)
    return () => controller.abort()
  }, [])

  const catalogosFiltrados = useMemo(() => {
    return catalogos.filter((catalogo) => {
      const coincideBusqueda = catalogo.nombre
        .toLowerCase()
        .includes(busqueda.toLowerCase())

      const coincideEstado =
        filtroEstado === 'Todos' || catalogo.estado === filtroEstado

      return coincideBusqueda && coincideEstado
    })
  }, [catalogos, busqueda, filtroEstado])

  const catalogoActual = catalogos.find((item) => item.id === catalogoSeleccionado)

  const limpiarFormulario = () => {
    setNombre('')
    setInicio('')
    setFin('')
    setEditando(null)
  }

  const abrirNuevo = () => {
    limpiarFormulario()
    setModalAbierto(true)
  }

  const abrirEdicion = (catalogo: Catalogo) => {
    setEditando(catalogo.id)
    setNombre(catalogo.nombre)
    setInicio(catalogo.inicio)
    setFin(catalogo.fin)
    setModalAbierto(true)
  }

  const guardarCatalogo = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setErrorCarga('')

    if (!nombre.trim() || !inicio || !fin || fin < inicio) {
      alert('La fecha de finalización no puede ser anterior a la fecha de inicio.')
      return
    }

    const catalogoActual = catalogos.find((item) => item.id === editando)
    const body = {
      nombre: nombre.trim(),
      inicio,
      fin,
      activa: catalogoActual?.estado === 'Publicado',
    }

    setProcesando(true)
    try {
      const respuesta = await fetch(
        getApiUrl(
          editando
            ? `/api/catalogos/temporadas/${editando}`
            : '/api/catalogos/temporadas'
        ),
        {
          method: editando ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      )
      const data = await respuesta.json().catch(() => ({}))
      if (!respuesta.ok) {
        throw new Error(data.error || 'No se pudo guardar la temporada.')
      }

      await cargarCatalogos()
      setModalAbierto(false)
      limpiarFormulario()
    } catch (error) {
      setErrorCarga(
        error instanceof Error ? error.message : 'No se pudo guardar la temporada.'
      )
    } finally {
      setProcesando(false)
    }
  }

  const cambiarEstado = async (catalogo: Catalogo, estado: EstadoCatalogo) => {
    setErrorCarga('')
    setProcesando(true)
    try {
      const respuesta = await fetch(
        getApiUrl(`/api/catalogos/temporadas/${catalogo.id}`),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nombre: catalogo.nombre,
            inicio: catalogo.inicio,
            fin: catalogo.fin,
            activa: estado === 'Publicado',
          }),
        }
      )
      const data = await respuesta.json().catch(() => ({}))
      if (!respuesta.ok) {
        throw new Error(data.error || 'No se pudo actualizar la temporada.')
      }
      await cargarCatalogos()
    } catch (error) {
      setErrorCarga(
        error instanceof Error ? error.message : 'No se pudo actualizar la temporada.'
      )
    } finally {
      setProcesando(false)
    }
  }

  const totalPromociones = new Set(
    catalogos.flatMap((catalogo) =>
      catalogo.promociones.map((promocion) => promocion.id)
    )
  ).size

  const publicados = catalogos.filter(
    (catalogo) => catalogo.estado === 'Publicado'
  ).length

  const prepararPublicacion = (catalogo: Catalogo) => {
    void cambiarEstado(catalogo, 'Publicado')
  }

  const abrirDetalle = (catalogo: Catalogo) => {
    setCatalogoSeleccionado(catalogo.id)
    setModalDetalle(true)
  }

  const imagenTemporada = (tipo: string) => {
    const texto = tipo.toLowerCase()
    if (texto.includes('navidad')) return 'navidad'
    if (texto.includes('escuela')) return 'escuela'
    if (texto.includes('verano')) return 'verano'
    if (texto.includes('primavera')) return 'primavera'
    return 'general'
  }

  return (
    <main className="mcatalogo-contenedor">
      <header className="mcatalogo-encabezado">
        <div className="mcatalogo-encabezado__izquierda">
          <button
            type="button"
            className="mcatalogo-volver"
            onClick={onVolver}
            aria-label="Volver al inicio"
          >
            <ArrowLeft size={19} />
          </button>

          <div>
            <span className="mcatalogo-etiqueta">GESTIÓN COMERCIAL</span>
            <h1>Temporadas y catálogos</h1>
            <p>Consulta promociones reales asociadas por fechas de vigencia.</p>
          </div>
        </div>

        <button
          type="button"
          className="mcatalogo-nuevo"
          onClick={abrirNuevo}
          disabled={!disponibilidadHabilitada || procesando}
        >
          <Plus size={18} />
          Crear temporada
        </button>
      </header>

      {errorCarga && (
        <div className="mcatalogo-vacio" role="alert">
          {errorCarga}
        </div>
      )}

      {!disponibilidadHabilitada && (
        <div className="mcatalogo-vacio" role="status">
          <BookOpen size={35} />
          <strong>Catálogos de Supervisor deshabilitados</strong>
          <span>
            Administración deshabilitó esta área. No se muestran ni se
            modifican temporadas hasta que vuelva a habilitarla.
          </span>
        </div>
      )}

      <section className="mcatalogo-indicadores">
        <article>
          <span className="mcatalogo-indicador-icono"><BookOpen size={21} /></span>
          <div>
            <small>Temporadas registradas</small>
            <strong>{catalogos.length}</strong>
          </div>
        </article>

        <article>
          <span className="mcatalogo-indicador-icono verde"><Send size={21} /></span>
          <div>
            <small>Temporadas publicadas</small>
            <strong>{publicados}</strong>
          </div>
        </article>

        <article>
          <span className="mcatalogo-indicador-icono morado"><Megaphone size={21} /></span>
          <div>
            <small>Promociones reales en temporada</small>
            <strong>{totalPromociones}</strong>
          </div>
        </article>
      </section>

      <section className="mcatalogo-herramientas">
        <label className="mcatalogo-busqueda">
          <Search size={17} />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar temporada..."
          />
        </label>

        <select
          className="mcatalogo-filtro"
          value={filtroEstado}
          onChange={(e) => setFiltroEstado(e.target.value)}
          aria-label="Filtrar por estado"
        >
          <option value="Todos">Todos los estados</option>
          <option value="Publicado">Publicados</option>
          <option value="Inactivo">Inactivos</option>
        </select>
      </section>

      <div className="mcatalogo-subtitulo">
        <div>
          <h2>Temporadas registradas</h2>
          <p>Las promociones se consultan desde sus registros reales y vigencias.</p>
        </div>
        <span>{catalogosFiltrados.length} temporadas</span>
      </div>

      <section className="mcatalogo-grid">
        {catalogosFiltrados.map((catalogo) => (
          <article className="mcatalogo-tarjeta" key={catalogo.id}>
            <div className={`mcatalogo-portada ${imagenTemporada(catalogo.nombre)}`}>
              <div className="mcatalogo-portada__icono">
                {imagenTemporada(catalogo.nombre) === 'navidad' ? '✦' :
                  imagenTemporada(catalogo.nombre) === 'escuela' ? '✎' :
                    imagenTemporada(catalogo.nombre) === 'verano' ? '☀' :
                      imagenTemporada(catalogo.nombre) === 'primavera' ? '❀' : '◆'}
              </div>
              <span>Temporada</span>
              <strong>{catalogo.nombre}</strong>
            </div>

            <div className="mcatalogo-tarjeta__contenido">
              <div className="mcatalogo-tarjeta__estado">
                <span className={estadoClase(catalogo.estado)}>
                  {catalogo.estado}
                </span>
                <span className="mcatalogo-cantidad">
                  <Megaphone size={14} />
                  {catalogo.promociones.length} promociones
                </span>
              </div>

              <p>{catalogo.descripcion}</p>

              <div className="mcatalogo-fechas">
                <CalendarDays size={15} />
                <span>{catalogo.inicio ? new Date(`${catalogo.inicio}T12:00:00`).toLocaleDateString('es-MX') : 'Sin fecha'} – {catalogo.fin ? new Date(`${catalogo.fin}T12:00:00`).toLocaleDateString('es-MX') : 'Sin fecha'}</span>
              </div>

              <div className="mcatalogo-acciones">
                <button
                  type="button"
                  className="mcatalogo-accion secundaria"
                  onClick={() => abrirDetalle(catalogo)}
                  disabled={procesando}
                >
                  <Eye size={15} />
                  Ver
                </button>

                <button
                  type="button"
                  className="mcatalogo-accion secundaria"
                  onClick={() => abrirEdicion(catalogo)}
                  disabled={procesando || !disponibilidadHabilitada}
                >
                  <Pencil size={15} />
                  Editar
                </button>

                {catalogo.estado !== 'Publicado' && (
                  <button
                    type="button"
                    className="mcatalogo-accion publicar"
                    onClick={() => prepararPublicacion(catalogo)}
                    disabled={procesando || !disponibilidadHabilitada}
                  >
                    <Send size={15} />
                    Publicar
                  </button>
                )}

                {catalogo.estado === 'Publicado' && (
                  <button
                    type="button"
                    className="mcatalogo-accion secundaria"
                    onClick={() => void cambiarEstado(catalogo, 'Inactivo')}
                    disabled={procesando || !disponibilidadHabilitada}
                  >
                    <X size={15} />
                    Desactivar
                  </button>
                )}

              </div>
            </div>
          </article>
        ))}

        {!cargando && disponibilidadHabilitada && catalogosFiltrados.length === 0 && (
          <div className="mcatalogo-vacio">
            <BookOpen size={35} />
            <strong>No hay temporadas para mostrar</strong>
            <span>
              {catalogos.length === 0
                ? 'Aún no existen temporadas registradas en el sistema.'
                : 'Prueba con otro filtro.'}
            </span>
          </div>
        )}
      </section>

      {/* MODAL PARA CREAR O EDITAR */}
      {modalAbierto && (
        <div className="mcatalogo-overlay" onMouseDown={(e) => {
          if (e.target === e.currentTarget) setModalAbierto(false)
        }}>
          <section className="mcatalogo-modal">
            <header className="mcatalogo-modal__cabecera">
              <div>
                <span>ADMINISTRACIÓN</span>
                <h2>{editando !== null ? 'Editar temporada' : 'Crear temporada'}</h2>
              </div>
              <button type="button" onClick={() => setModalAbierto(false)} aria-label="Cerrar">
                <X size={20} />
              </button>
            </header>

            <form onSubmit={guardarCatalogo}>
              <label className="mcatalogo-campo">
                Nombre de la temporada
                <input
                  required
                  maxLength={120}
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Temporada de Navidad 2026"
                />
              </label>

              <div className="mcatalogo-campos-dobles">
                <label className="mcatalogo-campo">
                  Fecha de inicio
                  <input
                    type="date"
                    required
                    value={inicio}
                    onChange={(e) => setInicio(e.target.value)}
                  />
                </label>

                <label className="mcatalogo-campo">
                  Fecha de finalización
                  <input
                    type="date"
                    required
                    min={inicio || undefined}
                    value={fin}
                    onChange={(e) => setFin(e.target.value)}
                  />
                </label>
              </div>

              <div className="mcatalogo-seleccion">
                <strong>Promociones incluidas por vigencia</strong>
                <small>
                  Solo se mostrarán promociones reales registradas en el
                  sistema cuyas fechas coincidan con esta temporada.
                </small>
              </div>

              <footer className="mcatalogo-modal__acciones">
                <button
                  type="button"
                  className="mcatalogo-cancelar"
                  onClick={() => {
                    setModalAbierto(false)
                    limpiarFormulario()
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="mcatalogo-guardar"
                  disabled={procesando || !disponibilidadHabilitada}
                >
                  <Check size={17} />
                  {procesando
                    ? 'Guardando...'
                    : editando !== null
                      ? 'Guardar cambios'
                      : 'Crear temporada'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {/* MODAL DE DETALLE */}
      {modalDetalle && catalogoActual && (
        <div className="mcatalogo-overlay" onMouseDown={(e) => {
          if (e.target === e.currentTarget) setModalDetalle(false)
        }}>
          <section className="mcatalogo-modal mcatalogo-modal--detalle">
            <header className="mcatalogo-modal__cabecera">
              <div>
                <span>DETALLE DE TEMPORADA</span>
                <h2>{catalogoActual.nombre}</h2>
              </div>
              <button type="button" onClick={() => setModalDetalle(false)} aria-label="Cerrar">
                <X size={20} />
              </button>
            </header>

            <p className="mcatalogo-detalle-descripcion">
              {catalogoActual.descripcion}
            </p>

            <div className="mcatalogo-detalle-datos">
              <div>
                <small>Temporada</small>
                <strong>{catalogoActual.nombre}</strong>
              </div>
              <div>
                <small>Estado</small>
                <strong>{catalogoActual.estado}</strong>
              </div>
              <div>
                <small>Promociones</small>
                <strong>{catalogoActual.promociones.length}</strong>
              </div>
            </div>

            <h3 className="mcatalogo-detalle-titulo">Promociones incluidas</h3>

            <div className="mcatalogo-detalle-lista">
              {catalogoActual.promociones.length > 0 ? (
                catalogoActual.promociones.map((promo) => (
                  <article key={promo.id}>
                    <span><Megaphone size={17} /></span>
                    <div>
                      <strong>{promo.nombre}</strong>
                      <small>{promo.descripcion}</small>
                      <small>{promo.vigencia}</small>
                      <b>{promo.beneficio}</b>
                    </div>
                  </article>
                ))
              ) : (
                <p>Este catálogo todavía no contiene promociones.</p>
              )}
            </div>

            <footer className="mcatalogo-modal__acciones">
              <button
                type="button"
                className="mcatalogo-cancelar"
                onClick={() => setModalDetalle(false)}
              >
                Cerrar
              </button>
              <button
                type="button"
                className="mcatalogo-guardar"
                onClick={() => {
                  setModalDetalle(false)
                  abrirEdicion(catalogoActual)
                }}
              >
                <Pencil size={16} />
                Editar temporada
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}
