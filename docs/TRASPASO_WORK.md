# Raspa y Gana — traspaso a Work
**Estado al 2 diciembre 2026:** V6 pública en preapertura, nueva rama de preparación Neon no desplegada. No hay base dedicada, cobros, premios financiados ni campaña activa.

## Identidad y alcance
GitHub público: https://github.com/markymelaj/raspaygana ; main V6 9d3fc838b5e52b3b50dd4d19724b84e89094274d, rama work/neon-production.
Vercel: raspaygana-demo, prj_QK5koAxkAomNg02JH4T80maWiQ3q, equipo sistemas-1879s-projects (team_Tq7CFPlyAA5EEB2bLKv6bG7Z).
Web: https://raspaygana-demo-sistemas-1879s-projects.vercel.app/?v=600 ; panel /api/admin.
No tocar ningún otro proyecto o base de datos. No divulgar secretos en repo público, logs o chat. Dominio raspaygana.cl pendiente de verificar propiedad y DNS.

## Entregado
- database/001_neon.sql: 17 tablas, auditoría de borradores, validación de nombre de DB y gates que impiden activar pagos/premios.
- database/verify_neon.sql: comprobación de esquema, presupuesto y estado cerrado.
- lib/neon-campaign.js: persistencia de borradores con consultas parametrizadas y revisión optimista.
- lib/campaign-validation.js: validación en servidor; fechas diciembre 2026 Chile.
- api/admin.js: adaptado a Neon; requiere credencial nueva en entorno, falla cerrado sin ella.
- tests/campaign.test.js: pruebas unitarias; instalar dependencia y correr suite real. Las comprobaciones de lógica con mocks no equivalen a pruebas SQL o navegador.
- package.json: driver fijado; generar y revisar lockfile antes del deploy.

## P0 — resolver infraestructura
La conexión Vercel devolvió 403 para Marketplace/storage/variables production; Neon API rechaza aprovisionar organización gestionada por Vercel. Usar Work con acceso autorizado a dashboard/CLI. Vercel Storage → Create Database → Neon → crear proyecto NUEVO raspaygana, plan gratuito si disponible y confirmar cualquier costo; DB interna también debe llamarse raspaygana. Vincular exclusivamente raspaygana-demo, no reutilizar otras DB. Confirmar current_database() antes de DDL. Aplicar 001_neon.sql en entorno aislado, ejecutar verify_neon.sql; verificar que guardado incrementa revisión y auditoría, conflicto devuelve 409; luego aplicar a nueva DB de producción. NO usar database/campaign.sql legado Supabase. Configurar rol de ejecución mínimo separado del rol migrador. Configurar DATABASE_URL en Vercel, no en cliente. Generar credencial admin nueva, RYG_ADMIN_PASSWORD_HASH (scrypt 32 bytes, salt hex 18b094458ca4c48a7df257c50ea25bfd, N=16384,r=8,p=1). No reutilizar contraseñas provisionales. Preferir auth real con MFA, cookies HttpOnly/Secure, revocación y rate limit. Probar 401/200. npm install, lockfile, npm test, npm audit, desplegar rama previa y verificar; luego merge y producción. V6 queda intacta hasta aprobación. Conectar Git y dominio propio solo tras verificar. 

## P1 — producto antes de Mercado Pago
- Individual $990: una tarjeta y un raspe personal. Dúo $1.490: una tarjeta, raspe comprador y segundo raspe en la tarjeta. Premium $1.990: una tarjeta, raspe comprador, colección. No vender dos tarjetas como Dúo. Precio CLP entero desde servidor.
- Compra: cuenta verificada; crear orden idempotente; pendiente/rechazado no emite nada; en entorno aislado usar fixtures sin dinero. No confiar en localStorage, ID/roles o precio del cliente. 
- Mis regalos: después de pago confirmado, raspe propio protagonista y tarjeta guardada, editable, enviable después o de uso personal. Tokens opacos con hash en DB; no PII en URL. Segundo raspe exclusivamente Dúo; una sola reclamación, transacciones y concurrencia.
- Referidos: OG card real por enlace, mensaje veraz, beneficio digital garantizado por invitación verificada, límites y prevención de autorreferidos. No afirmar que alguien ganó si no es real. No chances monetarias de referidos hasta validar jurídicamente.
- Comercios: QR/código, atribución, comisión propuesta 15% sobre venta pagada, reversión por reembolso, ledger y liquidación. Canje único, sin acceso a órdenes ajenas.
- Panel: usuarios, roles, órdenes, campañas, lotes, presupuesto, fondos, términos versionados, inventario, reclamos, entrega, conciliación y auditoría. Campaña propuesta $130.000, 14 premios: 5×2.000, 4×5.000, 3×10.000, 1×20.000, 1×50.000; ventanas 5/8/12/18/23 diciembre; cierre 24 diciembre. Reclamo 10 días; entrega propuesta en 2 días hábiles después de verificación. Fechas editables antes de publicación. Importes no financiados. Validar prepago o transferencia y privacidad.
- Revisión jurídica y aceptación del proveedor: no condicionar premio a recaudación ni manipular ganadores. Si no es admisible la modalidad, separar producto pagado de promoción gratuita sin compra. Publicar condiciones, método/probabilidades y fondo financiado antes de activar. No retirar gates por conveniencia. Esquema es base de datos cerrada, no motor de adjudicación.

## P2 — diseño agencia y QA
Gift card $50.000 visible arriba, catálogo de montos antes de productos, Dúo protagonista, bosque/crema/oro/rojo, ilustraciones propias y tarjetas atractivas. Usar referencias del chat como dirección de arte, no incrustar capturas completas. Evitar diseño genérico, stock artificial, estrellas de confianza falsas, logotipos de proveedores sin integración. No presentar premios propuestos como disponibles. Diseñar pantallas reales de compra, pospago, raspe, regalo, invitación y admin. Optimizar OG y assets; revisar capturas Chromium 360/390/768/1440, contraste AA, teclado, accesibilidad, desbordes, enlaces y previsualización WhatsApp. La V6 solo tiene catálogo y preview local; falta revisión visual real.

## P3 — Mercado Pago (último paso)
Confirmar que proveedor acepta mecánica comercial; sandbox primero. Checkout Pro u opción autorizada, preferencia en servidor con monto y moneda correctos, external_reference de orden. Verificar firma webhook según docs vigentes, consultar API de pago, cotejar estado, monto, moneda, referencia y receptor. Duplicados y eventos desordenados idempotentes. Nunca confiar en redirect. Confirmación y emisión de derechos en transacción; reembolso/contracargo, conciliación y soporte. Secretos solo en Vercel: MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, URL canónica. No activar antes de legal, fondos y pruebas.

## Aceptación
Admin 401/200, guardar y recargar desde otro dispositivo, conflicto 409, roles/IDOR, precios manipulados, pago duplicado/pendiente/rechazado/incorrecto, entrega exactamente 1 tarjeta y raspe comprador (+ segundo solo Dúo), enlaces opacos inválidos/expirados, canje concurrente único, referidos verificados, reversión comisiones, auditoría, privacidad, prueba móvil y escritorio, dominio HTTPS y rollback. Separar pruebas realmente ejecutadas de las pendientes. Mientras no estén cerrados estos puntos, mantener preapertura pública sin cobros ni premios activos.
