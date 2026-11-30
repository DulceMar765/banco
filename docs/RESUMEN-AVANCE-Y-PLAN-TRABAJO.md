# BANUAT · Resumen de Avance, Resultados y Plan de Trabajo del Equipo

> **Propósito de este documento:** Servir como punto de referencia único y actualizado para que todo el equipo de desarrollo se coordine al continuar las correcciones, pruebas e integración de módulos sobre la plataforma BANUAT.  
> **Principio rector:** Funcionalidad real de punta a punta, comunicación efectiva entre roles y persistencia real en MySQL (`cooperativa_financiera`), sin datos simulados en memoria ni tablas duplicadas.

---

## 1. Diagnóstico Base y Estrategia sobre la Base de Datos

El proyecto cuenta con una base relacional amplia en MySQL (**56 tablas**, triggers, vistas y procedimientos en `server/cooperativa_financiera_mysql.sql`) sincronizada con Prisma (`server/prisma/schema.prisma`), un backend Express en `server/` y un frontend React en `web-interna/`.

### Acuerdos técnicos adoptados para trabajar sin frenar por el esquema
1. **No crear tablas nuevas ni duplicadas:** Se conserva el modelo de 56 tablas existente para evitar romper triggers, llaves foráneas o scripts de equipo.
2. **Migraciones estrictamente no destructivas:** Cualquier ajuste incremental de `ENUM`, columnas auxiliares o triggers se aplica mediante `npm run db:migrate` (`server/scripts/migrate-non-destructive.ts`), conservando los datos locales y actualizando también `cooperativa_financiera_mysql.sql` para instalaciones nuevas.
3. **Transparencia de trazabilidad:** Toda operación administrativa u operativa debe identificar al usuario autenticado (`app_user_id`), pasarlo a MySQL (`SET @app_user_id`) cuando intervengan triggers y escribir/leer sobre `audit_logs`.

---

## 2. Resultados Logrados y Verificados (Fase 1 · Rol Administrador e Infraestructura)

Se ejecutó la auditoría integral sobre el rol **Administrador (`ADMIN`)** y su comunicación real con los demás roles, resolviendo al 100% los 7 hallazgos reportados (`AUD-001` a `AUD-007`) y verificándolos contra MySQL en vivo.

### 2.1 Infraestructura transversal incorporada
* **[`server/src/utils/systemState.ts`](../server/src/utils/systemState.ts):**
  * `resolveActorUserId` y `setMysqlSessionActor`: identifican al usuario autenticado desde cabeceras/cuerpo (`x-user-id`, `x-user-email`) y propagan `@app_user_id` hacia los triggers MySQL.
  * `writeAuditLog` con `SELECT CONNECTION_ID()`: reemplaza el bloqueo anterior que dependía de `AUDIT_CONNECTION_ID` en `.env` (motivo por el que no se guardaban eventos administrativos en `audit_logs`).
  * `getSystemConfig` / `saveSystemConfig`: persiste configuración institucional y **disponibilidad de catálogos por área** en `branches.settings_json` (con recuperación desde `audit_logs`), eliminando la pérdida de estado al reiniciar Express.
  * `sanitizeErrorMessage`: traduce errores de triggers (`SQLSTATE 45000`) y restricciones Prisma en respuestas HTTP `400/409` legibles sin filtrar trazas internas (`stack trace`).
  * `normalizeWorkerRoleMeta`: unifica códigos canónicos SQL (`ADMIN`, `SUPERVISOR`, `EXECUTIVE`, `CASHIER`, `ROUTING`, `COLLECTIONS`) y etiquetas de puesto.
* **[`web-interna/src/services/auth.ts`](../web-interna/src/services/auth.ts):**
  * Interceptor global sobre `fetch` hacia `/api/*` para adjuntar automáticamente `x-user-id`, `x-user-email` y `x-user-role` de la sesión activa (`banuat_sesion`), garantizando que todas las pantallas identifiquen al actor sin duplicar código en cada componente.

### 2.2 Resultados de la batería `AUD-001` a `AUD-007`

