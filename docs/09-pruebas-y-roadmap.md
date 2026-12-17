# Pruebas y roadmap

## Comandos de prueba

Los tres niveles se ejecutan por separado:

```sh
pnpm test:unit
pnpm test:integration
pnpm test:e2e
```

- `test:unit` descubre pruebas Vitest en los recursos. Usa Node para reglas y
  handlers; las pruebas de componentes pueden seleccionar JSDOM y React
  Testing Library.
- `test:integration` ejecuta primero las pruebas `*.integration.test.ts` con
  Vitest (`vitest.integration.config.ts`). Son las que importan código de
  servidor que arrastra los bloques: Playwright no puede cargar sus CSS Modules.
  Después ejecuta las `*.integration.spec.ts` con Playwright. `test:unit` excluye
  las carpetas `tests/integration/`.
- La parte de Playwright levanta Vinext con el runtime local de Cloudflare en el
  puerto `5180` y llama la ruta real de login contra el proyecto Supabase de
  prueba. Usa credenciales incorrectas deliberadamente, por lo que no crea una
  cuenta.
- La integración también comprueba el rechazo de sesión ausente, el cambio de
  contraseña sin usuario y la preparación/validación de estado del enlace de
  recuperación sin enviar correos ni consumir un token real.
- La integración del formulario de contacto
  (`resources/messages/tests/integration/`) crea una D1 local temporal con
  `getPlatformProxy` de Wrangler, le aplica las migraciones del repositorio y
  la borra al terminar, sin tocar la D1 local de desarrollo. Inserta snapshots
  publicados directamente para aislar las pruebas de resolución pública; la publicación
  se comprueba en resources/projects/tests/integration/publish-project.integration.test.ts, y
  comprueba el guardado, el `404` uniforme, el honeypot, los límites por IP y
  por proyecto, la concurrencia y la limpieza de contadores. También llama la
  ruta real en el Worker local. El servidor de desarrollo de Vinext bloquea
  por sí mismo los orígenes ajenos antes del handler; ese caso se cubre en las
  pruebas unitarias. El envío desde la página publicada queda para el E2E del
  Issue 28, cuando `/s/:slug` muestre los bloques del sitio (Issue 22).
- La integración de la bandeja
  (`resources/messages/tests/integration/inbox.integration.spec.ts`) usa la
  misma D1 temporal, creada por `shared/testing/temporary-d1.ts`. Comprueba cada operación con
  owner, roles con y sin permisos, membresía inactiva y usuario ajeno; el
  aislamiento entre proyectos; la paginación de mensajes con la misma fecha y
  las transiciones de estado. En el Worker local comprueba el `401` sin sesión
  y el `403` sin `Origin`. El recorrido desde el envío hasta la bandeja queda
  para el E2E del Issue 28.
- La integración de slugs (`resources/projects/tests/integration/`) comprueba en
  una D1 temporal la unicidad con creaciones y cambios simultáneos, y que el slug
  del borrador siempre coincide con el del proyecto. La de publicación
  (`resources/publication/tests/integration/`) comprueba la resolución de slugs y
  de direcciones: la fila administrada que mantienen los triggers, el prefijo
  más largo de un dominio verificado, que no se recurra a un prefijo más corto y
  las restricciones de unicidad y formato de `site_addresses`.
  En el Worker local solo prueba los casos que no consultan D1, porque la base de
  desarrollo puede no tener tablas; los demás se verifican a mano en un build de
  producción servido en local.
- `test:e2e` recorre la interfaz con Playwright: inicia sesión con una cuenta de
  prueba ya confirmada, comprueba la redirección a `/app/projects`, cierra sesión
  desde el panel de proyectos y valida en el servidor que la sesión terminó. No
  crea cuentas ni envía correos.

### Ubicación de las pruebas

Cada recurso contiene sus pruebas en `resources/<resource>/tests/`; las utilidades de `shared/` guardan las suyas en `shared/<módulo>/tests/`. Las
subcarpetas indican el nivel:

