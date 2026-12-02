# Raspa y Gana — preparación Neon
Rama work/neon-production: código preparado, no migrado ni desplegado. V6 pública sigue en preapertura.
- [Traspaso a Work](docs/TRASPASO_WORK.md)
- [Migración Neon](database/001_neon.sql)
- [Verificación](database/verify_neon.sql)
- [Pruebas](tests/campaign.test.js)
Node 22+, npm install, npm test; generar lockfile y auditar antes de desplegar. Solo DB exclusiva raspaygana. Configurar secretos en Vercel, no en repo. database/campaign.sql legado Supabase, NO ejecutar en Neon. Sin pagos ni premios activos.