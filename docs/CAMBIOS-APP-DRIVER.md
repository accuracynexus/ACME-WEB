# ACME-DRIVER: cambios pendientes

Las migraciones `202612290003`, `004`, `005` y `009` ya estan aplicadas en la base.

**Urgente:** la seccion 1. La app actual muestra como ganancia el 100% del envio.

## 1. Pagos por comision y bono

Se acabo el sueldo. El repartidor gana por pedido:

```
ganancia = driver_commission + driver_bonus + tip_amount
```

- `driver_commission`: 65% del costo de envio. No cuenta la tarifa de servicio, los productos
  ni el recargo por lluvia.
- `driver_bonus`: S/ 3 en los pedidos en que el cliente pago el recargo por lluvia, granizada
  o festividad; si no, 0.
- `tip_amount`: la propina, completa.

La base calcula y guarda las dos primeras al asignarse el pedido. **La app no las recalcula**
en pedidos ya tomados.

### Antes de aceptar (oferta)

Todavia no hay `driver_commission`. Estimar asi:

```dart
final pay = await supabase.rpc('get_driver_pay') as Map<String, dynamic>;
// { "commission_rate": 0.65,
//   "bonus": { "active": true, "amount": 3, "reason": "Lluvia" } }
final conRecargo = (order.pricingBreakdown?['concepts'] as List? ?? const [])
    .any((c) => c['key'] == 'weather' && (c['amount'] as num) > 0);
final estimado = order.deliveryFee * pay['commission_rate'] +
    (conRecargo ? pay['bonus']['amount'] : 0) + order.tipAmount;
```

### Archivos

| Archivo | Cambio |
|---|---|
| `order.dart` | Campos `driverCommission` (nullable) y `driverBonus`. `driverEarning` hoy devuelve solo la propina: usar la formula de arriba. |
| `order_model.dart` | Leer `driver_commission`, `driver_bonus` y `pricing_breakdown`. |
| `settlement_datasource.dart` | `getTodaySummary` hoy suma el 100% de `delivery_fee`: sumar `driver_commission`, `driver_bonus` y `tip_amount`. |
| `offer_card.dart` | Mostrar "Ganas S/ X" y, si hay bono, "incluye bono S/ 3". |
| `active_order_screen.dart` | Cambiar la fila "Envio" por "Tu comision", "Bono" y "Propina". |
| `delivered_dialog.dart` | Total ganado con el mismo desglose. |
| `history_screen.dart`, `earnings_screen.dart` | Totales por comision + bono + propina. |

### Aviso de bono activado

En `home_screen.dart`, si `bonus.active`:

> **Bono activado (Lluvia). Aprovecha en realizar pedidos.** +S/ 3 por pedido

Consultar `get_driver_pay` al abrir la app, al volver a primer plano y cada minuto.

## 2. Espera en la puerta: de 10 a 5 minutos

- `active_order_screen.dart`: `_espera = Duration(minutes: 5)` y los textos "10 minutos"
  ("El cliente tiene 5 minutos para recibir", "Se cumplieron los 5 minutos de espera").
- Actualizar el comentario de `order_remote_datasource.dart`.

## 3. Notificacion de mensajes con sonido

Hoy **no suena** con la app abierta: no hay nada escuchando los mensajes.

- Escuchar la tabla `messages` (stream), ignorando los propios y los del chat abierto, y
  llamar a `NotificationService.show` con `tag: 'mensaje:#<order_code>'`.
- `show` usa `onlyAlertOnce: true`: para mensajes debe ser `false`, o solo suena el primero.
- Marcar con un contador el boton del chat.
- Con la app cerrada llega por push (`kind: 'mensaje'`, canal `acme_driver_orders`). Falta
  publicar la funcion `push` (`supabase functions deploy push`) y la clave de Firebase.

## 4. Las ofertas llegan mientras el local cocina

Columnas en `orders`: `prep_minutes` (lo que dijo el local) y `ready_at` (null = aun cocinando).

- En la oferta y el pedido activo: si `ready_at == null && prep_minutes != null`, mostrar
  "Listo en ~X min" (desde `preparing_at`); si `ready_at != null`, "Listo para recoger".
- Escuchar `orders.ready_at` y avisar "Ya puedes recogerlo" con sonido.
- Deshabilitar "Recogi el pedido" mientras `ready_at == null && prep_minutes != null`.

## 5. Chat separado en dos

Pedido normal: **Chatear con el cliente** y **Chatear con el local**.
Recojo: solo **Chatear con quien pidio**.

```dart
final res = await _client.rpc(AppConstants.rpcGetOrCreateOrderConversation, params: {
  'p_order_id': orderId,
  'p_channel': 'driver_store', // o 'customer_driver'
});
```

- `chat_remote_datasource.dart`: `getOrCreateConversation(orderId, channel)`.
- `chat_provider.dart`: la clave del provider incluye el canal.
- `chat_screen.dart`: titulo segun el canal ("Cliente" o el nombre del local).
- `route_timeline.dart`: boton "Chatear con el local" en la parada de recojo (no en recojos).

## Mientras no se actualice la app

Ven como ganancia mas de lo que se les va a pagar, no ven el bono, la cuenta atras dice
10 minutos y solo pueden escribir al cliente. Conviene avisar a los repartidores.
