# ACME-CLIENT: cambios pendientes

Las migraciones `202612290003` a `202612290009` ya estan aplicadas en la base.
Las secciones 1 a 4 necesitan que antes se **publique el servidor de pagos**.

## 1. Medios de pago: Yape directo primero, Pago con Culqi despues

**Por que hoy falla "Tarjeta":** la app envia `payment_method: 'card'`, el servidor lo manda a
Izipay y la app solo sabe abrir Culqi.

`checkout_screen.dart`, `_buildPaymentMethodSelector`, quedan dos opciones en este orden:

| Orden | Titulo | `payment_method` | Detalle |
|---|---|---|---|
| 1 (preseleccionada) | Yape directo | `yape_directo` | Yapeas el monto exacto al numero de ACME |
| 2 | Pago con Culqi | `culqi` (**valor nuevo**) | Se abre la pasarela y ahi eliges el medio |

- Borrar las opciones "Tarjeta" y "Yape por Culqi" y la maqueta de tarjeta.
- `payment_flow.dart`: reemplazar `kPagoTarjeta` y `kPagoYapeCulqi` por `kPagoCulqi = 'culqi'`.
  Cambiar tambien el valor inicial de `_metodoPago` (hoy `kPagoTarjeta`) a `kYapeDirecto`, y los
  `paymentMethod = 'card'` por defecto en `quote_provider.dart`, `courier_payment_service.dart` y `payment_flow.dart`.
- Dialogo "Pago no completado": el respaldo de Yape directo es "Pagar con Culqi" (`culqi`).
- Propinas (`tip_flow.dart`): enviar `culqi` donde hoy se envie `card`.
- **Izipay:** no mostrarlo. La app no tiene como abrir su formulario. Solo si mas adelante se
  integra y se ve bien en el celular, iria como tercera opcion.

## 2. Yape dentro de Culqi: solo desde S/ 25 en productos

Se cuentan los productos con el 15% incluido y **sin Bebidas ACME**.

- Si no llega a S/ 25, abrir Culqi **sin** `yape` ni `billetera` en la lista de metodos
  (`CulqiConfig.methods`), y decir en la opcion: "Yape en Culqi desde S/ 25".
  Yape directo sigue disponible con cualquier monto.
- El servidor rechaza con 409 un pago con Yape por Culqi que no llegue al minimo: mostrar el
  mensaje que devuelve. El pago por billetera (QR) **no** lo puede frenar el servidor; por eso
  hay que quitarlo de la lista.
- Se mantiene el minimo de S/ 6 de Culqi.

## 3. Yape directo: pedir nombre y apellido

Reemplazar el campo "Nombre que figura en tu Yape" por dos campos obligatorios:
**Primer nombre** y **Primer apellido** (minimo 2 letras cada uno). Se envian juntos:

```dart
nombrePagadorYape: '${nombre.text.trim()} ${apellido.text.trim()}',
```

Guardarlos en el telefono para no volver a pedirlos.

## 4. Recargo por lluvia o festividad

Con el bono activo, la cotizacion trae en `client_groups` una linea `key: "lluvia"`
(S/ 3.50). La app ya pinta los grupos en un bucle, asi que aparece sola: **no sumar nada**,
`total` ya la incluye. Comprobar que se ve en el resumen y en el detalle del pedido.

## 5. Espera en la puerta: de 10 a 5 minutos

- `order_tracking_screen.dart`: los dos `Duration(minutes: 10)` de la cuenta atras.
- `order_status_watcher.dart`: `_esperaEnPuerta` a 5 minutos y el texto "te espera 10 minutos".
  El aviso "Te quedan 2 minutos" (`_avisoAntesDeVencer`) se queda igual: saldra a los 3 minutos.

## 6. Notificacion de mensajes con sonido

- Con la app abierta: `chat_unread.dart` ya llama a `mostrarMensaje`. Probar que **suena** al
  llegar un mensaje del local y del repartidor; no debe sonar con ese chat abierto.
- Con la app cerrada: llega por push (`kind: 'mensaje'`). Falta publicar la funcion `push`
  (`supabase functions deploy push`) y tener cargada la clave de Firebase.
- Al tocar el aviso, abrir la ficha del pedido.

## 7. Mapa: mostrar donde esta el cliente

`lib/shared/widgets/map_picker_screen.dart`:

- `myLocationEnabled: true` **solo cuando el permiso de ubicacion ya fue concedido** (guardar
  el resultado en el estado). Sale el punto azul de "aqui estoy".
- Agregar un boton "Ir a mi ubicacion" que centre la camara ahi.
- El pin del centro sigue marcando la direccion elegida: son dos marcas distintas.

## Ya aparece en el codigo (sin commit): solo verificar

- Quitar "Empaquetado".
- Precio de catalogo con el 15% (`get_catalog_markup`). **Urgente publicarlo**: el 15% ya se cobra.
- Chat separado con el local y con el repartidor (`get_or_create_order_conversation`).
- Estado "En preparacion" con repartidor ya asignado.

## Reglas de cobro (referencia)

- Los precios ya incluyen IGV: no mostrar ni sumar linea de IGV.
- El cliente no paga comision de Yape ni de Culqi.
- Productos, Envio, Tarifa de servicio (2.2% hasta S/ 100, 1.8% por encima, sobre el precio
  con el 15%) y el total los calcula el servidor. No recalcularlos.
- Textos como "ira por Culqi, que cobra mas comision" ya no son ciertos: quitarlos.
