# ACME-CLIENT: modo empresa

Documento nuevo, aparte de `CAMBIOS-APP-CLIENTE.md`.

Un apartado dentro de la app de clientes para que un negocio que no usa computadora atienda sus
pedidos desde el celular. Botones grandes, pocas opciones; lo demas se hace en el portal web.

**Importante:** la seccion 9 tiene trabajo en el servidor que aun no esta hecho. Sin eso, con la
app cerrada el negocio no se entera de los pedidos.

## 1. Acceso

- En `login_screen.dart`, abajo y pequeño: **"Entrar como empresa"**.
- Solo correo y contraseña (`signInWithPassword`). Sin registro, sin Google. Las cuentas las crea ACME.
- Despues de entrar, comprobar que es un negocio. Si no lo es, cerrar sesion y avisar.

```dart
final uid = supabase.auth.currentUser!.id;
final staff = await supabase.from('merchant_staff').select().eq('user_id', uid);
final acceso = await supabase.from('merchant_access_accounts')
    .select('merchant_id, is_active, must_change_password').eq('user_id', uid).maybeSingle();
```

- Cuenta inactiva: no entra. `must_change_password` (o el mismo dato en `app_metadata`):
  mandar al portal web a cambiarla.
- Roles `owner` y `manager` ven todas las sucursales y eligen con cual trabajar. `cashier`,
  `operator`, `kitchen`, `support` y `staff` ven solo las suyas (`merchant_staff_branches`).
- La sesion de empresa **reemplaza** la de cliente en ese celular. Las rutas de empresa van en
  `lib/features/business/`, con su propio guard, y el modo se recuerda al reabrir.
- Al cerrar sesion, `PushService.olvidar()` antes de `signOut()`.

## 2. Navegacion

Cuatro pestañas con icono y texto: **Pedidos, Mensajes, Catalogo, Mi local**.

## 3. Pedidos

Secciones **Nuevos, En curso, Historial** (hoy y ultimos 7 dias). Escuchar `orders` en tiempo real
filtrando por `branch_id`, y recargar al volver a primer plano.

- **Nuevo** = `status == 'placed'` **y** `payment_status == 'paid'`. Sin pago confirmado no se muestra
  como nuevo ni suena.
- Detalle: `order_items`, `order_delivery_details`, notas y **total de productos** (`subtotal`).
  No mostrar metodo de pago ni cargos de ACME.
- Repartidor: solo el primer nombre, con `rpc('merchant_order_drivers', {'p_order_ids': ids})`.

### Un solo boton por estado

| Estado | Boton | Accion |
|---|---|---|
| Nuevo | **Aceptar pedido** | Pide el tiempo y pasa a `preparing` |
| `confirmed` | **En preparacion** | Pide el tiempo y pasa a `preparing` |
| `preparing`, o `assigned` / `driver_accepted` con `prep_minutes != null && ready_at == null` | **Listo para recoger** | `merchant_mark_order_ready` |
| Lo demas | Sin boton | Lo mueve el repartidor |

Antes de cada accion, volver a leer el pedido: si el estado cambio, refrescar y no escribir.

**Aceptar con tiempo** (igual que el portal):

```dart
final now = DateTime.now().toUtc().toIso8601String();
await supabase.from('orders').update({
  'status': 'preparing', 'accepted_at': now, 'preparing_at': now, 'prep_minutes': minutos,
}).eq('id', orderId).select('id');   // si no devuelve filas: no tiene permiso
await supabase.from('order_status_history').insert({
  'order_id': orderId, 'from_status': estadoAnterior, 'to_status': 'preparing',
  'actor_type': 'merchant_staff', 'note': 'Listo en unos $minutos min',
});
```

**Listo:** `rpc('merchant_mark_order_ready', {'p_order_id': orderId, 'p_note': null})`.

### Selector de tiempo

Hoja inferior con botones grandes **10, 15, 20, 30, 45, 60 min** y "Otro" con − y + de 5 en 5.
Un toque elige y confirma.

### Rechazar o cancelar

Hasta antes de `picked_up`. Motivos como botones: "Se agoto el producto", "No podemos atender ahora"
(`store_issue`), "El cliente lo pidio" (`customer_request`), "Otro" (`store_issue`, con texto).

```dart
await supabase.rpc('merchant_cancel_order', params: {
  'p_order_id': orderId, 'p_reason_code': codigo, 'p_reason_text': texto, 'p_refund_amount': null,
});
```

Confirmar antes: el pedido ya esta pagado y **la devolucion no es automatica**. Texto:
"ACME se comunicara con el cliente para devolverle el dinero".

## 4. Recojos