| ID | Módulo | Situación resuelta | Evidencia verificada en BD / API |
| :--- | :--- | :--- | :--- |
| **AUD-001** | Administración → Clientes | Sincronización bidireccional entre `customers.status`, `accounts.status`, `app_users.is_enabled` y `loyalty_accounts.status` en `PATCH /api/admin/clientes/:id/estado`, nuevo `PATCH /api/admin/cuentas/:id/estado` y trigger `trg_accounts_after_update`; botón Reactivar añadido en UI. | Suspender cliente bloquea cuenta (`BLOCKED`) y acceso; bloquear cuenta por API o SQL actualiza `customers.status = 'BLOCKED'`. |
| **AUD-002** | Administración → Trabajadores | Mapeo corregido hacia códigos reales de `roles` (`SUPERVISOR`, `EXECUTIVE`, `CASHIER`, `ROUTING`, `COLLECTIONS`, `ADMIN`) + soporte de login para `COLLECTIONS` (`COBRANZA`). | 5/5 puestos operativos creados en `employees` + `app_users` y autenticados en `/api/auth/login`. |
| **AUD-003** | Productos (Multi-rol) | Validación estricta de nombre, descripción, montos (> 0, mín ≤ máx), tasa (0.01%–100%) y plazo; catálogo sincronizado entre Admin, Supervisor (`/api/productos`), Ejecutivo (`/api/escritorio/productos`), Socio (`/api/socio/productos`) y Recepción (`RequisitosRecepcion.tsx`). | Entradas inválidas rechazadas con HTTP `400`; productos `Crédito` e `Inversión` visibles inmediatamente en los demás roles. |
| **AUD-004** | Catálogos (Disponibilidad) | `disponibilidadCatalogos` persistida en `branches.settings_json` y aplicada en endpoints de `Recepción` (`/api/turnos/catalogo-tramites`), `Escritorio` (`/api/escritorio/productos` y `POST /solicitudes`), `Clientes` (`/api/socio/productos`, `/beneficios`) y `Supervisor` (`/api/catalogos/temporadas`, `/api/productos`, `/api/lealtad/catalogo`). | Al pausar áreas, persiste en BD tras reinicio y bloquea catálogos por área; al reactivar, se restablecen. |
| **AUD-005** | Promociones | Validación estricta de formato `AAAA-MM-DD`, calendario real y rango de años (`2000–2100`); validación alfabética de título/descripción; envío idempotente a `customer_notifications` (`notification_type = 'PROMOTION'`) al crear/activar promoción; conexión de `ModuloPromociones.tsx` y `BeneficiosCliente.tsx`. | Fechas como `99999-12-31` o `2026-02-31` devuelven `400` sin error 500 Prisma; notificación entregada a socios activos y visible en portal. |
| **AUD-006** | Auditoría de Promociones | Triggers `trg_promotions_after_insert` y `trg_promotions_after_update` + registro explícito vía `writeAuditLog` con `actor_user_id` real y `CONNECTION_ID()`. | Eventos `INSERT` y `UPDATE` de promociones registrados en `audit_logs` con `actor_user_id` del Admin y visibles en Auditoría. |
| **AUD-007** | Reportes (Admin y Supervisor) | `/api/admin/reportes` y `/api/reportes/operaciones` + `/resumen` cruzan actores (`app_users` → `employees` → `roles`) y registros de `audit_logs`, incluyendo `bitacoraCambios` y filtros por fecha, puesto y empleado. | Reportes muestran quién realizó cada alta, operación o autorización, y qué evento auditado respalda el cambio. |

### 2.3 Estado actual de pruebas y compilación
* `server`: `npm run build` (`tsc`) sin errores; suites vigentes `test:endpoints`, `test:requerimientos` y `test:admin` pasando al 100%.
* `web-interna`: `npm run test:frontend` (`tsc -b && vite build` y `oxlint`) con **0 errores**.

---

## 3. Mapa de Brechas Restantes y Proyecciones Esperadas

La base técnica para **Admin** quedó estabilizada. A continuación se detallan las siguientes fases proyectadas para completar la funcionalidad real en los demás roles del sistema:

### Fase 2 · Seguridad y Control de Acceso Real (Prioridad Alta)
* **Situación actual:** Como documenta [`docs/mapa-roles-bd.md`](./mapa-roles-bd.md), el backend monta los routers en `server/src/index.ts` sin middleware global de autenticación ni validación de `role_permissions`. Las cabeceras `x-user-id` / `x-user-role` ya viajan desde el frontend.
* **Proyección esperada:**
  1. Emitir token firmado (JWT o sesión validada) en `POST /api/auth/login`.
  2. Crear middleware `requireAuth` y `requireRole(...)` en Express consultando `app_user_roles` / `role_permissions` en MySQL.
  3. Validar todas las rutas sensibles (`/api/admin/*`, `/api/prestamos/*/autorizar`, `/api/caja/*`, `/api/cobranza/*`) para impedir llamadas directas sin rol autorizado.

### Fase 3 · Supervisor (`SUPERVISOR`): Completado y Verificado en `feat/supervisor-correcciones`
* **Cambios implementados y verificados en MySQL:**
  1. `POST /api/clientes/:id/modificaciones`: Actualiza directamente en `customers` / `customer_income_records` los campos permitidos (`telefono`, `correo`, `direccion`, `ingresos`, `estado`) y registra condiciones contractuales (`Tasa de Interés Anual`, `Frecuencia de pago`, `Fecha límite de pago`, `Monto de cuota`, `Plazo`) en `audit_logs` con `actor_user_id` real y `connection_id`.
  2. `POST /api/prestamos/:id/autorizar`: Evalúa capacidad de pago y regla de corte de fin de mes (`fechaContableDeAutorizacion`: si se autoriza el último día del mes, la fecha contable pasa al día 1 del mes siguiente), mantiene la restricción de desembolso (`DESEMBOLSOS_HABILITADOS = false`), crea registro en `loans` / `loan_applications` y registra trazabilidad en `audit_logs` + notificación al socio.
  3. `GET/POST/PUT /api/catalogos/temporadas`, `GET/POST /api/lealtad/catalogo` y `GET/POST/PATCH /api/productos`: Respetan la disponibilidad del área `Supervisor` (`branches.settings_json`) y escriben trazabilidad real en `audit_logs`.
  4. `POST /api/cobranza/:id/decision`, `GET /api/cobranza/historial`, `GET /api/cobranza/exportar`: Calculan mora en días hábiles (`business_calendar`), registran decisiones con actor real en `audit_logs` y generan paquete mensual de exportación.
* **Estado de pruebas:** `test:endpoints` (14/14), `test:requerimientos` (aprobado), `test:admin` (`AUD-001` a `AUD-007`, 7/7), `test-supervisor.ts` (19/19) y `test:frontend` (0 errores).
* **Pendiente futuro fuera del alcance de esta rama:** El simulador de **Proyección Financiera** (`projection_models`, `projection_scenarios`, `projection_results`) permanece para una rama dedicada (`feat/proyecciones`).

#### Matriz de Conexiones Reales entre Supervisor y Demás Roles (Para Equipo y Agentes)

