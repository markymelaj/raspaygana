# Raspa y Gana — preapertura y QA

V6 pública en preapertura. La rama de trabajo contiene la candidata y su entorno de Neon QA.

- [Estado de Work, pruebas y pasos pendientes](docs/ESTADO_WORK.md)
- [Traspaso a Work](docs/TRASPASO_WORK.md)
- [Migración Neon](database/001_neon.sql)
- [Verificación](database/verify_neon.sql)
- [Pruebas](tests/campaign.test.js)
Node 22 o superior. Instalar con `npm ci`, compilar con `npm run build` y validar con `npm test`. Las migraciones se aplican exclusivamente en la base dedicada `raspaygana`. `database/campaign.sql` pertenece al entorno anterior de Supabase. Pagos y premios permanecen cerrados.
