# Mercado Pago para Raspa y Gana

## Checkout Pro en QA

El código usa la API de Preferencias de Checkout Pro y acepta únicamente `sandbox_init_point` con un host de sandbox de Mercado Pago. El acceso se limita a un Preview de `raspaygana-demo` y al proyecto Neon dedicado. Vercel muestra MP_ACCESS_TOKEN y MP_WEBHOOK_SECRET únicamente en Production. Solo se verificaron los nombres y su entorno. El código disponible sigue limitado a QA y el sitio público conserva el despliegue V6.

1. Renueva cualquier Access Token expuesto desde **Integraciones → Raspa y Gana → Credenciales de producción**. Utiliza el panel y el gestor de secretos. No copies tokens, firmas ni claves de acceso a GitHub, al chat o a URLs con parámetros.
2. Usa la rama QA `br-floral-darkness-bcizw66y`, proyecto `wispy-flower-02484472`, base interna `raspaygana`. Allí se ejecutaron `004_mercadopago_sandbox.sql` y `005_mercadopago_access.sql`. El nombre del acceso de la aplicación debe ser `ryg_checkout_runtime`, con pertenencia solo al grupo `ryg_checkout_access`. El propietario de la rama puede crear ese login y asignar una contraseña mediante `\password` en psql. No uses el propietario como credencial de la aplicación.
3. Configura solo en el Preview autorizado `RYG_CHECKOUT_DATABASE_URL` (URL TLS de ese login de QA), `RYG_MP_SANDBOX=1`, `RYG_MP_SANDBOX_ACCESS` (64 caracteres hexadecimales aleatorios), `MP_ACCESS_TOKEN` (credencial de prueba), `MP_WEBHOOK_SECRET` y `MP_COLLECTOR_ID` (identificador de la cuenta vendedora de prueba). El flujo usa redirección desde el servidor y no necesita la Public Key en el navegador.
4. Despliega ese Preview y configura `/api/checkout-webhook` como la URL HTTPS de notificaciones de prueba para el evento **Pagos**. El enlace privado al checkout del Preview utiliza el fragmento `#acceso=<clave>` y lo elimina de la barra al abrirse. Comparte ese acceso de forma privada.
5. Usa una cuenta compradora separada y tarjetas de prueba chilenas. Comprueba compra aprobada, rechazada y pendiente, reintento y regreso a la tienda con el navegador original. La página ignora el estado del retorno de Mercado Pago y consulta el pago por API. Verifica la firma desde el simulador de notificaciones si los pagos de prueba no generan el webhook. No abras la prueba a clientes externos.

- [Crear una preferencia](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/create-payment-preference)
- [Referencia de la API](https://www.mercadopago.cl/developers/es/reference/online-payments/checkout-pro-preferences/overview)
- [Webhooks de Checkout Pro](https://www.mercadopago.cl/developers/en/docs/checkout-pro-preferences/payment-notifications)
- [Producción](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/go-to-production?scope=prod)

## Primera compra real

La primera compra Individual de $990 participa en la campaña. Se limita a un comprador que ya tenga correo verificado y a una única orden. El código de Production usa la preferencia de producción, exige el receptor configurado y verifica por API el importe, moneda, referencia, estado y fecha de aprobación. Un pago confirmado emite en una transacción la tarjeta, el raspe personal y, si se aprobó dentro de la vigencia, la entrada al sorteo. Un aviso repetido conserva la misma emisión. El reembolso o contracargo revoca el raspe y deja registro de la participación invalidada.

La autorización de venta privada se configura en `ryg.first_purchase`. Además requiere campaña activa, fondos declarados para los 14 premios y el sorteo ($630.000), versión legal aprobada y dentro de vigencia, copia HTML de las bases en `bases/` y las credenciales limitadas del proyecto dedicado. `RYG_MP_FIRST_PURCHASE` queda apagada por defecto. El sitio continúa sin venta pública. Las confirmaciones de pagos ya iniciados deben seguir atendiéndose al cerrar nuevas ventas, para lo cual se cierra `sales_open` y se dejan disponibles el secreto y la notificación de pagos.

La aplicación de Mercado Pago quedó en Checkout Pro con la API de Preferences, que utiliza el sitio. Su evento Pagos quedó configurado en producción hacia `https://raspaygana-demo-sistemas-1879s-projects.vercel.app/api/checkout-webhook`. Vercel guardó el identificador de la cuenta receptora como `MP_COLLECTOR_ID` de producción. La simulación oficial confirmó en los registros del despliegue `dpl_D3u4U8kq8uSEDUBaqvmSSZPjnZza` que la firma era válida y que la credencial instalada pertenecía a la cuenta chilena esperada. El endpoint respondió 503 porque las ventas están cerradas y conservó la posibilidad de reintento. Una solicitud sin firma recibió 401. La simulación no creó pagos ni órdenes.

Pendiente antes de abrir la invitación: publicar la versión final de las bases, habilitar un comprador con correo verificado, conectar el rol limitado de Neon y validar la adjudicación instantánea. La primera compra real debe verificarse de extremo a extremo. El proveedor fue aceptado según confirmación del organizador.

Cada gift card instantánea requiere recaudación asignada por un valor de 2,5 veces su monto, contabilizada una vez. Las tres gift cards de $10.000 consumen $75.000 entre las tres. La suma asignada para habilitar las 14 es $325.000. Si quedan premios sin adjudicar, pasan al sorteo complementario. El premio de $500.000 del 31 de diciembre conserva una entrada por raspe válido y es independiente de este umbral. El orden de asignación, tratamiento de devoluciones y método de adjudicación deben quedar en las bases antes de habilitar.

## Verificación realizada

Las pruebas de código usan respuestas de pago de ejemplo y claves ficticias. Neon QA verificó con registros sintéticos el monto del Dúo, que un pago pendiente no habilita raspes, que una aprobación duplicada o un aviso tardío no los repite y que el reembolso los revoca. Estos registros no son pagos efectuados en Mercado Pago ni adjudicaciones de premios.

El Preview `dpl_DytK52ekXhzHp8VQwMxthDofAJUk` se desplegó con el commit `01dfe292c479a3dbaa0e49a33c0ced9ab511e322`; la página respondió HTTP 200 y el checkout informó que estaba cerrado. En QA existe el rol limitado `ryg_checkout_runtime`. La migración `006_first_purchase.sql` se aplicó en Neon QA y en la base dedicada de producción, donde se comprobó que no hay autorizaciones de pago ni participaciones. En PostgreSQL local se verificó el flujo con datos sintéticos: autorización cerrada sin bases o fondos, correo verificado, una sola orden de $990, reintento, pago pendiente, importe incorrecto, aprobación repetida y reembolso. El Preview `dpl_BxiYPgJ67Jk12JrCbeSq9CvEVreQ` mostró la tarjeta Individual en escritorio y a 390 px, con el checkout cerrado. No se realizó ningún cobro real.
