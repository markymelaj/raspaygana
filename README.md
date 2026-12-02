# Raspa y Gana — V6 preapertura

Sitio estático responsive y catálogo con personalización local. No hay compra, premio activo, ni integración Mercado Pago. El panel protegido por Basic Auth administra borradores. El servidor solo guarda en una base Supabase dedicada configurada con variables privadas. Nunca se expone la clave de servicio al navegador.

## Configuración
- Aplicar `database/campaign.sql` exclusivamente al nuevo proyecto de Raspa y Gana.
- Configurar `RYG_SUPABASE_URL`, `RYG_SUPABASE_SERVICE_KEY` y `RYG_ADMIN_PASSWORD_HASH` en Vercel production. La contraseña debe tener alta entropía; generar scrypt de 32 bytes (N=16384,r=8,p=1, salt hexadecimal 18b094458ca4c48a7df257c50ea25bfd). No incluir secretos en GitHub.
- El panel requiere HTTPS. Si no hay base, exporta JSON y no asegura persistencia. No se permite activar campaña ni crear cobros.

## Puertas de lanzamiento
Validar bases y financiación; verificar identidad del proveedor; implementar autenticación de clientes, órdenes verificadas por webhook idempotente, inventario transaccional, emisión de raspes, entrega/canje y auditoría. No confiar en una confirmación de pago de cliente ni en localStorage. Revisar diseño y flujo en navegador real. Conectar dominio propio.
