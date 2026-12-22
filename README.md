# Minim 2 - Backend

Ejercicio: implementar tests end-to-end y tests de contrato, e integrar su ejecución en las pipelines de CI/CD.

## Qué ya estaba hecho

- Los tests end-to-end de la API: arrancan el servidor real con un MongoDB en memoria y hacen peticiones HTTP.
- La documentación con Swagger.
- El CI, que ejecuta el linter, el build y los tests.

## Qué he implementado

- **Tests de contrato** (`test/contract/`): comprueban que la API responde lo que dice Swagger. Se ejecutan con `npm run test:contract`.
- **Errores de Swagger**: los tests de contrato encontraron diferencias con la API y he corregido la documentación.
- **Un test que fallaba** los lunes y martes (`test/progress-summary.test.ts`).
- **CI/CD**: un job nuevo ejecuta los tests de contrato. Si falla, la imagen de Docker no se publica.

## Prompts IA

- [IA_LOG.md](IA_LOG.md)
