# Mapa de roles, funciones y base de datos BANUAT
 
## Alcance y reglas de lectura
 
Este mapa se basa en las pantallas React, servicios frontend, routers Express, llamadas Prisma y los archivos `server/prisma/schema.prisma` y `server/cooperativa_financiera_mysql.sql`. En el backend las 56 tablas del DDL corresponden a los 56 modelos Prisma; los modelos no tienen `@@map` que cambie sus nombres. El inventario CRUD HTTP se refiere a operaciones explícitas de los handlers; los cambios secundarios producidos por triggers o procedimientos se marcan como **DDL**.
 
El rol indicado para una función es el rol al que la interfaz muestra el módulo y cuyas acciones llaman la ruta. **No significa que el servidor limite la ruta a ese rol.** `server/src/index.ts` monta los routers sin middleware de autenticación global; los routers no definen guards de rol. La tabla `role_permissions` está sembrada en SQL, pero no se consulta para autorizar rutas.
 
Abreviaturas: `AD` administrador, `SUP` supervisor, `EJ` ejecutivo, `CJ` cajero, `RC` recepción/canalización, `SOC` socio/cliente y `COB` cobranza. `S/I/U/D` significan SELECT/INSERT/UPDATE/DELETE. Una operación `DDL` puede ejecutarse por un trigger o procedimiento al escribir otra tabla; no se atribuye a un rol si el código no establece quién lo ejecutó.
 
## 1. Resumen general de roles
 