Solo para la cuenta de **ACME Recojos** (`branch_id = 00000000-ac3e-4ec0-0000-000000000002`).
No tienen tiempo de preparacion.

| Estado | Se muestra | Boton |
|---|---|---|
| Nuevo | Nuevo | **Aceptar recojo**: `status = 'confirmed'`, `accepted_at` e historial |
| `confirmed` | Recibido | **Buscar repartidor**: `merchant_mark_order_ready` |
| `ready_for_pickup` | Buscando repartidor | |
| `assigned` | Esperando que acepte | |
| `driver_accepted` | Repartidor asignado ("Va a recoger" si `heading_to_pickup_at`) | |
| `picked_up` / `on_the_way` / `delivered` | Paquete recogido / En camino / Entregado | |

Mostrar que se lleva, punto de recojo, punto de entrega y telefonos
(`order_delivery_details`; ver `ErrandCard.tsx` del portal para los campos).

## 5. Mensajes

- Canales del negocio: `customer_store` (cliente) y `driver_store` (repartidor), tabla `conversations`.
- Abrir o crear: `rpc('get_or_create_order_conversation', {'p_order_id': id, 'p_channel': canal})`.
- Lista con contador de no leidos; sonido al llegar un mensaje con la app abierta.
- En recojos no hay chat del negocio: la base solo permite cliente y repartidor.

## 6. Catalogo

Tablas `categories`, `products`, `modifier_groups`, `modifier_options`, `product_modifier_groups`,
siempre del `merchant_id` de la cuenta.

- Lista por categoria con foto, precio e **interruptor Disponible / Agotado** (`products.is_active`).
  Es la accion principal.
- Crear y editar: nombre, descripcion, categoria, foto (camara o galeria), **un solo precio**
  "costo base + empaque" (guardar en `base_price`, `packaging_cost = 0`), adicionales y disponible.
  Se escribe el precio del local: el 15% lo agrega ACME al mostrarlo al cliente.
- Foto: bucket `product-images`, comprimida antes de subir (max. 1200 px). Revisar la ruta de
  carpetas en `adminService.ts` del portal para que la base la permita.
- Ocultar en vez de borrar.

## 7. Mi local

- **Atencion:** tres botones grandes Abierto / Pausado / Cerrado. Escribe
  `merchant_branch_status` (`is_open`, `accepting_orders`, `status_code`, `pause_reason`), igual que
  `branchAttentionService.ts`. Al abrir, `merchant_branches.accepts_orders = true`.
  Si `status_code == 'onboarding_pending'`, no dejar abrir.
- **Horario de hoy:** abrir y cerrar del dia (`merchant_branch_hours`, `day_of_week` 0 = domingo).
  Ojo: cambia ese dia de **todas las semanas**; decirlo en pantalla.
- **Alta demanda:** la calcula sola la base (`demanda_actual`). Mostrar el aviso, sin interruptor.
  Si el local no da abasto, usa **Pausado** con el motivo.
- **Resumen de hoy:** pedidos entregados y suma de `subtotal`.
- **Probar sonido** y aviso en rojo si las notificaciones estan apagadas, con boton a los ajustes.
- **Soporte:** correo `soporte@acmepedidos.com`.
- **"Entrar al portal web"** (abre el navegador con `url_launcher`): "Para horarios de la semana,
  ubicacion, datos del local y reportes".

## 8. Alarma de pedido nuevo

- Canal Android propio `business_new_order`, importancia maxima y tono largo.
- Repetir hasta que abran el pedido o deje de estar en `placed`. Boton "Silenciar" solo para ese pedido.
- Pantalla "Nuevo pedido" con **Ver y aceptar**.
- Pedir permiso de notificaciones y recomendar quitar la optimizacion de bateria a la app.

## 9. Pendiente en el servidor (no esta hecho)

1. Push al negocio cuando un pedido queda pagado (`kind: 'pedido_local'`) y cuando lo cancelan.
   Hoy solo se avisa a clientes y repartidores.
2. Push al negocio de mensajes nuevos: `messages_push` hoy excluye a los participantes `merchant`.
3. La funcion `push` debe enviar esos avisos por el canal `business_new_order`, y hay que publicarla.

La app registra el telefono como hoy (`register_device_token` con `p_app: 'client'`).

## No va en la app

Metodo de pago del cliente, cobros, liquidaciones, reportes, promociones, mapa, cobertura,
horario semanal y asignacion manual de repartidor.

## Como probar

Con un pedido real pagado: suena, se acepta con tiempo, el cliente ve "En preparacion", llega la
oferta al repartidor, se marca listo, y el portal web muestra lo mismo en cada paso. Repetir con un
rechazo, un recojo y un producto agotado.