| Rol conectado | Qué envía / afecta **Supervisor → Rol** (Tablas / Endpoints) | Qué envía / afecta **Rol → Supervisor** (Tablas / Endpoints) |
| :--- | :--- | :--- |
| **Administrador (`ADMIN`)** | • Todo cambio en clientes (`POST /api/clientes/:id/modificaciones`), préstamos (`POST /api/prestamos/:id/autorizar`), cobranza (`POST /api/cobranza/:id/decision`), temporadas (`POST/PUT /api/catalogos/temporadas`) y recompensas (`POST /api/lealtad/catalogo`) escribe en `audit_logs` con `actor_user_id` real y aparece en `GET /api/admin/auditoria` y `GET /api/admin/reportes`.<br>• Cambios en `ModuloProductos` (`POST/PATCH /api/productos`) y `ModuloPromociones` (`/api/admin/promociones`) actualizan `financial_products` y `promotions` compartidas. | • `PATCH /api/admin/clientes/:id/estado` activa/bloquea clientes en `customers`/`accounts`, visible en `ModuloClientes` y `ModuloPrestamos`.<br>• `PATCH /api/admin/catalogos/disponibilidad` con `area: "Supervisor"` habilita o bloquea `/api/catalogos/temporadas`, `/api/productos?area=Supervisor` y `/api/lealtad/catalogo`.<br>• `POST/PATCH /api/admin/productos` y `/promociones` se reflejan de inmediato en `ModuloProductos` y `ModuloPromociones`. |
| **Ejecutivo (`EXECUTIVE`)** | • `POST /api/prestamos/:id/autorizar` actualiza `loan_applications.status` (`APPROVED`/`REJECTED`) y `decision_comment`, reflejado en `GET /api/escritorio/solicitudes` (`Solicitudes.tsx` / `Seguimiento.tsx`).<br>• `POST/PATCH /api/productos` y `POST /api/clientes/:id/modificaciones` actualizan `financial_products` y `customers` consultados por `GET /api/escritorio/productos` y `GET /api/escritorio/clientes`. | • `POST /api/escritorio/clientes` y `POST /api/escritorio/solicitudes` crean registros reales en `customers` y `loan_applications` (`SUBMITTED`/`UNDER_REVIEW`) que alimentan la bandeja de `ModuloClientes` y `ModuloPrestamos`.<br>• Su actividad (`audit_logs` y asignaciones) alimenta `ModuloReportes` (`/api/reportes/operaciones` y `/resumen`). |
| **Cajero (`CASHIER`)** | • Préstamos aprobados en `loans` (`APPROVED`) quedan disponibles para recepción de abonos en `Caja` (`POST /api/caja/pago-prestamo`).<br>• Suspensiones de cliente/cuenta (`POST /api/clientes/:id/modificaciones` con `estado`) restringen operaciones sobre cuentas bloqueadas.<br>• Catálogo de recompensas y reglas de puntos (`100 pts = $1 MXN`) rigen los abonos acreditados. | • `POST /api/caja/deposito`, `/retiro` y `/pago-prestamo` registran `financial_transactions`, actualizan `accounts.balance`/`loans.principal_balance` y generan puntos en `loyalty_movements`.<br>• Todo ello alimenta `ModuloReportes`, `ModuloHistorial`, `ModuloCobranza` y `ModuloLealtad` del Supervisor. |
| **Recepción (`ROUTING`)** | • `POST/PATCH /api/productos` actualiza `financial_products` consultado por `RequisitosRecepcion.tsx` (`GET /api/productos`). | • `POST /api/turnos` y cambios de turno en `service_turns` alimentan las métricas de productividad y bitácora en `ModuloReportes` y `ModuloHistorial`. |
| **Socio (`CUSTOMER`)** | • `POST /api/prestamos/:id/autorizar` crea/actualiza `loans` y envía notificación en `customer_notifications` visible en `PagosCliente` / `NotificacionesCliente`.<br>• `ModuloPromociones` (`/api/admin/promociones`) difunde notificaciones `PROMOTION` visibles en `BeneficiosCliente`.<br>• `POST /api/lealtad/catalogo` y `/canjear` actualizan `loyalty_catalog_items` y `loyalty_accounts`/`loyalty_movements` visibles en el portal del socio. | • Altas, solicitudes, pagos y movimientos del socio en `customers`, `accounts`, `financial_transactions` y `loyalty_redemptions` se reflejan en `ModuloClientes`, `ModuloLealtad` y `ModuloReportes`. |

### Fase 4 · Ejecutivo de Escritorio (`EXECUTIVE`) y Recepción (`ROUTING`)
* **Brechas detectadas:**
  1. Las solicitudes desde Escritorio deben soportar formalmente productos de **Inversión y Servicios** mediante `product_applications` (hoy el formulario se centra en préstamos `loan_applications`).
  2. La atención y cierre de turnos en `service_turns` requiere registrar con precisión `assigned_to_user_id` y `handled_by` cuando el personal toma un turno en sala para que el reporte de productividad por puesto mida atenciones reales sin inferencias.
  3. Permitir reenvío y subsanación de expedientes marcados `Con correcciones` hacia Administración.
