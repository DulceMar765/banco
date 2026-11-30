# BANUAT · Plataforma Integral de Gestión Bancaria para Cooperativa Financiera

Plataforma integral de gestión bancaria (ahorro, inversión, préstamos, atención en sucursal y cobranza) con trazabilidad contable estricta, persistencia real en MySQL y auditoría inmutable.

---

## 🏛️ Arquitectura y Documentación Base

- **`server/`:** Backend API en **Node.js + Express + TypeScript + Prisma ORM + MySQL 8.0 / MariaDB 10.4+**.
- **`web-interna/`:** Frontend de operación de sucursal y portal de socio en **React 19 + TypeScript + Vite + Lucide Icons**.
- **[`AGENTS.md`](./AGENTS.md):** Reglas de arquitectura, parámetros de negocio y directrices obligatorias para desarrollo e IA.
- **[`docs/mapa-roles-bd.md`](./docs/mapa-roles-bd.md):** Mapa técnico de roles, vistas, endpoints y las 56 tablas reales de la base de datos.
- **[`docs/RESUMEN-AVANCE-Y-PLAN-TRABAJO.md`](./docs/RESUMEN-AVANCE-Y-PLAN-TRABAJO.md):** Estado actual del proyecto, resultados logrados, proyecciones por fase y metodología de trabajo para todo el equipo.

---

## 🚀 Puesta en Marcha para el Equipo

### 1. Configurar credenciales locales (`server/.env`)

En `server/`, copia `.env.example` a `.env` (nunca subas `.env` a Git):

```bash
cd server
cp .env.example .env
```

Edita `DATABASE_URL` apuntando a tu instancia local sobre la base **`cooperativa_financiera`**.

### 2. Instalar dependencias y preparar MySQL

#### Opción A — Actualizar una base de datos existente SIN perder datos (Recomendada)

```bash
cd server
npm install
npm run db:migrate        # Aplica enums, columnas JSON y triggers de forma no destructiva
npx prisma generate       # Regenera cliente Prisma
```

#### Opción B — Instalación limpia desde cero (destruye datos previos si existieran)

```bash
cd server
npm install
npm run db:init           # Ejecuta cooperativa_financiera_mysql.sql + prisma db pull + generate
npm run seed:test         # Carga sucursal, usuarios de prueba, productos y catálogos iniciales
```

En `web-interna/`:

```bash
cd web-interna
npm install
```

## Inicio de todo el proyecto con Docker

Requiere Docker Desktop con Docker Compose. Desde la raiz del repositorio, crea el archivo local de variables y cambia las contrasenas de ejemplo:

```powershell
Copy-Item .env.docker.example .env.docker
```

Inicia MySQL, la API y la web:

```powershell
docker compose --env-file .env.docker up --build -d
docker compose --env-file .env.docker ps
```

- Web interna: [http://localhost:5173](http://localhost:5173)
- API: [http://localhost:3001/api/health](http://localhost:3001/api/health)
- MySQL desde el equipo anfitrion: `127.0.0.1:3307` (configurable con `MYSQL_HOST_PORT`)

En un volumen MySQL nuevo, Docker carga el esquema desde `server/cooperativa_financiera_mysql.sql`. Al iniciar `api`, el contenedor aplica automáticamente `npm run db:migrate` (migración no destructiva de columnas JSON, enums, `product_requirements` y triggers) y sincroniza en vivo los cambios de `server/src` y `web-interna/src`. Para agregar los datos de prueba y cuentas de roles, ejecuta el seeder una sola vez:

```powershell
docker compose --env-file .env.docker --profile seed run --rm seed
```

Si deseas ejecutar manualmente la migración no destructiva sobre un volumen existente:

```powershell
docker compose --env-file .env.docker --profile migrate run --rm migrate
```

La base persiste en el volumen `mysql_data`; `docker compose down` lo conserva. **No uses `docker compose down -v` si necesitas conservar esos datos.**

---

## 💻 Ejecución en Desarrollo

Abre **dos terminales**:

1. **Backend (`http://localhost:3001`):**
   ```bash
   cd server
   npm run dev
   ```
   Healthcheck: `http://localhost:3001/api/health`

2. **Frontend (`http://localhost:5173`):**
   ```bash
   cd web-interna
   npm run dev
   ```

---

## 👥 Credenciales de Prueba Sembradas (`seed:test`)

| Rol / Vista | Código en BD | Correo | Contraseña |
| :--- | :--- | :--- | :--- |
| **Administrador** | `ADMIN` | `admin@banuat.local` | `Admin123!` |
| **Supervisor** | `SUPERVISOR` | `supervisor@banuat.local` | `Banuat123!` |
| **Ejecutivo de Escritorio** | `EXECUTIVE` | `ejecutivo@banuat.local` | `Ejecutivo123!` |
| **Cajero** | `CASHIER` | `cajero@banuat.local` | `Cajero123!` |
| **Recepción / Canalización** | `ROUTING` | `recepcion@banuat.local` | `Recepcion123!` |
| **Socio / Cliente** | `CUSTOMER` | `cliente@banuat.local` | `Cliente123!` |

*(Las cuentas adicionales de **Cobranza (`COLLECTIONS`)** y personal operativo pueden crearse directamente desde **Administración → Trabajadores**).*

---

## 🧪 Pruebas y Control de Calidad

Antes de realizar cualquier commit, verifica ambos frentes con el backend y MySQL activos:

### Backend (`server/`)

```bash
cd server
npm run build
npm run test:all          # Ejecuta test:endpoints + test:requerimientos + test:admin
```

Suites individuales disponibles:
- `npm run test:endpoints` — Salud MySQL, login, modificaciones acumulativas, autorización de préstamos, cobranza, productos, reportes y lealtad.
- `npm run test:requerimientos` — Inscripción universal a lealtad, puntos por ahorro/abono, idempotencia, beneficios y restricción de desembolsos.
- `npm run test:admin` — Batería de verificación `AUD-001` a `AUD-007` (sincronización clientes/cuentas, alta multirrol, productos entre roles, persistencia de disponibilidad por área, promociones/notificaciones, auditoría real y reportes con actor).

### Frontend (`web-interna/`)

```bash
cd web-interna
npm run test:frontend     # Compilación TypeScript (tsc -b) + Vite build + Oxlint
```

---

## 🛡️ Reglas Obligatorias de Integridad

1. **Conservación del esquema:** Mantener la estructura de **56 tablas** sin crear tablas duplicadas; cualquier ajuste debe documentarse en `cooperativa_financiera_mysql.sql`, `schema.prisma` y `scripts/migrate-non-destructive.ts`.
2. **Inmutabilidad contable:** Jamás actualizar `accounts.balance` directamente; todo movimiento se registra vía `financial_transactions` + `account_movements`. Prohibido ejecutar `DELETE` físicos en tablas operativas o de auditoría.
3. **Trazabilidad obligatoria:** Toda mutación en backend debe usar `resolveActorUserId`, `setMysqlSessionActor` y `writeAuditLog` (`server/src/utils/systemState.ts`).
4. **Compatibilidad MySQL / MariaDB:** Collation `utf8mb4_unicode_ci`, sin `JSON_TABLE()`, serializando `BigInt` con `serializeData()` antes de responder JSON.
