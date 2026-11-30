
import { useState, useEffect } from 'react'
import { getApiUrl } from '../../services/auth'
import {
  ArrowLeft,
  Megaphone,
  Plus,
  CalendarDays,
  Gift,
  Percent,
  TrendingUp,
  PiggyBank,
  Tag,
  ClipboardList,
  Clock,
  CheckCircle,
  XCircle,
} from 'lucide-react'

import './ModuloPromociones.css'

type Promocion = {
  id: number
  nombre: string
  tipo: string
  condicion: string
  beneficio: string
  fechaInicio: string
  fechaFin: string
  estado: 'Programada' | 'Activa' | 'Finalizada'
}

export default function ModuloPromociones({
  onVolver,
}: {
  onVolver: () => void
}) {
  const [promociones, setPromociones] = useState<Promocion[]>([])
  const [mostrarFormulario, setMostrarFormulario] = useState(false)

  const [nombre, setNombre] = useState('')
  const [tipo, setTipo] = useState('Ahorro')
  const [condicion, setCondicion] = useState('')
  const [beneficio, setBeneficio] = useState('')
  const [fechaInicio, setFechaInicio] = useState('')
  const [fechaFin, setFechaFin] = useState('')
  const [error, setError] = useState('')
  const [procesando, setProcesando] = useState(false)

  const activas = promociones.filter(p => p.estado === 'Activa').length
  const programadas = promociones.filter(p => p.estado === 'Programada').length
  const finalizadas = promociones.filter(p => p.estado === 'Finalizada').length

  const cargarPromocionesReales = async () => {
    try {
      const res = await fetch(getApiUrl('/api/admin/promociones'))
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'No se pudieron cargar las promociones.')
      }
      if (Array.isArray(data?.promociones)) {
        setPromociones(
          data.promociones.map((p: any) => ({
            id: Number(p.id),
            nombre: String(p.nombre),
            tipo: 'Promoción BANUAT',
            condicion: String(p.descripcion),
            beneficio: String(p.descripcion),
            fechaInicio: String(p.inicio),
            fechaFin: String(p.fin),
            estado:
              p.estado === 'activa'
                ? 'Activa'
                : p.estado === 'programada'
                  ? 'Programada'
                  : 'Finalizada',
          }))
        )
      } else {
        throw new Error('El servidor devolvió una respuesta de promociones inválida.')
      }
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'No se pudieron cargar las promociones.'
      )
    }
  }

  useEffect(() => {
    void cargarPromocionesReales()
  }, [])

  const crearPromocion = async () => {
    setError('')
    if (
      !nombre.trim() ||
      !condicion.trim() ||
      !beneficio.trim() ||
      !fechaInicio ||
      !fechaFin
    ) {
      setError('Completa todos los campos de la promoción.')
      return
    }

    const esFechaValida = (valor: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false
      const [anio, mes, dia] = valor.split('-').map(Number)
      if (anio < 2000 || anio > 2100) return false
      const fecha = new Date(Date.UTC(anio, mes - 1, dia))
      return fecha.toISOString().slice(0, 10) === valor
    }

    if (!esFechaValida(fechaInicio) || !esFechaValida(fechaFin)) {
      setError('Ingresa fechas válidas en formato AAAA-MM-DD y con años entre 2000 y 2100.')
      return
    }

    if (fechaFin < fechaInicio) {
      setError('La fecha de finalización no puede ser anterior al inicio.')
      return
    }

    const hoy = new Date().toISOString().slice(0, 10)
    const estadoInicial = fechaInicio > hoy ? 'programada' : 'activa'

    setProcesando(true)
    try {
      const res = await fetch(getApiUrl('/api/admin/promociones'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: nombre.trim(),
          tipo,
          descripcion: `${beneficio.trim()} · Condición: ${condicion.trim()}`,
          requisitos: condicion.trim(),
          fechaInicio,
          fechaFin,
          estadoInicial,
        }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo guardar la promoción en MySQL.')
      }

      await cargarPromocionesReales()

      setNombre('')
      setTipo('Ahorro')
      setCondicion('')
      setBeneficio('')
      setFechaInicio('')
      setFechaFin('')
      setMostrarFormulario(false)
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'No se pudo guardar la promoción en MySQL.'
      )
    } finally {
      setProcesando(false)
    }
  }

  const eliminarPromocion = async (id: number) => {
    const res = await fetch(getApiUrl(`/api/admin/promociones/${id}/estado`), {
      method: 'PATCH',
    })
    if (res.ok) {
      await cargarPromocionesReales()
    }
  }

  return (
    <main className="mp">
      <header className="mp-encabezado">
        <button
          type="button"
          className="mp-volver"
          onClick={onVolver}
        >
          <ArrowLeft size={16} /> Panel
        </button>

        <div>
          <h1>Gestión de promociones</h1>
          <p>
            Crea, programa y supervisa ofertas y beneficios para los clientes.
          </p>
        </div>

        <button
          type="button"
          className="promo-boton-crear"
          onClick={() => setMostrarFormulario(!mostrarFormulario)}
        >
          <Plus size={17} />
          Nueva promoción
        </button>
      </header>

      {/* Resumen de promociones */}
      <section className="promo-resumen">
        <article className="mp-card promo-indicador">
          <div className="promo-indicador__icono">
            <Megaphone />
          </div>
          <div>
            <span>Total de promociones</span>
            <strong>{promociones.length}</strong>
          </div>
        </article>

        <article className="mp-card promo-indicador">
          <div className="promo-indicador__icono">
            <CheckCircle />
          </div>
          <div>
            <span>Activas</span>
            <strong>{activas}</strong>
          </div>
        </article>

        <article className="mp-card promo-indicador">
          <div className="promo-indicador__icono">
            <CalendarDays />
          </div>
          <div>
            <span>Programadas</span>
            <strong>{programadas}</strong>
          </div>
        </article>

        <article className="mp-card promo-indicador">
          <div className="promo-indicador__icono">
            <Clock />
          </div>
          <div>
            <span>Finalizadas</span>
            <strong>{finalizadas}</strong>
          </div>
        </article>
      </section>

      {/* Crear promoción */}
      {mostrarFormulario && (
        <section className="mp-card promo-formulario">
          <h2>
            <Plus size={19} /> Crear nueva promoción
          </h2>

          {error && <div className="promo-error" role="alert">{error}</div>}

          <div className="promo-campos">
            <label>
              Nombre de la promoción
              <input
                value={nombre}
                onChange={e => setNombre(e.target.value)}
                placeholder="Ej. Ahorra y gana"
              />
            </label>

            <label>
              Tipo de promoción
              <select
                value={tipo}
                onChange={e => setTipo(e.target.value)}
              >
                <option value="Ahorro">Ahorro</option>
                <option value="Inversión">Inversión</option>
                <option value="Préstamo">Préstamo</option>
                <option value="Producto">Producto</option>
                <option value="Temporada">Temporada</option>
              </select>
            </label>

            <label className="promo-campo-completo">
              Condiciones para participar
              <textarea
                value={condicion}
                onChange={e => setCondicion(e.target.value)}
                placeholder="Describe qué debe cumplir el cliente..."
                rows={3}
              />
            </label>

            <label className="promo-campo-completo">
              Beneficio o recompensa
              <input
                value={beneficio}
                onChange={e => setBeneficio(e.target.value)}
                placeholder="Ej. Bicicleta o 10% de descuento en intereses"
              />
            </label>

            <label>
              Fecha de inicio
              <input
                type="date"
                value={fechaInicio}
                onChange={e => setFechaInicio(e.target.value)}
              />
            </label>

            <label>
              Fecha de finalización
              <input
                type="date"
                value={fechaFin}
                onChange={e => setFechaFin(e.target.value)}
              />
            </label>
          </div>

          <div className="promo-acciones">
            <button
              type="button"
              className="promo-boton-cancelar"
              onClick={() => setMostrarFormulario(false)}
              disabled={procesando}
            >
              Cancelar
            </button>

            <button
              type="button"
              className="promo-boton-crear"
              onClick={crearPromocion}
              disabled={procesando}
            >
              {procesando ? 'Guardando...' : 'Crear promoción'}
            </button>
          </div>
        </section>
      )}

      {/* Listado */}
      <section className="mp-card promo-listado">
        <div className="mp-lista__cabecera">
          <div>
            <h2>Promociones registradas</h2>
            <p>Consulta y supervisa las ofertas creadas.</p>
          </div>
        </div>

        {error && !mostrarFormulario && (
          <div className="promo-error" role="alert">{error}</div>
        )}

        {promociones.length === 0 ? (
          <div className="mp-vacio">
            <Gift size={34} />
            <p>No hay promociones registradas.</p>
            <small>
              Cuando crees una promoción, aparecerá aquí con sus condiciones,
              beneficios y periodo de vigencia.
            </small>
          </div>
        ) : (
          <div className="promo-lista">
            {promociones.map(p => (
              <article className="promo-item" key={p.id}>
                <div className="promo-item__icono">
                  {p.tipo === 'Ahorro' ? <PiggyBank /> :
                    p.tipo === 'Inversión' ? <TrendingUp /> :
                      p.tipo === 'Préstamo' ? <Percent /> :
                        p.tipo === 'Producto' ? <Tag /> : <Gift />}
                </div>

                <div className="promo-item__contenido">
                  <div className="promo-item__titulo">
                    <h3>{p.nombre}</h3>
                    <span className={`promo-estado promo-estado--${p.estado.toLowerCase()}`}>
                      {p.estado}
                    </span>
                  </div>

                  <p><strong>Tipo:</strong> {p.tipo}</p>
                  <p><strong>Condiciones:</strong> {p.condicion}</p>
                  <p><strong>Beneficio:</strong> {p.beneficio}</p>
                  <p>
                    <strong>Vigencia:</strong> {p.fechaInicio} al {p.fechaFin}
                  </p>
                </div>

                <button
                  type="button"
                  className="promo-boton-eliminar"
                  onClick={() => eliminarPromocion(p.id)}
                  title="Eliminar promoción"
                >
                  <XCircle size={18} />
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Supervisión */}
      <section className="mp-card promo-supervision">
        <h2>
          <ClipboardList size={19} /> Supervisión de promociones
        </h2>
        <div className="mp-vacio">
          <p>Sin información de participación.</p>
          <small>
            Aquí se podrán consultar los clientes participantes, beneficios
            entregados, productos promocionados y resultados de cada campaña
            cuando se conecte el sistema con la base de datos.
          </small>
        </div>
      </section>
    </main>
  )
}