* **Proyección esperada:** Flujo completo de 7 pasos del Ejecutivo sin fricción, pantallas de turnos sincronizadas en tiempo real y métricas exactas por persona atendida (socio vs. externo).

### Fase 5 · Cajero (`CASHIER`), Cobranza (`COLLECTIONS`) y Socio (`CUSTOMER`)
* **Brechas detectadas:**
  1. **Caja:** Validar apertura y cierre obligatorio con arqueo físico por denominación (`cashier_session_denominations`), generar puntos de lealtad automáticos e idempotentes en cada abono/ahorro procesado desde ventanilla (`financial_transactions` + `loyalty_movements`) y restringir cualquier operación sin `open_cashier_key` activa.
  2. **Cobranza:** Desacoplar o habilitar entrada directa al iniciar sesión con el rol `COLLECTIONS` (`Cobranza`) y validar exportación mensual Excel sin captura manual usando `collection_reports` y `business_calendar`.
  3. **Socio / Cliente:** Conectar el canje directo de catálogo de recompensas en UI (`POST /api/lealtad/canjear`), marcado real de lectura de notificaciones (`read_at`) y registro a eventos de educación financiera (`education_events` / `education_event_attendees`).
* **Proyección esperada:** Operación autónoma por cada rol con trazabilidad contable de extremo a extremo.

---

## 4. Modo de Trabajo y Comunicación del Equipo

Para evitar regresiones y conflictos en la base de datos o en ramas de Git, todo el equipo trabajará bajo las siguientes reglas:

### 4.1 Flujo técnico por tarea o corrección
1. **Consultar mapa y reglas antes de codificar:** Revisar [`AGENTS.md`](../AGENTS.md) y [`docs/mapa-roles-bd.md`](./mapa-roles-bd.md) para ubicar tablas, triggers y restricciones SQL ya existentes antes de abrir un endpoint nuevo.
2. **Cambios de BD sin borrar datos:**
   * Si una tarea requiere ajustar un `ENUM`, columna o trigger, actualizar **ambos**: `server/cooperativa_financiera_mysql.sql` y un paso idempotente en `server/scripts/migrate-non-destructive.ts`.
   * Ejecutar `npm run db:migrate` y `npx prisma generate` tras hacer `git pull`. **No correr `npm run db:init` sobre datos compartidos.**
3. **Uso obligatorio de utilidades compartidas en Backend:**
   * Usar `resolveActorUserId(req)` + `setMysqlSessionActor(tx, actorId)` en transacciones que disparen triggers.
   * Usar `writeAuditLog(...)` cuando la tabla afectada no tenga trigger de auditoría propio.
   * Responder errores con `sanitizeErrorMessage(err, '...')` para no exponer detalles de Prisma/SQL en la API.
4. **Cero datos estáticos o simulados:** Si un módulo aún no tiene datos en BD, mostrar estado vacío real en lugar de arreglos mock locales; cualquier catálogo o configuración debe leerse y guardarse en MySQL.

### 4.2 Flujo de Git y Verificación Pre-Commit
1. **Ramas de trabajo:** Trabajar cada módulo/fase en ramas descriptivas (ej. `feat/rbac-backend`, `fix/caja-arqueo`, `feat/proyecciones`) basadas en `main`.
2. **Checklist antes de hacer commit:**
   ```bash
   # 1. Migrar cambios no destructivos si los hubo
   cd server && npm run db:migrate && npx prisma generate

   # 2. Compilar backend y correr batería completa contra servidor activo
   npm run build
   npm run test:all

   # 3. Compilar y validar linter del frontend
   cd ../web-interna && npm run test:frontend
   ```
3. **Regla de seguridad:** Verificar con `git status` que `server/.env`, `node_modules/` y `dist/` nunca se incluyan en el commit.
4. **Actualizar estado en cada PR/commit:** Documentar en `docs/mapa-roles-bd.md` y en este archivo cualquier endpoint o flujo nuevo que pase de pendiente a verificado.