El SQL define siete roles: `ADMIN`, `SUPERVISOR`, `EXECUTIVE`, `CASHIER`, `ROUTING`, `COLLECTIONS` y `CUSTOMER` ([SQL, definición y permisos](../server/cooperativa_financiera_mysql.sql#L1000)). El login lee el rol asignado en `app_user_roles`/`roles`; el frontend transforma esos códigos a las vistas siguientes ([auth.routes.ts](../server/src/routes/auth.routes.ts#L134), [auth.ts](../web-interna/src/services/auth.ts#L70), [App.tsx](../web-interna/src/App.tsx#L21)).
 
| Código en BD | Rol/vista presentada | Funciones visibles |
|---|---|---|
| `ADMIN` | Administrador | Inicio, clientes, trabajadores, operaciones, productos, catálogos, promociones, reportes, auditoría y configuración. |
| `SUPERVISOR` | Supervisor | Préstamos, clientes, promociones, lealtad, catálogos, productos, cobranza, historial y reportes. |
| `EXECUTIVE` | Ejecutivo | Escritorio, alta y directorio de clientes, solicitudes, productos, seguimiento, actividad y mensajes de duda. La carpeta de la pantalla se llama `canalizacion`, pero `App.tsx` la asigna a `ejecutivo`. |
| `CASHIER` | Cajero | Consultas, depósitos, retiros, pagos de préstamos, control de caja e historial. |
| `ROUTING` | Recepción/canalización | Inicio, asignación/consulta de turnos, requisitos e historial de turnos. |
| `COLLECTIONS` | Cobranza | El rol y sus permisos existen en SQL; no hay mapeo de este código en el frontend ni un panel separado. El módulo Cobranza está montado dentro del panel Supervisor. |
| `CUSTOMER` | Socio/cliente | Inicio, perfil, productos, pagos, movimientos, beneficios/promociones, notificaciones y atención al cliente. |
 
En el estado consultado de la base local existen las siete filas de rol, pero no se encontró un usuario asignado a `COLLECTIONS`; el rol no está disponible como acceso funcional separado. Esta observación es una instantánea del entorno, no una garantía sobre otras instalaciones.
 
## 2. Matriz de roles, funciones y tablas
 
### Administrador (`ADMIN`)
 
Los módulos están en [Administrador.tsx](../web-interna/src/pages/admin/Administrador.tsx#L18) y llaman al router `/api/admin` ([admin.routes.ts](../server/src/routes/admin.routes.ts#L343)).
 
| Función/ruta | Operaciones y tablas directas | Envía / recibe |
|---|---|---|
| Inicio, `GET /resumen` | S: `customers`, `loan_applications`, `employees`, `audit_logs`, `financial_transactions` | Lee conteos, personal, actividad y transacciones recientes. |
| Clientes, `GET /clientes`; `PATCH /clientes/:id/estado` | S: `customers`, `accounts`, `customer_documents`, `customer_income_records`, `loyalty_accounts`; U: `customers`, `app_users`; I condicional: `accounts`, `loyalty_accounts`; I audit condicional: `audit_logs` | El PATCH recibe estado; puede activar/desactivar cliente y cuenta vinculada. |
| Trabajadores, `GET/POST /trabajadores`, `PATCH /trabajadores/:id/estado` | S/I/U: `employees`, `app_users`, `app_user_roles`, `roles`; I audit condicional: `audit_logs` | Envía nombre, correo, puesto, estado y contraseña al crear; recibe relación empleado/usuario/rol. |
| Operaciones, `GET /operaciones` | S: `loan_applications`, `financial_transactions`, `service_turns` | Lee bandejas y totales. |
| Productos, `GET/POST /productos`, `PATCH /productos/:id/estado` | S/I/U: `financial_products`; I audit condicional: `audit_logs` | Envía nombre, tipo, descripción, rangos, tasa, plazo y estado. |
| Catálogos, `GET /catalogos`, `POST /catalogos/item`, `POST /catalogos/temporada`, `PATCH /catalogos/disponibilidad` | S/I: `loyalty_catalog_items`, `catalog_seasons`, `financial_products`; U: `loyalty_catalog_items`; disponibilidad vive en memoria, no en una tabla; I audit condicional: `audit_logs` | Envía datos de recompensa/temporada/disponibilidad y recibe catálogo y métricas. |
| Promociones, `GET/POST /promociones`, `PATCH /promociones/:id/estado` | S/I/U: `promotions`; I audit condicional: `audit_logs` | Envía texto, tipo, beneficio y vigencia; recibe estado. La creación no muestra una inserción en `customer_notifications`. |
| Reportes, `GET /reportes` | S: `customers`, `loan_applications`, `financial_transactions`, `employees` | Recibe filtros `fechaInicio`/`fechaFin`; devuelve agregados. |
| Auditoría, `GET /auditoria` | S: `audit_logs`, `app_users` | Lee eventos y usuarios habilitados. |
| Configuración, `GET/PUT /configuracion` | S/U: `branches`; el resto de parámetros/preferencias/notificaciones se mantiene en memoria | Envía datos institucionales y objetos de configuración; los cambios en memoria se pierden al reiniciar. |
| Dudas, `GET/POST /dudas`, `PATCH /dudas/:id/responder` | S/I/U: `customer_notifications`, S: `customers`; I audit condicional: `audit_logs` | Crea una notificación `[DUDA]`, identifica cliente y actualiza respuesta/estado. |
 
Detalle de handlers: [admin.routes.ts](../server/src/routes/admin.routes.ts#L343).
 
### Supervisor (`SUPERVISOR`)
 
El menú del supervisor asigna estos módulos ([PanelSupervisor.tsx](../web-interna/src/pages/supervisor/PanelSupervisor.tsx#L43)).
 
| Función/ruta | Operaciones y tablas directas | Envía / recibe |
|---|---|---|
| Bandeja y autorización, `GET /api/prestamos/solicitudes`, `POST /api/prestamos/:id/autorizar` | S: `loan_applications`, `customers`, `customer_income_records`, `financial_products`, historial de crédito relacionado; I: `loan_approvals`, `audit_logs`; U: `loan_applications` | Envía decisión, motivo y `supervisorId`; recibe solicitud, riesgo y estado. La autorización no crea `loans` ni desembolsa. |
| Expediente/historial, `GET /api/clientes`, `GET /api/clientes/:id/modificaciones`, `POST /api/clientes/:id/modificaciones` | S: `customers`, ingresos, cuentas/productos y `audit_logs`; I: `audit_logs` | El POST guarda campo/anterior/nuevo/motivo en auditoría; **no actualiza `customers`**. |
| Productos financieros, `/api/productos` | S/I/U: `financial_products`; S: `product_requirements` | Envía los campos del catálogo y activa/desactiva productos. |
| Lealtad, `/api/lealtad/resumen`, `/clientes`, `/catalogo`, `/canjear`; rutas admin para artículos | S/I/U: `customers`, `accounts`, `loyalty_accounts`, `financial_transactions`, `loyalty_movements`, `loyalty_redemptions`, `loyalty_catalog_items`, `suppliers`, `catalog_seasons`; ver detalle de efectos DDL en §3 | Puede procesar puntos/canjear; los GET `/resumen` y `/clientes` también causan inscripción/procesamiento. |
| Promociones y temporadas | S/I/U: `promotions`, `catalog_seasons`; I audit condicional: `audit_logs` | Mismas rutas `/api/admin/promociones` y `/api/admin/catalogos/...` usadas por administración. |
| Cobranza, `GET /api/cobranza`, `POST /:id/decision`, `GET /exportar` | S/U: `collection_cases`, relaciones de préstamo; I audit: `audit_logs` | Envía clasificación/decisión, plazo, motivo y `supervisorId`; consulta cartera y exporta filas. El handler no valida que el actor sea supervisor. |
| Historial/reportes | S: `/api/reportes/operaciones`, `/api/admin/reportes`, `/api/admin/resumen` | Feed y agregados derivados de operaciones; `GET /reportes/operaciones` no acepta filtros aunque el comentario los mencione. |
 
Detalle: [prestamos.routes.ts](../server/src/routes/prestamos.routes.ts#L48), [clientes.routes.ts](../server/src/routes/clientes.routes.ts#L12), [lealtad.routes.ts](../server/src/routes/lealtad.routes.ts#L12), [cobranza.routes.ts](../server/src/routes/cobranza.routes.ts#L12), [reportes.routes.ts](../server/src/routes/reportes.routes.ts#L12).
 
### Ejecutivo (`EXECUTIVE`)
 
El flujo de pantalla está en [Escritorio.tsx](../web-interna/src/pages/canalizacion/Escritorio.tsx#L45) y el servicio en [escritorio.ts](../web-interna/src/services/escritorio.ts).
 
| Función/ruta | Operaciones y tablas directas | Envía / recibe |
|---|---|---|
| Inicio/directorio, `GET /api/escritorio/resumen`, `GET /clientes` | S/count: `customers`, `loan_applications`, `service_turns`, `accounts`, ingresos y documentos relacionados | Recibe métricas, clientes, cuentas, ingreso y solicitudes recientes. |
| Registrar socio, `POST /api/escritorio/clientes` | S para duplicados; I: `customers`, `app_users`, `app_user_roles`, `customer_income_records`/documentos opcionales, `accounts`, `loyalty_accounts`, `audit_logs`; secuencia de cuenta actualizada; producto de respaldo condicional | Envía nombre, correo, contraseña, teléfono, RFC/CURP, domicilio, ingreso, documentos y ejecutivo opcional; recibe cliente/cuenta/estado. |
| Productos y solicitudes, `GET /productos`, `GET/POST /solicitudes` | S: `financial_products`, `customers`, `customer_income_records`, usuarios relacionados; I: `loan_applications` | Envía IDs de cliente/producto, monto, plazo, motivo y ejecutivo opcional; devuelve solicitud y evaluación preliminar. |
| Seguimiento | S: `loan_applications` y relaciones | Consulta estado/resolución producidos por supervisión. |
| Actividad, `GET /actividad` | S: últimas filas de `customers` y `loan_applications` | La lista se sintetiza de altas/solicitudes; **no consulta `audit_logs`**, por lo que no es un historial completo e inmutable. |
| Mensajes de duda | S/I/U mediante `/api/admin/dudas` | Lee y responde notificaciones; usa el mismo endpoint administrativo que el panel admin. |
 
Detalle: [escritorio.routes.ts](../server/src/routes/escritorio.routes.ts#L90).
 
### Cajero (`CASHIER`)
 
Menú en [PanelCajero.tsx](../web-interna/src/pages/cajero/PanelCajero.tsx#L22).
 
| Función/ruta | Operaciones y tablas directas | Envía / recibe |
|---|---|---|
| Estado/resumen/historial, `GET /sesion-activa`, `/resumen`, `/movimientos` | S: `cashier_sessions`, `financial_transactions`, `customers`, `account_movements` | Recibe turno, montos y últimos 50 movimientos. |
| Consulta cuenta/préstamos, `GET /consulta-cuenta/:termino`, `/prestamos-activos` | S: `accounts`, `customers`, `loans`, `financial_transactions` y productos relacionados | Envía número/cuenta/búsqueda; recibe titular, saldo, deuda e historial. |
| Apertura, `POST /apertura` | S: sesión abierta/sucursal/usuario; I: `cashier_sessions` | Envía fondo inicial, notas y cajero opcional. |
| Cierre, `POST /cierre` | S: sesión/transacciones; U: `cashier_sessions` | Envía efectivo contado, notas y cerrador opcional; devuelve esperado y diferencia. El handler HTTP no llama a `sp_close_cashier_session`. |
| Depósito/retiro, `POST /deposito`, `/retiro` | S: cuenta/socio/sesión; I/U: `financial_transactions`, I: `account_movements`; el trigger DDL actualiza `accounts.balance` e inserta auditoría | Envía número de cuenta, importe y notas; devuelve folio/saldo. |
| Pago de préstamo, `POST /pago-prestamo` | S: préstamo/socio/sesión; I: `financial_transactions`, `loan_payments`, `audit_logs`, `loyalty_movements`; U: `loans`, `loyalty_accounts` si existe | Envía préstamo/referencia, importe y notas; devuelve folio, saldo y puntos. |
 
Detalle: [caja.routes.ts](../server/src/routes/caja.routes.ts#L11).
 
### Recepción/canalización (`ROUTING`)
 
Pantallas en [Recepcion.tsx](../web-interna/src/pages/recepcion/Recepcion.tsx#L12), [TurnosRecepcion.tsx](../web-interna/src/pages/recepcion/TurnosRecepcion.tsx) y [HistorialTurnos.tsx](../web-interna/src/pages/recepcion/HistorialTurnos.tsx).
 
| Función/ruta | Operaciones y tablas directas | Envía / recibe |
|---|---|---|
| Requisitos/catálogos, `GET /api/turnos/catalogo-tramites` | S: `turn_types` | Recibe prioridad, área y requisitos expuestos por el handler. |
| Lista/resumen/historial, `GET /api/turnos`, `/resumen` | S: `service_turns`, tipos, clientes y usuarios asignados | Envía filtros de fecha/búsqueda; recibe cola e indicadores. |
| Crear turno, `POST /api/turnos` | S: `turn_types`, `branches`, cliente opcional; I: `service_turns` | Envía nombre, tipo de persona, tipo de trámite y área; recibe código/área de turno. |
 
No hay handler HTTP de UPDATE de turno en `turnos.routes.ts`: los cambios de estado/llamado no tienen persistencia demostrable por estas rutas.
 
### Cobranza (`COLLECTIONS`)
 
SQL define `COLLECTIONS` y permisos `collections.manage`, `customers.read`, `reports.read`, pero no se observa un panel frontend separado ni una asignación de ese código en `auth.ts`. El único módulo de UI que llama a `/api/cobranza` está dentro de `PanelSupervisor`. Por ello, las rutas de cobranza se listan como funciones del **módulo**; no se puede atribuir su ejecución a un usuario `COLLECTIONS` a partir del frontend actual.
 
| Función/ruta | Operaciones y tablas directas |
|---|---|
| Cartera, `GET /api/cobranza` | S: `collection_cases`, `loans`, `loan_applications`, `customers`. |
| Decisión, `POST /api/cobranza/:id/decision` | S/U: `collection_cases`; I: `audit_logs`. |
| Exportación, `GET /api/cobranza/exportar` | S: cartera/préstamo/cliente; no genera archivo ni inserta reporte en el handler. |
 
El cálculo y persistencia de casos/reportes por días hábiles aparece en procedimientos DDL (`sp_refresh_collection_cases`, `sp_generate_collection_report`), pero no hay llamada desde routers HTTP.
 
### Socio (`CUSTOMER`)
 
El portal está en [Cliente.tsx](../web-interna/src/pages/cliente/Cliente.tsx#L22); usa `fetchSocio`, que agrega correo/ID de cliente a la petición ([auth.ts](../web-interna/src/services/auth.ts#L167)).
 
| Función/ruta | Operaciones y tablas directas | Envía / recibe |
|---|---|---|
| Inicio/resumen, `GET /api/socio/resumen` | S: cuenta, puntos, préstamos y cliente | Recibe saldo, puntos/deuda y proyección. |
| Perfil, `GET /perfil` | S: cliente e ingreso | Devuelve identidad/contacto e ingreso. |
| Productos, `GET /productos` | S: cuentas/préstamos/solicitudes | Devuelve productos asociados y estatus. |
| Pagos, `GET /pagos` | S: préstamos | Devuelve desglose calculado; el handler no lee `loan_installments`. |
| Movimientos, `GET /movimientos` | S: `account_movements`, `financial_transactions`, pagos | Devuelve actividad financiera combinada. |
| Beneficios, `GET /beneficios` | S: búsqueda del socio por identidad; no consulta un catálogo de beneficios en tablas. | La respuesta de conversión/segmentos/beneficios se construye en el handler; no debe confundirse con leer `promotions` o `loyalty_catalog_items`. |
| Notificaciones, `GET /notificaciones` | S: `customer_notifications` | Devuelve notificaciones del cliente. |
| Atención, `POST /api/admin/dudas` | S: `customers`; I: `customer_notifications` | Envía número/email, asunto, categoría y descripción; crea una duda como notificación. |
 
Los endpoints de socio buscan un usuario habilitado con el email enviado en query/header y su cliente activo. El handler no valida ese dato contra una sesión firmada ([socio.routes.ts](../server/src/routes/socio.routes.ts#L13)).
 
## 3. Análisis por tabla
 
La columna “relaciones” enumera las FK explícitas del modelo Prisma (columna local → tabla referenciada.columna); si la tabla no presenta una relación Prisma, se indica `—`. “Sin ruta” significa que no se encontró uso directo en handlers HTTP. Las operaciones de procedimientos y triggers se separan de CRUD por rol.
 
| Tabla exacta (PK) | Interacción directa en la aplicación: rol/función y CRUD | FK declaradas | Dependencia/efecto adicional |
|---|---|---|---|
| `account_interest_accruals` (id) | Sin ruta HTTP. SQL de intereses: `sp_accrue_daily_interest` I; `sp_post_monthly_interest` S/U. | `account_id→accounts.id`; `credited_transaction_id→financial_transactions.id` | Intereses alimentan movimientos/abonos mensuales; no se atribuye a un rol de la UI. [schema:11](../server/prisma/schema.prisma#L11) |
| `account_movements` (id) | CJ depósito/retiro: I; CJ/resumen, cliente/movimientos e historial: S. | `account_id→accounts.id`; `transaction_id→financial_transactions.id` | DDL `trg_account_movements_after_insert` U `accounts.balance` y I `audit_logs`; trigger impide U/D. Procedimientos SQL también la insertan. [schema:32](../server/prisma/schema.prisma#L32) |
| `account_number_sequences` (sequence_name) | EJ alta; ruta general de cliente: S/U para obtener/incrementar el número. | — | `sp_create_account` también la actualiza, pero el router no invoca ese SP. [schema:46](../server/prisma/schema.prisma#L46) |
| `accounts` (id) | EJ alta y AD activación: I; directorios, caja, socio, supervisor y reportes: S; saldo se modifica indirectamente al insertar movimiento. | `created_by_user_id→app_users.id`; `customer_id→customers.id`; `product_id→financial_products.id` | DDL permite cambiar balance solo bajo bandera de ledger y recalcula saldo por `account_movements`; prohíbe D. [schema:52](../server/prisma/schema.prisma#L52) |
| `app_user_roles` (user_id, role_id) | Auth/admin trabajadores/EJ alta: S; AD y EJ: I al asignar rol. | `assigned_by→app_users.id`; `role_id→roles.id`; `user_id→app_users.id` | Trigger DDL audita asignación/eliminación; no hay guard runtime que use permisos. [schema:75](../server/prisma/schema.prisma#L75) |
| `app_users` (id) | Auth: S/U `last_login_at` y, al migrar contraseña heredada, U `password_hash`; AD/EJ: I; AD: U estado; admin/supervisor: S. | `customer_id→customers.id`; `employee_id→employees.id` | FK únicas opcionales socio/empleado; trigger audita y bloquea D físico. [schema:90](../server/prisma/schema.prisma#L90) |
| `audit_logs` (id) | AD consulta; SUP modificaciones, autorizaciones/cobranza; EJ alta; CJ pago; handlers AD pueden I si la conexión de auditoría está configurada. | — (actor_user_id no es FK en Prisma) | Triggers llaman `sp_audit_write`; triggers prohíben U/D. Parte de las escrituras pasa `@app_user_id`, que no se establece en el servidor Express inspeccionado. [schema:127](../server/prisma/schema.prisma#L127), [DDL:1065](../server/cooperativa_financiera_mysql.sql#L1065) |
| `branches` (id) | AD configuración: S/U; caja y turnos: S al abrir sesión/crear turno; resumen AD: S vía empleado. | — | Relacionada inversamente con `employees`, `cashier_sessions`, `service_turns`. [schema:142](../server/prisma/schema.prisma#L142) |
| `business_calendar` (calendar_date) | Sin ruta HTTP. | — | S por `sp_refresh_collection_cases` para contar días hábiles. [schema:155](../server/prisma/schema.prisma#L155) |
| `cashier_session_denominations` (id) | Sin lectura/escritura en rutas actuales. | `session_id→cashier_sessions.id`; `counted_by_user_id→app_users.id` | El modelo contempla arqueo por denominación, pero apertura/cierre HTTP no lo persiste. [schema:162](../server/prisma/schema.prisma#L162) |
| `cashier_sessions` (id) | CJ: GET, I apertura, U cierre; reportes/operaciones: S. | `branch_id→branches.id`; `cashier_user_id→app_users.id`; `opened_by_user_id→app_users.id`; `closed_by_user_id→app_users.id` | Trigger audita y valida unicidad de sesión abierta. `sp_close_cashier_session` existe, pero el handler usa lógica HTTP propia. [schema:178](../server/prisma/schema.prisma#L178) |
| `catalog_seasons` (id) | AD/SUP: S e I temporada; catálogo supervisor: S. | — | Relación inversa desde `loyalty_catalog_items`. [schema:205](../server/prisma/schema.prisma#L205) |
| `collection_cases` (id) | SUP módulo cobranza: S/U; exportación: S. | `assigned_collector_user_id→app_users.id`; `loan_id→loans.id` | Trigger registra auditoría; procedimiento externo puede I/U según vencimientos. No hay UI `COLLECTIONS` separada. [schema:214](../server/prisma/schema.prisma#L214) |
| `collection_report_rows` (id) | Sin ruta HTTP directa. | `customer_id→customers.id`; `loan_id→loans.id`; `report_id→collection_reports.id` | I por `sp_generate_collection_report`; alimenta reporte/exportación SQL. [schema:234](../server/prisma/schema.prisma#L234) |
| `collection_reports` (id) | Sin ruta HTTP directa. | `generated_by_user_id→app_users.id` | I/U por `sp_generate_collection_report`; no se usa el procedimiento desde `/api/cobranza/exportar`. [schema:257](../server/prisma/schema.prisma#L257) |
| `collection_rules` (id) | Sin CRUD HTTP. | — | S por `sp_refresh_collection_cases`; triggers SQL auditan I/U. [schema:271](../server/prisma/schema.prisma#L271) |
| `customer_documents` (id) | EJ alta: I opcional; directorio AD/EJ/SUP: S relacionado. | `customer_id→customers.id`; `uploaded_by→app_users.id` | Las tablas puente de documentos de solicitudes están en el modelo, pero no hay handlers HTTP que las escriban. Trigger DDL audita I/U. [schema:284](../server/prisma/schema.prisma#L284) |
| `customer_income_records` (id) | EJ/alta general: I; cliente, supervisor, ejecutivo, cobranza y reportes: S; no hay formulario/handler de U documentado en estas rutas. | `created_by→app_users.id`; `customer_id→customers.id`; `evidence_document_id→customer_documents.id` | Se usa para capacidad de pago y clasificación de solicitudes; trigger audita I/U y prohíbe D. [schema:307](../server/prisma/schema.prisma#L307) |
| `customer_notifications` (id) | SOC crea dudas vía handler admin: I; AD/EJ/SUP responden: S/U; socio: S. | `customer_id→customers.id`; `promotion_id→promotions.id` | La FK a promoción no demuestra envío automático de promociones; ese fan-out no aparece en los handlers citados. [schema:328](../server/prisma/schema.prisma#L328) |
| `customer_relationships` (id) | Sin ruta HTTP identificada. | `customer_id→customers.id` | Solo relación de expediente declarada. [schema:346](../server/prisma/schema.prisma#L346) |
| `customers` (id) | EJ y alta general: I; AD estado: U; casi todos los roles: S por directorio, caja, riesgo, reportes, socio y turnos. | — | Entidad raíz para cuentas, préstamos, transacciones, ingresos, documentos, lealtad, turnos y notificaciones. Trigger audita; D bloqueado. [schema:360](../server/prisma/schema.prisma#L360) |
| `daily_balance_snapshots` (account_id, snapshot_date) | Sin ruta HTTP. | `account_id→accounts.id` | I por `sp_capture_daily_balance_snapshots`, S para devengo de intereses; DDL impide U/D. [schema:401](../server/prisma/schema.prisma#L401) |
| `debt_sales` (id) | Sin CRUD HTTP identificado. | `collection_case_id→collection_cases.id` | Modelo representa cesión/venta de cartera; no se halló handler ni procedimiento que registre venta. [schema:413](../server/prisma/schema.prisma#L413) |
| `education_event_attendees` (event_id, customer_id) | Sin ruta HTTP identificada. | `event_id→education_events.id`; `customer_id→customers.id` | Relaciona socio y evento; el permiso `events.manage` sembrado no implica implementación. [schema:426](../server/prisma/schema.prisma#L426) |
| `education_events` (id) | Sin ruta HTTP identificada. | `created_by_user_id→app_users.id` | Función de eventos no aparece conectada a un módulo/ruta actual. [schema:439](../server/prisma/schema.prisma#L439) |
| `employees` (id) | AD lista/crea/cambia estado: S/I/U; auth verifica estado; reportes/resumen: S. | `branch_id→branches.id` | Relación uno-a-uno opcional con `app_users`; afecta si login de personal es aceptado. [schema:456](../server/prisma/schema.prisma#L456) |
| `financial_products` (id) | AD/SUP: S/I/U (activar/desactivar); EJ/CJ/cliente: S en catálogo/productos asociados. | — | Referenciada por cuentas y solicitudes; trigger audita y prohíbe cambiar tipo si ya fue usada o borrarla. [schema:474](../server/prisma/schema.prisma#L474) |
| `financial_transactions` (id) | CJ: I/U en depósito, retiro y pago; reportes, socio, caja, lealtad, AD/SUP: S; procedimientos SQL de intereses/pagos también I/U. | `cashier_session_id→cashier_sessions.id`; `customer_id→customers.id`; `product_application_id→product_applications.id`; `processed_by_user_id→app_users.id` | Folio vincula `account_movements`, `loan_payments`, devengos y puntos; trigger audita/valida y D impide. [schema:498](../server/prisma/schema.prisma#L498) |
| `interest_rate_plans` (id) | Sin ruta HTTP identificada. | `created_by_user_id→app_users.id` | S por procedimiento de devengo; trigger audita/valida activación y bloquea D. [schema:531](../server/prisma/schema.prisma#L531) |
| `interest_segments` (id) | Sin ruta HTTP identificada. | `plan_id→interest_rate_plans.id` | S por cálculo de devengo; trigger valida/audita I/U y bloquea D. [schema:550](../server/prisma/schema.prisma#L550) |
| `loan_application_documents` (application_id, document_id) | Sin ruta HTTP identificada. | `application_id→loan_applications.id`; `document_id→customer_documents.id` | Tabla puente declarada, sin CRUD en rutas analizadas. [schema:567](../server/prisma/schema.prisma#L567) |
| `loan_applications` (id) | EJ: I; SUP autoriza: S/U; AD/SUP/reportes/cliente/cobranza: S. | `customer_id→customers.id`; `assigned_executive_user_id→app_users.id`; `product_id→financial_products.id` | `loan_approvals`/`loans` dependen de solicitud; triggers de aprobación/préstamo pueden actualizar estado; no se elimina físicamente. [schema:578](../server/prisma/schema.prisma#L578) |
| `loan_approvals` (id) | SUP endpoint autorizar: I; bandejas: S vía relación. | `loan_application_id→loan_applications.id`; `supervisor_user_id→app_users.id` | Trigger valida y actualiza estado de `loan_applications`; aprobación HTTP no crea `loans`. [schema:607](../server/prisma/schema.prisma#L607) |
| `loan_installments` (id) | Sin CRUD HTTP demostrado por handlers; socio calcula pagos desde `loans`. | `loan_id→loans.id` | Procedimiento de pagos y triggers de allocations consultan/actualizan parcialidades; D bloqueado en DDL. [schema:621](../server/prisma/schema.prisma#L621) |
| `loan_payment_allocations` (id) | Sin CRUD HTTP directo identificado. | `installment_id→loan_installments.id`; `loan_payment_id→loan_payments.id` | I por `sp_apply_loan_payment`; trigger actualiza cuotas y saldo de `loans`, audita; U/D bloqueados. [schema:641](../server/prisma/schema.prisma#L641) |
| `loan_payments` (id) | CJ pago: I; socio y reportes: S. | `loan_id→loans.id`; `transaction_id→financial_transactions.id` | Trigger audita; DDL declara inmutabilidad U/D. El handler HTTP usa su propio flujo, no `sp_apply_loan_payment`. [schema:657](../server/prisma/schema.prisma#L657) |
| `loans` (id) | CJ pago: S/U saldo; consulta cuenta, portal socio, cobranza, aprobación y reportes: S; SP de desembolso: I. | `loan_application_id→loan_applications.id`; `deposit_account_id→accounts.id`; `disbursement_transaction_id→financial_transactions.id` | Depende de solicitud aprobada y transacción de desembolso; trigger audita; el endpoint de aprobación no lo crea. [schema:671](../server/prisma/schema.prisma#L671) |
| `loyalty_accounts` (customer_id) | EJ/alta/admin activación y funciones de lealtad: I/U/upsert; supervisor, cajero y socio: S/U puntos. | `customer_id→customers.id` | Trigger de `loyalty_movements` actualiza saldo. `GET /api/lealtad/resumen` y `/clientes` inscriben/procesan; no son solo consultas. [schema:698](../server/prisma/schema.prisma#L698) |
| `loyalty_catalog_items` (id) | AD/SUP: S/I; trigger de canje: U stock; catálogo lealtad: S. | `season_id→catalog_seasons.id`; `supplier_id→suppliers.id` | La redención valida stock/costo y lo reduce indirectamente. [schema:707](../server/prisma/schema.prisma#L707) |
| `loyalty_earning_rules` (id) | Sin lectura/escritura de ruta identificada. | — | El procesamiento HTTP inspeccionado usa transacciones y reglas/configuración del código; no se observó lectura de esta tabla. [schema:727](../server/prisma/schema.prisma#L727) |
| `loyalty_movements` (id) | Procesador de puntos, CJ pago, canje por trigger: I; socio/resumen: S; HTTP/trigger: I; U/D bloqueados en DDL. | `created_by_user_id→app_users.id`; `customer_id→customers.id`; `related_redemption_id→loyalty_redemptions.id`; `related_transaction_id→financial_transactions.id` | Cada punto conecta con socio y, según caso, transacción/folio o canje; trigger actualiza saldo y audita. [schema:740](../server/prisma/schema.prisma#L740) |
| `loyalty_redemptions` (id) | SUP `POST /api/lealtad/canjear`: S/I; listado socio no expone redención en ruta específica. | `customer_id→customers.id`; `catalog_item_id→loyalty_catalog_items.id` | Trigger descuenta inventario e inserta movimiento negativo; requiere trigger DDL instalado. [schema:761](../server/prisma/schema.prisma#L761) |
| `loyalty_settings` (singleton_id) | Sin ruta HTTP identificada. | — | La conversión expuesta por rutas se calcula en código/configuración; el modelo no demuestra uso activo. [schema:779](../server/prisma/schema.prisma#L779) |
| `permissions` (id) | Sin lectura de autorización runtime ni CRUD HTTP identificado. | — | Registros sembrados por SQL; relaciona permisos con roles. [schema:784](../server/prisma/schema.prisma#L784) |
| `product_application_documents` (application_id, document_id) | Sin ruta HTTP identificada. | `application_id→product_applications.id`; `document_id→customer_documents.id` | Tabla puente sin handler asociado. [schema:791](../server/prisma/schema.prisma#L791) |
| `product_applications` (id) | Sin CRUD HTTP identificado. | `customer_id→customers.id`; `handled_by_user_id→app_users.id`; `product_id→financial_products.id` | Hay relaciones desde transacciones/documentos, pero el flujo HTTP de originación actual usa `loan_applications`. [schema:802](../server/prisma/schema.prisma#L802) |
| `product_requirements` (id) | Supervisor/productos: S por `GET /api/productos`; sin I/U de requisitos en los handlers revisados. | `product_id→financial_products.id` | Requisitos acompañan a `financial_products`; no se encontró pantalla que persista cambios. [schema:826](../server/prisma/schema.prisma#L826) |
| `projection_models` (id) | Sin ruta/pantalla conectada identificada. | `created_by_user_id→app_users.id` | Aunque existe permiso de proyecciones en SQL, no aparece flujo HTTP de UI. [schema:839](../server/prisma/schema.prisma#L839) |
| `projection_results` (id) | Sin ruta/pantalla conectada identificada. | `scenario_id→projection_scenarios.id` | Sin función lectora/calculadora conectada. [schema:859](../server/prisma/schema.prisma#L859) |
| `projection_scenarios` (id) | Sin ruta/pantalla conectada identificada. | `model_id→projection_models.id` | Sin función lectora/escritora conectada. [schema:876](../server/prisma/schema.prisma#L876) |
| `promotions` (id) | AD/SUP: S/I/U; beneficio vía `GET /api/catalogos/beneficios`: S si lo llama un cliente HTTP; no se comprobó invocación por el portal actual. | `created_by_user_id→app_users.id` | `customer_notifications.promotion_id` permite relación, pero la creación de promoción no inserta notificaciones en el handler. [schema:891](../server/prisma/schema.prisma#L891) |
| `role_permissions` (role_id, permission_id) | Sin lectura en handlers; sin CRUD HTTP. | `permission_id→permissions.id`; `role_id→roles.id` | Sembrada en SQL, pero no aplica autorizaciones en Express. [schema:907](../server/prisma/schema.prisma#L907) |
| `roles` (id) | Auth/admin trabajadores: S; la asignación del rol se hace por `app_user_roles`. | — | Fuente del código/nombre de rol; no se consulta `role_permissions` durante login. [schema:917](../server/prisma/schema.prisma#L917) |
| `service_turns` (id) | RC: S/I; EJ/AD/reportes: S. | `assigned_to_user_id→app_users.id`; `branch_id→branches.id`; `customer_id→customers.id`; `turn_type_id→turn_types.id` | Alimenta cola, dashboard de escritorio y productividad. No hay UPDATE HTTP actual para estados de turno. [schema:926](../server/prisma/schema.prisma#L926) |
| `suppliers` (id) | Sin CRUD de proveedor HTTP identificado; se lee relacionado al catálogo de lealtad. | — | Relación opcional desde artículos de catálogo. [schema:951](../server/prisma/schema.prisma#L951) |
| `turn_types` (id) | RC: S para requisitos/selección y creación de turnos; catálogo de rutas: S. | — | Determina prioridad y área en `service_turns`; sin I/U HTTP encontrado. [schema:962](../server/prisma/schema.prisma#L962) |
 
### Operaciones `DELETE`
 
No se encontró handler HTTP con Prisma `.delete`/`.deleteMany` en los routers inspeccionados. El DDL, además, rechaza D físico para `customers`, `accounts`, `financial_transactions`, `account_movements`, `audit_logs`, `app_users`, solicitudes/préstamos, pagos/asignaciones, puntos, sesiones y otras tablas críticas; la aplicación debe usar estados o movimientos compensatorios ([triggers DDL](../server/cooperativa_financiera_mysql.sql#L1109)).
 
### Automatizaciones SQL que afectan el mapa
 
Los routers usan Prisma; no se encontraron llamadas HTTP a los procedimientos almacenados. El único `CALL sp_audit_write` detectado está en los triggers SQL. Por tanto, las automatizaciones de abajo son capacidades del DDL y no se atribuyen a una pantalla/rol sin un caller demostrado.
 
| Procedimiento DDL | Tablas de lectura/escritura declaradas | Relación con los flujos de UI |
|---|---|---|
| `sp_audit_write` | I `audit_logs` | Llamado por triggers; no invocado directamente por handlers. |
| `sp_create_account` | S `customers`, `financial_products`, `account_number_sequences`; U secuencia; I `accounts` | Rutinas de alta por procedimiento; handlers de alta actuales escriben directamente con Prisma. |
| `sp_record_account_movement` | S `accounts`; I `financial_transactions`, `account_movements`; U `financial_transactions` | Equivalente SQL para movimiento; no es llamado por endpoints de caja. |
| `sp_record_loan_disbursement` | S `loan_applications`, `financial_products`, `accounts`; I `financial_transactions`, `account_movements`, `loans`; U `financial_transactions` | No es llamado por autorización HTTP; desembolso permanece fuera de ese handler. |
| `sp_capture_daily_balance_snapshots` | S `accounts`/snapshots; I `daily_balance_snapshots` | Captura periódica; no existe endpoint en los routers. |
| `sp_accrue_daily_interest` | S snapshots, planes/segmentos/intereses; I `account_interest_accruals` | Devengo programado; no existe endpoint en los routers. |
| `sp_post_monthly_interest` | S `accounts`, accruals; I transacción/movimiento; U transacción/accrual | Abono mensual; no existe endpoint en los routers. |
| `sp_apply_loan_payment` | S loans/accounts; I `financial_transactions`, `loan_payments`, `account_movements`, `loan_payment_allocations`; U transaction | Pago con asignación detallada; `/api/caja/pago-prestamo` es un flujo Prisma diferente. |
| `sp_refresh_collection_cases` | S calendario, cuotas/reglas/casos; I/U `collection_cases` | Recalcula días hábiles/clasificación; ningún router lo llama. |
| `sp_generate_collection_report` | S calendario, préstamos/cuotas/filas; I `collection_reports`, `collection_report_rows`; U reporte | El endpoint de exportar selecciona datos existentes y no llama al SP. |
| `sp_close_cashier_session` | S `cashier_sessions`, vista `vw_cash_session_reconciliation`; U `cashier_sessions` | Cierre SQL alternativo; `/api/caja/cierre` no lo llama. |
 
El DDL define además triggers de auditoría para usuarios, ingresos, productos, cobranza, tasas/segmentos, sesiones, aplicaciones, roles, préstamos, transacciones, cuentas, clientes, documentos y puntos; y triggers de integridad/libro mayor. Efectos que cruzan tablas: `account_movements` actualiza `accounts`; `loan_approvals` actualiza `loan_applications`; `loan_payment_allocations` actualiza cuotas y préstamos; `loyalty_movements` actualiza `loyalty_accounts`; y `loyalty_redemptions` actualiza inventario e inserta movimiento negativo. Véanse [triggers DDL](../server/cooperativa_financiera_mysql.sql#L1615) y [rutinas SQL](../server/cooperativa_financiera_mysql.sql#L2471).
 
## 4. Relaciones y dependencias entre funciones
 
1. **Alta → originación → autorización → pago/consulta.** EJ registra `customers` y `customer_income_records`, crea cuenta y solicitud (`loan_applications`). SUP consulta esos registros, valida capacidad y agrega `loan_approvals`/estado/comentario. Caja y socio consultan la solicitud/préstamo; el handler de autorización no crea `loans` ni desembolsa. La creación de préstamo y desembolso está descrita en `sp_record_loan_disbursement`, no conectada a una ruta HTTP ([escritorio.routes.ts](../server/src/routes/escritorio.routes.ts#L300), [prestamos.routes.ts](../server/src/routes/prestamos.routes.ts#L322), [SQL SP](../server/cooperativa_financiera_mysql.sql#L2568)).
2. **Caja → ledger → saldo → socio/reportes/lealtad.** CJ inserta `financial_transactions` y `account_movements`; trigger DDL actualiza `accounts.balance`. Portal, historial, reportes y procesador de puntos leen la misma transacción/movimiento. No se encontró escritura directa de saldo en el handler de depósito/retiro ([caja.routes.ts](../server/src/routes/caja.routes.ts#L488), [trigger](../server/cooperativa_financiera_mysql.sql#L1885)).
3. **Préstamo pagado → saldo y puntos.** `POST /api/caja/pago-prestamo` registra pago y actualiza `loans`; el socio obtiene historial/desglose desde préstamos/pagos. El procesamiento de lealtad lee transacciones POSTED sin movimiento asociado y genera `loyalty_movements`; el trigger mueve saldo de puntos. El SP `sp_apply_loan_payment` tiene una ruta de asignación a cuotas más detallada, pero no lo invocan los handlers HTTP ([caja.routes.ts](../server/src/routes/caja.routes.ts#L755), [lealtad.routes.ts](../server/src/routes/lealtad.routes.ts#L160), [SQL SP](../server/cooperativa_financiera_mysql.sql#L2853)).
4. **Turnos → recepción, escritorio y productividad.** RC crea/consulta `service_turns`; escritorio y reportes leen esos turnos. La pantalla ofrece estados operativos, pero no existe endpoint HTTP de actualización que los persista en las rutas analizadas.
5. **Dudas → respuesta del personal → portal.** SOC crea una fila `[DUDA]` en `customer_notifications`; admin/ejecutivo pueden consultar y responderla; el portal vuelve a leerla. Es una conexión real compartida por tabla, no un sistema de mensajes independiente.
6. **Producto/catálogo/promoción → solicitudes y vistas.** AD/SUP mantienen `financial_products`; EJ/SOC consultan productos relacionados con cuentas/solicitudes. AD/SUP mantienen `promotions` y catálogo de lealtad. La FK de promoción a notificación no prueba que exista envío; no se encontró tal inserción al crear la promoción.
7. **Auditoría.** Triggers DDL insertan `audit_logs` para entidades seleccionadas; varias rutas también insertan logs. El panel de auditoría los consulta. `POST /api/clientes/:id/modificaciones` registra un cambio propuesto, pero no modifica el expediente; la pantalla de actividad del ejecutivo no lee esta bitácora.
8. **RBAC descrito vs aplicado.** `roles`, `permissions` y `role_permissions` están en SQL; Express monta rutas directamente y no valida esos permisos. Login resuelve identidad/rol una vez, pero no emite token en el handler. Peticiones posteriores no incluyen un contexto de rol verificado por backend. Los nombres de rol en frontend son una segmentación de interfaz, no una barrera de datos.
 
## 5. Diagramas
 
### A. Flujo general rol → función → CRUD → tabla
 
```mermaid
flowchart LR
  AD[ADMIN] --> UIAD[Panel administrador]
  SUP[SUPERVISOR] --> UISUP[Panel supervisor]
  EJ[EXECUTIVE] --> UIEJ[Escritorio]
  CJ[CASHIER] --> UICJ[Panel caja]
  RC[ROUTING] --> UIRC[Recepción]
  COB[COLLECTIONS] -. sin panel separado .-> UISUP
  SOC[CUSTOMER] --> UISOC[Portal socio]
 
  UIAD --> AAPI[/api/admin]
  UISUP --> SAPI[/api/prestamos, clientes, cobranza, lealtad, productos, reportes]
  UIEJ --> EAPI[/api/escritorio, admin/dudas]
  UICJ --> CAPI[/api/caja]
  UIRC --> RAPI[/api/turnos]
  UISOC --> PAPI[/api/socio, admin/dudas]
 
  AAPI -->|S I U| DBAD[(customers, employees, app_users, products, catalog, promotions, audit_logs)]
  SAPI -->|S I U| DBSUP[(loan_applications, loan_approvals, customers, collection_cases, loyalty, products)]
  EAPI -->|S I U| DBEJ[(customers, income, documents, accounts, app_users, roles, loan_applications)]
  CAPI -->|S I U| DBCJ[(cashier_sessions, transactions, account_movements, loans, loyalty)]
  RAPI -->|S I| DBRC[(turn_types, service_turns, branches, customers)]
  PAPI -->|S e I duda| DBSOC[(customers, accounts, loans, transactions, notifications)]
  DBCJ -. trigger DDL U balance/audit .-> DBLEDGER[(accounts, audit_logs)]
  DBSUP -. triggers DDL U points/stock .-> DBLOY[(loyalty_accounts, loyalty_catalog_items, loyalty_movements)]
```
 
Las flechas son llamadas presentes en frontend y handlers, no autorización efectiva en servidor.
 
### B. Diagramas individuales por tabla, agrupados por dominio
 
En cada subgrafo una arista etiquetada muestra el rol/función que toca esa tabla y el CRUD directo. Los nodos `SQL/SP` indican uso en procedimientos/triggers, no un endpoint de rol.
 
#### Identidad, permisos, clientes y organización
 
```mermaid
flowchart LR
  subgraph usuarios["app_users"]
    U1["AD: trabajadores I/U; EJ: alta I; auth S/U; auditoría S"]
  end
  subgraph userroles["app_user_roles"]
    U2["AD/EJ: asignar I; auth/admin S"]
  end
  subgraph roles["roles"]
    U3["auth/AD: S"]
  end
  subgraph permissions["permissions"]
    U4["Sin uso runtime"]
  end
  subgraph roleperm["role_permissions"]
    U5["Seed SQL; sin autorización runtime"]
  end
  subgraph employees["employees"]
    U6["AD I/U/S; auth y reportes S"]
  end
  subgraph customers["customers"]
    U7["EJ I; AD U; AD/SUP/EJ/CJ/RC/SOC S"]
  end
  subgraph branches["branches"]
    U8["AD U/S; CJ/RC S"]
  end
  subgraph audit["audit_logs"]
    U9["AD/SUP/EJ/CJ S/I; triggers DDL I; D protegido"]
  end
  subgraph cal["business_calendar"]
    U10["SP cobranza S"]
  end
  app_user_roles -->|FK user_id| app_users
  app_user_roles -->|FK role_id| roles
  role_permissions -->|FK| roles
  role_permissions -->|FK| permissions
  employees -->|FK branch_id| branches
```
 
#### Cuentas, caja y libro financiero
 
```mermaid
flowchart LR
  subgraph seq["account_number_sequences"]
    T1["EJ/alta general S/U; sp_create_account U"]
  end
  subgraph acc["accounts"]
    T2["EJ/AD I; AD/CJ/SUP/SOC S; trigger ledger U balance"]
  end
  subgraph sessions["cashier_sessions"]
    T3["CJ S/I/U; AD/reportes S; trigger DDL"]
  end
  subgraph denom["cashier_session_denominations"]
    T4["Sin handler HTTP"]
  end
  subgraph tx["financial_transactions"]
    T5["CJ I/U; SUP/AD/SOC/reportes/lealtad S; SQL SP I/U"]
  end
  subgraph movements["account_movements"]
    T6["CJ I; caja/socio S; trigger accounts U y audit I"]
  end
  subgraph snapshots["daily_balance_snapshots"]
    T7["sp_capture_daily_balance_snapshots I; intereses S; DDL"]
  end
  subgraph accrual["account_interest_accruals"]
    T8["sp_accrue_daily_interest I; sp_post_monthly_interest S/U"]
  end
  subgraph businessdays["business_calendar"]
    T9["sp_refresh_collection_cases S"]
  end
  accounts -->|FK product/customer| financial_products
  account_movements -->|FK account_id| accounts
  account_movements -->|FK transaction_id| financial_transactions
  financial_transactions -->|FK cashier session| cashier_sessions
  cashier_session_denominations -->|FK session| cashier_sessions
  daily_balance_snapshots -->|FK account_id| accounts
  account_interest_accruals -->|FK account_id| accounts
  account_interest_accruals -->|FK credited tx| financial_transactions
```
 
#### Productos, solicitudes y préstamos
 
```mermaid
flowchart LR
  subgraph products["financial_products"]
    P1["AD/SUP I/U; EJ/CJ/SOC S"]
  end
  subgraph requirements["product_requirements"]
    P2["GET productos S"]
  end
  subgraph productapps["product_applications"]
    P3["Sin handler HTTP"]
  end
  subgraph prodappdocs["product_application_documents"]
    P4["Sin handler HTTP"]
  end
  subgraph loanapps["loan_applications"]
    P5["EJ I; SUP U; AD/SUP/SOC/reportes S"]
  end
  subgraph loanappdocs["loan_application_documents"]
    P6["Sin handler HTTP"]
  end
  subgraph approvals["loan_approvals"]
    P7["SUP I; trigger status loan_applications U"]
  end
  subgraph loans["loans"]
    P8["CJ U payment; SUP/SOC/AD/Cobranza S; SQL SP I"]
  end
  subgraph installments["loan_installments"]
    P9["SP payment S/U; sin handler HTTP"]
  end
  subgraph loanpayments["loan_payments"]
    P10["CJ I; SOC/reportes S; DDL audit"]
  end
  subgraph allocations["loan_payment_allocations"]
    P11["sp_apply_loan_payment I; trigger cuotas/préstamo U"]
  end
  loan_applications -->|FK product_id| financial_products
  loan_applications -->|FK customer_id| customers
  loan_approvals -->|FK application| loan_applications
  loans -->|FK application| loan_applications
  loans -->|FK disbursement| financial_transactions
  loan_payments -->|FK loan| loans
  loan_payment_allocations -->|FK payment| loan_payments
  loan_payment_allocations -->|FK installment| loan_installments
```
 
#### Lealtad, notificaciones y catálogo
 
```mermaid
flowchart LR
  subgraph laccount["loyalty_accounts"]
    L1["EJ/AD/lealtad I/U; SUP/CJ/SOC S/U"]
  end
  subgraph earning["loyalty_earning_rules"]
    L2["Sin lectura de ruta identificada"]
  end
  subgraph lsettings["loyalty_settings"]
    L3["Sin lectura de ruta identificada"]
  end
  subgraph lmoves["loyalty_movements"]
    L4["Procesador/CJ I; canje DDL I; SOC S; trigger saldo/audit"]
  end
  subgraph redemptions["loyalty_redemptions"]
    L5["SUP I; trigger inventario y movimiento"]
  end
  subgraph catalog["loyalty_catalog_items"]
    L6["AD/SUP I/S; canje trigger U stock"]
  end
  subgraph seasons["catalog_seasons"]
    L7["AD/SUP I/S"]
  end
  subgraph suppliers["suppliers"]
    L8["Relación de catálogo; sin CRUD HTTP"]
  end
  subgraph promos["promotions"]
    L9["AD/SUP I/U/S; beneficios route S"]
  end
  subgraph notifications["customer_notifications"]
    L10["SOC I; AD/EJ/SOC S/U"]
  end
  loyalty_accounts -->|PK/FK customer_id| customers
  loyalty_movements -->|FK customer_id| customers
  loyalty_movements -->|FK transaction_id| financial_transactions
  loyalty_redemptions -->|FK customer/item| customers
  loyalty_redemptions -->|FK item| loyalty_catalog_items
  loyalty_catalog_items -->|FK season/supplier| catalog_seasons
  loyalty_catalog_items -->|FK supplier| suppliers
  customer_notifications -->|FK customer/promotion| customers
  customer_notifications -->|FK promotion_id| promotions
```
 
#### Cobranza, turnos y eventos
 
```mermaid
flowchart LR
  subgraph cases["collection_cases"]
    C1["SUP módulo: S/U; SP refresh I/U"]
  end
  subgraph rules["collection_rules"]
    C2["SP refresh S; trigger audit"]
  end
  subgraph reports["collection_reports"]
    C3["SP report I/U; sin handler"]
  end
  subgraph reportrows["collection_report_rows"]
    C4["SP report I; sin handler"]
  end
  subgraph sales["debt_sales"]
    C5["Sin CRUD de ruta/SP identificado"]
  end
  subgraph turns["service_turns"]
    C6["RC I/S; EJ/AD/reportes S; sin U HTTP"]
  end
  subgraph turntypes["turn_types"]
    C7["RC S"]
  end
  subgraph events["education_events"]
    C8["Sin ruta identificada"]
  end
  subgraph attendees["education_event_attendees"]
    C9["Sin ruta identificada"]
  end
  collection_cases -->|FK loan_id| loans
  collection_cases -->|FK assigned user| app_users
  collection_report_rows -->|FK report/loan/customer| collection_reports
  debt_sales -->|FK case| collection_cases
  service_turns -->|FK branch/customer/assignee/type| branches
  service_turns --> turn_types
  education_event_attendees --> education_events
  education_event_attendees --> customers
```
 
#### Ingresos/documentos, tasas y proyecciones
 
```mermaid
flowchart LR
  subgraph income["customer_income_records"]
    X1["EJ I; SUP/EJ/Cobranza S; trigger audit"]
  end
  subgraph docs["customer_documents"]
    X2["EJ I opcional; AD/EJ/SUP S; trigger audit"]
  end
  subgraph relationships["customer_relationships"]
    X3["Sin ruta identificada"]
  end
  subgraph plans["interest_rate_plans"]
    X4["Sin ruta; procedimientos interés S; DDL audit"]
  end
  subgraph segments["interest_segments"]
    X5["Sin ruta; SP interés S; DDL audit"]
  end
  subgraph projectionmodels["projection_models"]
    X6["Sin ruta/pantalla identificada"]
  end
  subgraph scenarios["projection_scenarios"]
    X7["Sin ruta/pantalla identificada"]
  end
  subgraph results["projection_results"]
    X8["Sin ruta/pantalla identificada"]
  end
  subgraph loanDocs["loan_application_documents"]
    X9["Sin handler HTTP"]
  end
  subgraph productDocs["product_application_documents"]
    X10["Sin handler HTTP"]
  end
  subgraph productApps["product_applications"]
    X11["Sin handler HTTP"]
  end
  customer_income_records -->|FK customer/document/creator| customers
  customer_documents -->|FK customer/uploader| customers
  customer_relationships -->|FK customer| customers
  interest_segments --> interest_rate_plans
  projection_scenarios --> projection_models
  projection_results --> projection_scenarios
  loan_application_documents --> loan_applications
  loan_application_documents --> customer_documents
  product_application_documents --> product_applications
  product_application_documents --> customer_documents
```
 
## 6. Observaciones importantes
 
1. **El rol no se aplica en el backend.** El menú oculta módulos por `usuario.rol`, pero `/api/admin`, `/api/caja`, `/api/prestamos`, `/api/cobranza`, etc. se montan sin middleware de autenticación/autorización. La existencia de permisos sembrados no cambia esto.
2. **`COLLECTIONS` está definido pero no implementado como experiencia separada.** Su código no se normaliza en `auth.ts`; cobranza está dentro de Supervisor. No atribuir el uso del endpoint al rol `COLLECTIONS` sin evidencia de una interfaz/cuenta.
3. **Auditoría del actor incompleta.** Algunas rutas aceptan `supervisorId`/IDs opcionales en el body; el helper administrativo deja `actor_user_id` nulo y solo guarda si se configuró la conexión de auditoría. Los triggers usan `@app_user_id`, pero no se encontró que Express lo establezca.
4. **El módulo “modificaciones de cliente” solo registra el evento.** `POST /api/clientes/:id/modificaciones` inserta `audit_logs`; no cambia la fila de `customers` ni las condiciones contractuales.
5. **La actividad del Ejecutivo no equivale a auditoría.** Se sintetiza consultando últimas altas y solicitudes; puede omitir otras acciones y no lee `audit_logs`.
6. **GET con efectos secundarios en lealtad.** `/api/lealtad/resumen` y `/api/lealtad/clientes` hacen auto-inscripción/procesamiento antes de responder.
7. **Handlers HTTP y SQL no son el mismo flujo.** Los procedimientos de desembolso, pago con asignación a cuotas, acumulación de intereses y generación de reportes existen en el DDL, pero no se encontraron llamadas desde los routers. No asumir que el comportamiento de esos SP sucede al llamar los endpoints.
8. **Persistencia parcial de configuración.** Disponibilidad y parámetros de configuración están en memoria; los cambios se pierden al reiniciar. El endpoint de configuración solo persiste campos institucionales de la sucursal en `branches`.
9. **Tablas del modelo sin función conectada.** `education_events`, `education_event_attendees`, `projection_*`, `product_applications`, tablas puente de documentos, `customer_relationships`, `loyalty_settings` y otras marcadas en §3 no tienen handler HTTP asociado en el código examinado. Permisos seed o relaciones Prisma por sí solas no prueban una pantalla/operación.
10. **Vista SQL adicional.** `vw_cash_session_reconciliation` aparece en el DDL y la usa `sp_close_cashier_session`; no es una tabla/modelo Prisma y el cierre HTTP no invoca ese procedimiento.
 
### Fuentes primarias
 
- [Rutas Express](../server/src/routes)
- [Esquema Prisma](../server/prisma/schema.prisma)
- [DDL, triggers, vistas y procedimientos](../server/cooperativa_financiera_mysql.sql)
- [Asignación de rol a panel](../web-interna/src/App.tsx), [normalización de roles](../web-interna/src/services/auth.ts)
- [Paneles de rol](../web-interna/src/pages)
