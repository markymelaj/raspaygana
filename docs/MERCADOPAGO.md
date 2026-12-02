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

## Condiciones pendientes para la primera compra real

- Confirmación de Mercado Pago para el rubro y la mecánica de tarjeta pagada con raspe. Separar las credenciales de producción, los accesos restringidos y la conciliación de las pruebas.
- La migración base `001_neon.sql` se aplicó y se comprobó en la rama principal `br-restless-recipe-bcwjbcya` de la base dedicada `raspaygana`. La verificación dio 17 tablas, cero productos habilitados, cero reclamos y pagos y premios cerrados. La conexión de ejecución y la migración de pedidos reales siguen pendientes. El código actual rechaza Production y los registros `live_mode=true`. Se requiere implementar y verificar la entrega real de tarjeta, el raspe con inventario financiado y la inscripción al sorteo antes de habilitar un cobro.
- Cargar las bases finales, cantidades e inventario por monto, reglas de asignación, quién participa con el segundo raspe Dúo, reglas de reclamo y fecha límite. Definir cómo se verifica el correo o teléfono y desde qué canal se enviarán comprobantes y avisos. Recoger un dato de contacto no acredita que la persona lo controle.
- Una vez habilitado y verificado el flujo, habilitar una compra interna del producto Individual de $990 CLP con el comprador indicado. Comprobar una sola confirmación, tarjeta, elegibilidad y reembolso antes de abrir el checkout a clientes.

## Verificación realizada

Las pruebas de código usan respuestas de pago de ejemplo y claves ficticias. Neon QA verificó con registros sintéticos el monto del Dúo, que un pago pendiente no habilita raspes, que una aprobación duplicada o un aviso tardío no los repite y que el reembolso los revoca. Estos registros no son pagos efectuados en Mercado Pago ni adjudicaciones de premios.

El Preview `dpl_DytK52ekXhzHp8VQwMxthDofAJUk` se desplegó con el commit `01dfe292c479a3dbaa0e49a33c0ced9ab511e322`; la página respondió HTTP 200 y el checkout informó que estaba cerrado. En QA existe el rol limitado `ryg_checkout_runtime`; no quedó conectado a Vercel. El ajuste de activación de sandbox se cerró sin guardar cuando el titular pidió pasar directo a una compra real.