```text
resources/auth/tests/
  unit/
  integration/
  e2e/
```

La configuración de Vitest y Playwright permanece en la raíz, pero los casos de
prueba pertenecen al recurso que posee el comportamiento. Un E2E que cruce
varios recursos se guarda junto al recurso dueño del flujo principal.

### Configuración de integración y E2E

1. Crea o elige un proyecto Supabase desechable, distinto al de desarrollo y
   producción. Habilita Email/Password y deja activada la confirmación de
   correo.
2. Copia `.env.test.example` a `.env.test.local` y asigna la URL y la clave
   publicable de ese proyecto. El archivo local está ignorado por Git.
   Para utilizar el registro en dos pasos, aplica también las migraciones de
   `database/supabase/migrations/` al proyecto con `supabase --workdir database link` y `supabase --workdir database db push --linked`,
   como indica [Autenticación y seguridad](04-autenticacion-y-seguridad.md).
3. Crea una cuenta de prueba en ese proyecto, confirma su correo una sola vez y
   añade su email y contraseña a `SUPABASE_E2E_EMAIL` y
   `SUPABASE_E2E_PASSWORD` en `.env.test.local`.
4. Ejecuta los comandos por separado. Playwright administra el Worker de prueba
   en el puerto `5180`. Puede convivir con `pnpm dev`, que usa el puerto fijo
   `5173` para desarrollo.
   Si Playwright no encuentra Chromium en el equipo, instala el navegador con
   `pnpm exec playwright install chromium`.

El test de integración solo requiere las dos variables del proyecto. El E2E de
login también requiere la cuenta confirmada. No guardes una clave `service_role`
ni uses cuentas personales.

## Pruebas unitarias

El recurso Auth cubre el contrato interno, la proyección de identidad sin
tokens, el rechazo de sesiones ausentes/inválidas/expiradas, los fallos del
proveedor, las cookies de renovación y los flujos de registro, login, logout y
recuperación. La UI comprueba la solicitud neutral de recuperación, la
confirmación de contraseña y el regreso al formulario cuando vence la sesión.
La entrega de correo y el cambio real de contraseña requieren una comprobación
manual con un proyecto y una bandeja dedicados; no se agregan cuentas ni se
cambian las credenciales de la cuenta usada por el E2E de login.

La autorización de proyectos comprueba que Supabase se resuelva a un usuario
local, que los owners puedan acceder a todos los permisos y que un rol
personalizado solo reciba permisos explícitos y delegables. Las mutaciones
comprueban permiso y membresía en la consulta que modifica el recurso. La
creación del proyecto, el rol owner y la membresía inicial es atómica. La
migración D1 comprueba el máximo de tres owners, la conservación del último y
que la publicación activa solo exponga assets incluidos en su lista validada de
referencias; un ID que aparezca en texto ordinario no cuenta como referencia.

- Validación de SiteDocument.
- Valores por defecto de cada bloque.
- Rechazo de tipos y propiedades desconocidas.
- Normalización de slugs.
- Migración entre versiones del documento.
- Resolución de assets referenciados.
- Conversión del documento a datos Astro.

### Validaciones y reglas de seguridad

Cada regla de seguridad del Issue 27 tiene pruebas que la rechazan de forma
explícita:

