# Planificador de vacaciones

Calendario compartido, por año y persona. La interfaz incluye vista anual/mensual, períodos de fechas, deshacer última edición, festivos de empresa protegidos y sincronización sin sobrescribir las fechas de la otra persona.

## Despliegue seguro

1. En Cloudflare, comprobar el Worker `calendario-api` y su binding D1 `DB`. Confirmar que `calendars` contiene `year INTEGER PRIMARY KEY` (o índice único), `company_days`, `agus_days`, `neal_days`, `updated_at` y no tiene otros campos requeridos sin valor por defecto.
2. Exportar una copia privada de D1 y registrar la versión desplegada del Worker anterior. No subir datos de vacaciones ni backups al repositorio.
3. Coordinar el cambio para evitar ediciones durante el breve intervalo de despliegue. Actualizar el código del Worker con `worker/calendar-api.mjs` sin cambiar el binding ni la base existente. No ejecutar SQL que borre o reinicie 2026. La API devuelve un año nuevo vacío en GET y crea su fila solamente en el primer cambio explícito. Desde ese momento, `/save` devuelve HTTP 409: las pestañas antiguas deben recargarse al publicar el frontend; no pueden guardar instantáneas de ambos usuarios. `/changes` sigue admitiendo cambios de 2026.
4. Verificar GET `/calendar` (compatibilidad 2026), GET `/calendar?year=2026` y GET `/calendar?year=2027` (año correcto, API v2). Comparar las selecciones de 2026 con el respaldo privado. No añadir fechas ficticias a producción.
5. Publicar `index.html` en la rama que sirve GitHub Pages y comprobar ambos años. Si el backend sigue antiguo, la nueva interfaz se bloquea en edición, no manda fechas de 2027 a 2026. Si falla el despliegue, mantener el bloqueo de `/save` y corregir el frontend o el Worker v2. No reactivar guardados de instantáneas antiguas ni restaurar datos antiguos sobre cambios reales sin revisar.

Los días protegidos de empresa de 2027 deben cargarse solo una vez confirmado el calendario laboral correspondiente; no se copian los de 2026. Se conserva la política de acceso del Worker existente: CORS no es autenticación. Si se quiere acceso privado, implantar autenticación antes de ampliar el uso y coordinarlo con los dos usuarios.

## Pruebas aisladas

Node 24 (o versión que incluya `node:sqlite`): `node --test tests/*.test.mjs`. Las bases de prueba son en memoria y solo contienen datos ficticios. `node tests/preview.mjs` sirve una vista local aislada en `http://127.0.0.1:4178`.
