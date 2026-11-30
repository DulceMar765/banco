import { prisma } from '../src/lib/prisma.js';

const BASE_URL = process.env.API_BASE_URL || 'http://localhost:3001/api';

async function request(
  path: string,
  options: RequestInit & { headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const data: any = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, data };
}

interface ResultadoCaso {
  id: string;
  titulo: string;
  ok: boolean;
  detalle: string;
}

async function main() {
  console.log('===================================================================');
  console.log('🧪 BATERÍA DE VERIFICACIÓN INTEGRAL: AUD-001 A AUD-007 (ROL ADMIN)');
  console.log('===================================================================\n');

  const resultados: ResultadoCaso[] = [];

  function registrar(id: string, titulo: string, ok: boolean, detalle: string) {
    resultados.push({ id, titulo, ok, detalle });
    if (ok) {
      console.log(`✅ [${id}] ${titulo}\n   └─ ${detalle}\n`);
    } else {
      console.error(`❌ [${id}] ${titulo}\n   └─ ${detalle}\n`);
    }
  }

  // Autenticar Admin real para enviar cabeceras de sesión (x-user-id / x-user-email)
  const loginAdmin = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      correo: 'admin@banuat.local',
      contrasena: 'Admin123!'
    })
  });

  if (!loginAdmin.ok || !loginAdmin.data?.id) {
    throw new Error(
      `No se pudo autenticar admin@banuat.local: ${JSON.stringify(loginAdmin.data)}`
    );
  }

  const adminHeaders = {
    'x-user-id': String(loginAdmin.data.id),
    'x-user-email': String(loginAdmin.data.correo || 'admin@banuat.local'),
    'x-user-role': 'admin'
  };

  const ejecutivo = await prisma.app_users.findFirst({
    where: {
      is_enabled: true,
      app_user_roles_app_user_roles_user_idToapp_users: {
        some: {
          roles: { code: { in: ['EJECUTIVO', 'EXECUTIVE'] } }
        }
      }
    },
    orderBy: { id: 'asc' },
    select: { id: true, email: true }
  });
  if (!ejecutivo) {
    throw new Error('No hay un ejecutivo activo para el alta de cliente de prueba.');
  }
  const ejecutivoHeaders = {
    'x-user-id': ejecutivo.id.toString(),
    'x-user-email': ejecutivo.email || '',
    'x-user-role': 'ejecutivo'
  };

  const ts = Date.now().toString().slice(-8);

  /* =========================================================================
     AUD-001: Administración → Clientes (Sincronización accounts <-> customers.status)
  ========================================================================= */
  {
    const rfcSocio = `AUDT91051${ts.slice(-4)}`;
    const curpSocio = `AUDT910515HTSZR${ts.slice(-3)}`;
    const alta = await request('/escritorio/clientes', {
      method: 'POST',
      headers: ejecutivoHeaders,
      body: JSON.stringify({
        nombre: `Roberto Auditoría ${ts}`,
        correo: `roberto.aud001.${ts}@banuat.mx`,
        contrasena: 'Password123!',
        telefono: '833 111 2233',
        rfc: rfcSocio,
        curp: curpSocio,
        direccion: 'Av. Hidalgo 500, Tampico',
        ingreso: 26000,
        tipoIngreso: 'Comprobable'
      })
    });

    const socioId = String(alta.data?.cliente?.id || alta.data?.id || '');
    // 1. Autorizar alta
    await request(`/admin/clientes/${socioId}/estado`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ estado: 'Activo' })
    });

    // 2. Suspender desde Clientes (Admin)
    const suspCliente = await request(`/admin/clientes/${socioId}/estado`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ estado: 'Suspendido' })
    });

    const dbTrasSuspCliente = await prisma.customers.findUnique({
      where: { id: BigInt(socioId) },
      include: { accounts: true, app_users: true, loyalty_accounts: true }
    });

    const okDirA =
      suspCliente.ok &&
      dbTrasSuspCliente?.status === 'BLOCKED' &&
      dbTrasSuspCliente.accounts.length > 0 &&
      dbTrasSuspCliente.accounts.every((a) => a.status === 'BLOCKED') &&
      dbTrasSuspCliente.app_users?.is_enabled === false &&
      dbTrasSuspCliente.loyalty_accounts?.status === 'SUSPENDED';

    // 3. Reactivar y probar suspensión directa sobre accounts (endpoint + trigger SQL)
    await request(`/admin/clientes/${socioId}/estado`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ estado: 'Activo' })
    });

    const cuentaId = dbTrasSuspCliente!.accounts[0].id;
    const suspCuentaApi = await request(
      `/admin/cuentas/${cuentaId.toString()}/estado`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ estado: 'Suspendida' })
      }
    );

    const dbTrasSuspCuentaApi = await prisma.customers.findUnique({
      where: { id: BigInt(socioId) },
      include: { accounts: true }
    });

    // Reactivar y probar UPDATE SQL directo sobre accounts para validar el trigger trg_accounts_after_update
    await request(`/admin/cuentas/${cuentaId.toString()}/estado`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ estado: 'Activa' })
    });

    await prisma.$executeRaw`UPDATE accounts SET status = 'BLOCKED' WHERE id = ${cuentaId}`;
    const dbTrasTriggerSql = await prisma.customers.findUnique({
      where: { id: BigInt(socioId) },
      include: { accounts: true }
    });

    // Dejar reactivado al finalizar la prueba
    await prisma.$executeRaw`UPDATE accounts SET status = 'ACTIVE' WHERE id = ${cuentaId}`;

    const okDirB =
      suspCuentaApi.ok &&
      dbTrasSuspCuentaApi?.status === 'BLOCKED' &&
      dbTrasSuspCuentaApi.accounts[0]?.status === 'BLOCKED' &&
      dbTrasTriggerSql?.status === 'BLOCKED';

    registrar(
      'AUD-001',
      'Sincronización bidireccional accounts.status <-> customers.status al suspender/reactivar',
      Boolean(okDirA && okDirB),
      `Cliente->Cuenta: customer=${dbTrasSuspCliente?.status}, account=${dbTrasSuspCliente?.accounts[0]?.status} | Cuenta->Cliente (API y Trigger SQL): customer=${dbTrasTriggerSql?.status}`
    );
  }

  /* =========================================================================
     AUD-002: Administración → Trabajadores (Creación y login en todos los puestos)
  ========================================================================= */
  {
    const puestosProbar = [
      { puesto: 'supervisor', rolEsperado: 'SUPERVISOR' },
      { puesto: 'escritorio', rolEsperado: 'EXECUTIVE' },
      { puesto: 'cajero', rolEsperado: 'CASHIER' },
      { puesto: 'recepcion', rolEsperado: 'ROUTING' },
      { puesto: 'cobranza', rolEsperado: 'COLLECTIONS' }
    ];

    const creadosOk: string[] = [];
    let fallosPuesto = 0;

    for (const item of puestosProbar) {
      const correo = `trab.${item.puesto}.${ts}@banuat.local`;
      const password = 'WorkerPass123!';
      const resCrear = await request('/admin/trabajadores', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          nombre: `Empleado ${item.puesto.toUpperCase()} Prueba`,
          correo,
          puesto: item.puesto,
          estado: 'Activo',
          contrasena: password
        })
      });

      const resLogin = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ correo, contrasena: password })
      });

      if (resCrear.status === 201 && resLogin.status === 200) {
        creadosOk.push(`${item.puesto}->${resLogin.data?.rol}`);
      } else {
        fallosPuesto++;
        console.error('Fallo en puesto:', item.puesto, resCrear.data, resLogin.data);
      }
    }

    registrar(
      'AUD-002',
      'Alta y autenticación de trabajadores en todos los puestos operativos',
      fallosPuesto === 0 && creadosOk.length === puestosProbar.length,
      `Cuentas creadas y autenticadas (${creadosOk.length}/${puestosProbar.length}): ${creadosOk.join(', ')}`
    );
  }

  /* =========================================================================
     AUD-003: Administración / Otros roles → Productos (Validación + reflejo multi-rol)
  ========================================================================= */
  {
    // 1. Pruebas negativas de validación de formulario/endpoint
    const invNombre = await request('/admin/productos', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: '123456',
        tipo: 'Crédito',
        descripcion: 'Descripción válida de prueba para rechazo',
        montoMinimo: 1000,
        montoMaximo: 5000,
        tasaInteres: 12,
        plazo: 'Anual'
      })
    });

    const invMontos = await request('/admin/productos', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: 'Crédito Rango Inválido',
        tipo: 'Crédito',
        descripcion: 'Descripción válida con mínimo mayor al máximo',
        montoMinimo: 50000,
        montoMaximo: 10000,
        tasaInteres: 12,
        plazo: 'Anual'
      })
    });

    const invSinCampos = await request('/admin/productos', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: 'Producto Incompleto',
        tipo: 'Ahorro'
      })
    });

    // 2. Creación válida de producto Crédito y producto Inversión
    const nombreProdCredito = `Crédito Impulso AUD003 ${ts}`;
    const nombreProdInversion = `Inversión Creciente AUD003 ${ts}`;

    const prodCredito = await request('/admin/productos', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: nombreProdCredito,
        tipo: 'Crédito',
        descripcion: 'Crédito productivo creado en Administración para verificar visibilidad.',
        montoMinimo: 5000,
        montoMaximo: 80000,
        tasaInteres: 14.5,
        plazo: 'Anual',
        estado: 'Activo'
      })
    });

    const prodInversion = await request('/admin/productos', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: nombreProdInversion,
        tipo: 'Inversión',
        descripcion: 'Pagaré cooperativo creado en Administración visible en todos los roles.',
        montoMinimo: 2000,
        montoMaximo: 200000,
        tasaInteres: 9.25,
        plazo: 'Semestral',
        estado: 'Activo'
      })
    });

    // 3. Consultar vistas de Supervisor, Ejecutivo y Socio
    const vistaSupervisor = await request('/productos');
    const vistaEjecutivo = await request('/escritorio/productos');
    const vistaSocio = await request('/socio/productos?email=cliente@banuat.local');

    const enSupervisor =
      Array.isArray(vistaSupervisor.data) &&
      vistaSupervisor.data.some(
        (p: any) => p.nombre === nombreProdCredito && p.tipo === 'Crédito'
      ) &&
      vistaSupervisor.data.some(
        (p: any) => p.nombre === nombreProdInversion && p.tipo === 'Inversión'
      );

    const enEjecutivo =
      Array.isArray(vistaEjecutivo.data) &&
      vistaEjecutivo.data.some(
        (p: any) =>
          p.nombre === nombreProdCredito &&
          p.categoria === 'Préstamos' &&
          p.tasa === '14.5% anual'
      ) &&
      vistaEjecutivo.data.some(
        (p: any) =>
          p.nombre === nombreProdInversion && p.categoria === 'Inversiones'
      );

    const enSocio =
      Array.isArray(vistaSocio.data?.catalogoDisponible) &&
      vistaSocio.data.catalogoDisponible.some(
        (p: any) => p.nombre === nombreProdCredito
      ) &&
      vistaSocio.data.catalogoDisponible.some(
        (p: any) => p.nombre === nombreProdInversion
      );

    const validacionesOk =
      invNombre.status === 400 &&
      invMontos.status === 400 &&
      invSinCampos.status === 400 &&
      prodCredito.status === 201 &&
      prodInversion.status === 201;

    registrar(
      'AUD-003',
      'Validación estricta de productos y reflejo inmediato en Supervisor, Ejecutivo y Socio',
      Boolean(validacionesOk && enSupervisor && enEjecutivo && enSocio),
      `Validaciones rechazadas con 400 (${invNombre.status}/${invMontos.status}/${invSinCampos.status}) | Visible en Supervisor=${enSupervisor}, Ejecutivo=${enEjecutivo}, Socio=${enSocio}`
    );
  }

  /* =========================================================================
     AUD-004: Administración → Catálogos (Disponibilidad persistente en BD y restricción)
  ========================================================================= */
  {
    const areas = ['Recepción', 'Escritorio', 'Clientes', 'Supervisor'] as const;
    for (const area of areas) {
      await request('/admin/catalogos/disponibilidad', {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ area, habilitado: false })
      });
    }

    // Verificar persistencia real en MySQL (branches.settings_json)
    const sucursalBd = await prisma.branches.findFirst({
      orderBy: { id: 'asc' }
    });
    const jsonPersistido: any = sucursalBd?.settings_json || null;
    const persistidoEnMysql =
      Boolean(jsonPersistido?.disponibilidadCatalogos) &&
      jsonPersistido.disponibilidadCatalogos['Recepción'] === false &&
      jsonPersistido.disponibilidadCatalogos.Escritorio === false &&
      jsonPersistido.disponibilidadCatalogos.Clientes === false &&
      jsonPersistido.disponibilidadCatalogos.Supervisor === false;

    // Verificar bloqueo efectivo en cada rol
    const recepcionBloq = await request('/turnos/catalogo-tramites');
    const escritorioBloq = await request('/escritorio/productos');
    const clientesBloq = await request(
      '/socio/productos?email=cliente@banuat.local'
    );
    const supervisorTemporadasBloq = await request('/catalogos/temporadas');
    const supervisorProdBloq = await request('/productos', {
      headers: { 'x-user-role': 'supervisor' }
    });

    const restriccionEfectiva =
      Array.isArray(recepcionBloq.data) &&
      recepcionBloq.data.length === 0 &&
      Array.isArray(escritorioBloq.data) &&
      escritorioBloq.data.length === 0 &&
      clientesBloq.data?.catalogoHabilitado === false &&
      clientesBloq.data?.catalogoDisponible?.length === 0 &&
      Array.isArray(supervisorTemporadasBloq.data) &&
      supervisorTemporadasBloq.data.length === 0 &&
      Array.isArray(supervisorProdBloq.data) &&
      supervisorProdBloq.data.length === 0;

    // Restaurar disponibilidad a true
    for (const area of areas) {
      await request('/admin/catalogos/disponibilidad', {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ area, habilitado: true })
      });
    }

    const escritorioRestaurado = await request('/escritorio/productos');
    const recepcionRestaurado = await request('/turnos/catalogo-tramites');

    const restauradoOk =
      Array.isArray(escritorioRestaurado.data) &&
      escritorioRestaurado.data.length > 0 &&
      Array.isArray(recepcionRestaurado.data) &&
      recepcionRestaurado.data.length > 0;

    registrar(
      'AUD-004',
      'Persistencia en MySQL y restricción efectiva por área en Disponibilidad de Catálogos',
      Boolean(persistidoEnMysql && restriccionEfectiva && restauradoOk),
      `Persistido en branches.settings_json=${persistidoEnMysql} | Restricción 4 áreas=${restriccionEfectiva} | Restauración=${restauradoOk}`
    );
  }

  /* =========================================================================
     AUD-005 & AUD-006: Administración → Promociones (Fechas, nombre, notificaciones y audit_logs)
  ========================================================================= */
  {
    const promoAnioFueraRango = await request('/admin/promociones', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: 'Promoción Año Inválido',
        descripcion: 'Intento con año de 5 dígitos o fuera de rango.',
        fechaInicio: '2026-05-01',
        fechaFin: '99999-12-31',
        estadoInicial: 'activa'
      })
    });

    const promoFechaCalendarioInvalida = await request('/admin/promociones', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: 'Promoción Febrero 31',
        descripcion: 'Intento con día inexistente en calendario.',
        fechaInicio: '2026-02-31',
        fechaFin: '2026-03-15',
        estadoInicial: 'activa'
      })
    });

    const promoNombreInvalido = await request('/admin/promociones', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: '12345678',
        descripcion: 'Descripción válida pero nombre solo numérico.',
        fechaInicio: '2026-06-01',
        fechaFin: '2026-07-01',
        estadoInicial: 'activa'
      })
    });

    const sinFugaPrisma =
      promoAnioFueraRango.status === 400 &&
      !String(promoAnioFueraRango.data?.error || '')
        .toLowerCase()
        .includes('prisma') &&
      promoFechaCalendarioInvalida.status === 400 &&
      promoNombreInvalido.status === 400;

    // Crear promoción activa real y verificar customer_notifications + audit_logs
    const tituloPromo = `Bono Ahorro Puntual AUD005 ${ts}`;
    const promoValida = await request('/admin/promociones', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        nombre: tituloPromo,
        tipo: 'Puntos extra',
        descripcion: 'Otorga 500 puntos adicionales al mantener ahorro activo.',
        productoRelacionado: 'Todos los productos',
        valorBeneficio: 500,
        requisitos: 'Cuenta activa al corte mensual.',
        fechaInicio: '2026-01-01',
        fechaFin: '2027-12-31',
        estadoInicial: 'activa'
      })
    });

    const promoId = promoValida.data?.promocion?.id
      ? BigInt(promoValida.data.promocion.id)
      : BigInt(0);

    const notifCountBd = promoId
      ? await prisma.customer_notifications.count({
          where: {
            promotion_id: promoId,
            notification_type: 'PROMOTION'
          }
        })
      : 0;

    const notifSocioPortal = await request(
      '/socio/notificaciones?email=cliente@banuat.local'
    );
    const socioRecibioPromo =
      Array.isArray(notifSocioPortal.data) &&
      notifSocioPortal.data.some((n: any) => n.titulo === tituloPromo);

    registrar(
      'AUD-005',
      'Validación de fechas/nombres sin error 500 y envío real a customer_notifications',
      Boolean(
        sinFugaPrisma &&
          promoValida.status === 201 &&
          notifCountBd > 0 &&
          socioRecibioPromo
      ),
      `Fechas/nombre inválidos rechazados con 400 sin traza Prisma | Notificaciones creadas en BD=${notifCountBd} | Visible en portal socio=${socioRecibioPromo}`
    );

    // AUD-006: Verificar registro en audit_logs para la promoción creada y al cambiar su estado
    await request(`/admin/promociones/${promoId.toString()}/estado`, {
      method: 'PATCH',
      headers: adminHeaders
    });

    const logsPromo = await prisma.audit_logs.findMany({
      where: {
        entity_name: 'promotions',
        entity_pk: promoId.toString()
      },
      orderBy: { id: 'asc' }
    });

    const tieneInsertConActor = logsPromo.some(
      (l) =>
        l.action === 'INSERT' &&
        l.actor_user_id?.toString() === String(loginAdmin.data.id)
    );
    const tieneUpdateConActor = logsPromo.some(
      (l) =>
        l.action === 'UPDATE' &&
        l.actor_user_id?.toString() === String(loginAdmin.data.id)
    );

    const vistaAuditoria = await request('/admin/auditoria', {
      headers: adminHeaders
    });
    const visibleEnModuloAuditoria =
      Array.isArray(vistaAuditoria.data?.actividades) &&
      vistaAuditoria.data.actividades.some(
        (a: any) =>
          a.entidad === 'promoción' &&
          String(a.registroId) === promoId.toString() &&
          !String(a.usuario).includes('Sistema Automático')
      );

    registrar(
      'AUD-006',
      'Trazabilidad garantizada en audit_logs al crear y modificar promociones con actor real',
      Boolean(
        tieneInsertConActor && tieneUpdateConActor && visibleEnModuloAuditoria
      ),
      `Registros audit_logs para promoción #${promoId}: INSERT con actor=${tieneInsertConActor}, UPDATE con actor=${tieneUpdateConActor}, visible en /admin/auditoria=${visibleEnModuloAuditoria}`
    );
  }

  /* =========================================================================
     AUD-007: Administración / Supervisor → Reportes (Cruce de actores y audit_logs)
  ========================================================================= */
  {
    const repAdmin = await request('/admin/reportes', {
      headers: adminHeaders
    });
    const repSupervisor = await request('/reportes/operaciones');

    const adminCruzaAuditYActores =
      repAdmin.ok &&
      Array.isArray(repAdmin.data?.bitacoraCambios) &&
      repAdmin.data.bitacoraCambios.length > 0 &&
      repAdmin.data.bitacoraCambios.some(
        (b: any) => Boolean(b.actorUserId) && Boolean(b.realizadoPor)
      ) &&
      Array.isArray(repAdmin.data?.clientes?.registros) &&
      repAdmin.data.clientes.registros.every((c: any) =>
        Boolean(c.realizadoPor)
      ) &&
      Array.isArray(repAdmin.data?.caja?.registros) &&
      repAdmin.data.caja.registros.every((t: any) => Boolean(t.realizadoPor)) &&
      repAdmin.data?.personal?.escritorio > 0 &&
      repAdmin.data?.personal?.cajeros > 0;

    const supervisorCruzaAuditYActores =
      repSupervisor.ok &&
      Array.isArray(repSupervisor.data) &&
      repSupervisor.data.length > 0 &&
      repSupervisor.data.some(
        (op: any) =>
          String(op.id).startsWith('AUDIT-') &&
          Boolean(op.actorUserId) &&
          Boolean(op.empleado)
      ) &&
      repSupervisor.data.some(
        (op: any) => op.actividad === 'Registro de cliente' && Boolean(op.empleado)
      );

    registrar(
      'AUD-007',
      'Cruce de actores responsables y audit_logs en /api/admin/reportes y /api/reportes/operaciones',
      Boolean(adminCruzaAuditYActores && supervisorCruzaAuditYActores),
      `Admin bitacoraCambios=${repAdmin.data?.bitacoraCambios?.length || 0} eventos con actor | Supervisor operaciones=${repSupervisor.data?.length || 0} incluyendo eventos AUDIT-* con empleado y rol`
    );
  }

  const aprobados = resultados.filter((r) => r.ok).length;
  console.log('===================================================================');
  console.log(`📊 RESUMEN FINAL BATERÍA ADMIN: ${aprobados} / ${resultados.length} HALLAZGOS RESUELTOS Y VERIFICADOS`);
  console.log('===================================================================');

  if (aprobados !== resultados.length) {
    process.exit(1);
  }
}

main()
  .catch((err) => {
    console.error('❌ Error fatal en test-auditoria-admin:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