| Regla | Pruebas |
| --- | --- |
| Documentos inválidos y propiedades desconocidas en cualquier nivel del `SiteDocument` (documento, sitio, tema, página, bloque y props), tipos no registrados, props que no son JSON, colores y rutas inválidos, IDs y rutas duplicados | `resources/site-document/tests/unit/site-document.test.ts` |
| Slugs reservados, duplicados (también en altas y renombres simultáneos) y mal formados | `resources/projects/tests/unit/project-slug.test.ts`, `resources/projects/tests/integration/slugs.integration.test.ts` |
| Protocolos inseguros (`javascript:`, `data:`, `vbscript:`, `file:` y variantes ofuscadas) en todas las props de enlace de los bloques registrados | `resources/blocks/tests/unit/safe-urls.test.ts` |
| Tipos de archivo no permitidos (SVG, HTML, JS), tamaño mayor a 10 MiB, contenido que no coincide con el formato declarado, dimensiones excesivas y nombres con caracteres de control | `resources/assets/tests/unit/asset-domain.test.ts`, `resources/assets/tests/integration/asset-access.integration.test.ts` |
| Acceso a recursos ajenos: proyectos, publicación, assets (también desde un proyecto propio) y mensajes | `resources/projects/tests/integration/*.integration.test.ts`, `resources/assets/tests/integration/asset-access.integration.test.ts`, `resources/messages/tests/integration/inbox.integration.spec.ts` |
| Sesiones ausentes, inválidas y expiradas: en el adaptador y en cada ruta privada de proyectos y assets, que responden `401` sin consultar D1 | `resources/auth/tests/unit/adapter.test.ts`, `resources/*/tests/unit/private-routes-session.test.ts`, `resources/messages/tests/unit/inbox-handlers.test.ts` |

Si se agrega una regla o una ruta privada, añade su caso a esta tabla.

## Pruebas de integración

- Registro y sesión con el proveedor elegido.
- Creación y lectura de proyectos propios.
- Rechazo de proyectos ajenos.
- Guardado y conflicto de versiones.
- Publicación de un snapshot.
- Subida y asociación de imágenes.
- Recepción de mensajes.
- Generación y descarga de ZIP.

## Pruebas de interfaz

- Crear proyecto desde plantilla.
- Añadir y eliminar bloques.
- Editar una propiedad.
- Reordenar con mouse.
- Reordenar con teclado.
- Cambiar entre vistas de escritorio y móvil.
- Recuperar una sesión expirada sin perder el borrador temporal.
- Mostrar correctamente los estados de guardado y publicación.

## Pruebas de publicación

- La ruta pública no muestra borradores.
- Un slug inexistente devuelve una página de error apropiada.
- El HTML inicial contiene título y descripción del sitio.
- La publicación nueva reemplaza la anterior.
- Dos proyectos no pueden reclamar la misma combinación de dominio y ruta cuando se habilite esa función.

## Fases sugeridas

### Fase 1: base del producto

- Scaffold React y despliegue base.
- Autenticación gestionada.
- D1 y R2.
- Modelo SiteDocument.
- Dashboard de proyectos.

### Fase 2: editor

- Canvas.
- Panel de propiedades.
- Catálogo de bloques de portafolio.
- Autosave.
- Reordenamiento accesible.

### Fase 3: publicación

- Snapshot publicado.
- Ruta pública React.
- SEO básico.
- Formulario y bandeja interna.

### Fase 4: cierre del MVP

- Pruebas unitarias, de integración y E2E.
- Revisión de autorización y validaciones de seguridad.
- Validación del build React y del despliegue.
- Verificación del flujo completo de registro a publicación y mensajes.

### Fase 5: exportación posterior al MVP

- Plantilla Astro.
- Renderizadores Astro de los bloques iniciales.
- ZIP descargable.
- Pruebas de build y ausencia de secretos.

### Fase 6: expansión

- Plantillas de restaurante y landing general.
- Dominios propios.
- Subdominios.
- Subrutas bajo dominio propio compartido.
- Astro SSR o builds estáticos por sitio si los datos de uso justifican el coste.

## Decisiones que conviene revisar después del MVP

- ¿Los usuarios necesitan colaboración o solo propiedad individual?
- ¿La bandeja interna necesita respuestas, etiquetas o notificaciones?
- ¿El formulario requiere email, captcha o moderación?
- ¿La exportación Astro debe generar solo código fuente o también un build listo para desplegar?
- ¿La publicación React entrega suficiente HTML inicial y rendimiento?
- ¿Los dominios deben ser gratuitos mediante subdominios o parte de un plan de pago?
- ¿Qué límites de almacenamiento e imágenes cubren el uso real?
