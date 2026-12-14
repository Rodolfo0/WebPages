# Modelo de datos y persistencia

## Fuente de verdad

El contenido de un sitio debe existir como un documento versionado y validado. No conviene almacenar una copia distinta para el editor React, la publicación React y la exportación Astro. La implementación canónica y sus tipos están en `resources/site-document`; sus consumidores importan desde `resources/site-document/index.ts`.

    type SiteDocument = {
      version: 1
      site: {
        title: string
        slug: string
        description?: string
        theme: ThemeTokens
      }
      pages: PageDocument[]
    }

    type PageDocument = {
      id: string
      path: string
      blocks: BlockInstance[]
    }

    type BlockInstance = {
      id: string
      type: string
      props: Record<string, unknown>
    }

`ThemeTokens` v1 incluye `colors.background`, `colors.text`, `colors.accent`, `typography.heading`, `typography.body` y `spacing`. Los colores son hexadecimales; las fuentes (`sans`, `serif`, `mono`) y el espaciado (`compact`, `comfortable`, `spacious`) son opciones cerradas. El schema aplica los valores iniciales definidos por el contrato cuando se omite el tema o alguno de sus tokens.

`createSiteDocumentSchema(blockRegistry)` construye el validador con los schemas y `defaultProps` del registro de bloques. Los props omitidos toman sus valores iniciales; cada schema de props debe rechazar claves desconocidas. El documento también rechaza propiedades extra en sitio, tema, página y bloque, tipos de bloque sin registrar, versiones distintas de 1, rutas o slugs mal formados y páginas o bloques con IDs repetidos dentro de su ámbito.

Cada cambio debe pasar por una validación de esquema. Una migración futura podrá convertir documentos antiguos a una versión nueva antes de editarlos o publicarlos.

### Migraciones del documento

`version` identifica la forma persistida. Para introducir v2, conserva la validación de v1, agrega una función pura `migrateV1ToV2` y actualiza el discriminador al terminar la conversión. Las conversiones se ejecutan en orden antes de validar con el schema de la versión actual. Valida el resultado final con el registro vigente, guarda un borrador migrado como nueva revisión y conserva los snapshots publicados inmutables. Si no existe una ruta de migración desde la versión leída, rechaza el documento con un error de versión no compatible; no lo reescribas parcialmente.

## D1

El ID de la base enlazada al Worker se configura con `D1_DATABASE_ID`. Es una
variable de configuración de build: en producción se define como variable del
Environment `production` de GitHub Actions; para un build local de producción se
puede usar `.env.production.local`, que Vite carga y Git ignora. Los builds de
producción fallan si la variable no está definida. En desarrollo local se usa
un ID de prueba para que Miniflare pueda crear su binding local.

Tablas iniciales sugeridas:

### users

- id
- auth_subject
- email
- created_at
- updated_at

`auth_subject` es el ID que entrega Supabase Auth y es único. La aplicación no guarda contraseñas, hashes ni tokens. Los IDs internos son UUID generados en el servidor.

Al crear una cuenta, el servidor crea también su fila local usando el ID y el email devueltos por Supabase Auth. La operación es idempotente por `auth_subject`. Si falla, al iniciar sesión se comprueba la fila y se crea si aún falta, antes de permitir operaciones privadas. La identidad nunca se toma del cuerpo de una petición.

### projects

- id
- created_by
- name
- slug
- status
- draft_document_json
- draft_revision
- published_version_id
- created_at
- updated_at

El slug debe ser único dentro de la modalidad de URL administrada. El dashboard
normaliza nombres y slugs a minúsculas, números y guiones, y rechaza valores
vacíos, duplicados y rutas reservadas. Al editarlo se actualizan en la misma
operación la columna indexada `projects.slug` y `draft_document_json.site.slug`.
El servidor es dueño de `site.slug`: al guardar un borrador sustituye el valor
recibido por el del proyecto en la misma sentencia, salvo que la columna tenga
un formato inválido (solo posible en filas insertadas a mano). Los borradores guardados
antes de esta regla pueden diferir hasta su siguiente guardado; al publicar se
debe tomar `projects.slug`.

`created_by` conserva quién creó el proyecto, pero no concede acceso. La autorización se deriva de `project_members`. Cada proyecto tiene un único rol de sistema `owner`, asignable a un máximo de tres membresías activas. Al crear el proyecto, se crean en una sola transacción el rol y la membresía owner inicial. Siempre debe quedar al menos un owner activo.

`draft_document_json` conserva el `SiteDocument` completo como JSON validado por la aplicación y por la restricción `json_valid` de D1. `draft_revision` es un entero que empieza en 0 y aumenta en cada escritura que modifica el borrador, incluido el cambio de slug. Guardar un borrador exige enviar la revisión base; la actualización incluye `draft_revision = base` en su condición, de modo que una copia antigua no sobrescribe una más reciente y el servidor responde con conflicto. El slug se mantiene también en la columna indexada para resolver `/s/:slug`; ambas copias deben actualizarse juntas.

Cada proyecto nuevo parte de la plantilla de portafolio como un `SiteDocument`
v1. El servidor crea el proyecto, el rol `owner` y su membresía inicial en el
batch atómico de D1; el borrador inicial incluye las secciones previstas para
la plantilla de portafolio.

### Autorización por proyecto

- `project_permissions`: catálogo global de permisos con código estable, descripción y marca de si puede asignarse a roles personalizados.
- `project_roles`: roles vinculados a un proyecto. Cada proyecto tiene solo el rol de sistema `owner` al crearse; los owners pueden crear roles personalizados para ese proyecto.
- `project_role_permissions`: permisos globales concedidos a cada rol del proyecto. La referencia al rol debe impedir asignar un rol de otro proyecto.
- `project_members`: membresía de un usuario local en un proyecto, con rol y estado `active` o `inactive`. La clave `(project_id, user_id)` evita membresías duplicadas, pero permite hasta tres owners distintos. Triggers de D1 y operaciones del servidor impiden una cuarta membresía owner activa y revocar o eliminar la última.

Los owners tienen todos los permisos. `sharing:manage`, `owners:manage` y `project:delete` son exclusivos del rol de sistema `owner`. Los roles personalizados solo reciben permisos explícitamente asignados por un owner; esto puede incluir publicar, consultar o gestionar mensajes y exportar. Los presets (por ejemplo, Editor y Lector) son configuraciones iniciales para crear roles personalizados; no se crean automáticamente como roles del proyecto ni necesitan una fila propia en D1.

### site_versions

- id
- project_id
- document_json
- referenced_asset_ids_json
- document_version
- created_at
- published_at

Cada fila representa un snapshot publicado. `referenced_asset_ids_json` guarda un arreglo JSON de IDs obtenido por el servidor al validar el documento: cada tipo de bloque declara qué props contienen referencias reales a assets. No se buscan IDs en textos arbitrarios. Un trigger de D1 rechaza cualquier `UPDATE`, así que el documento y sus referencias permanecen inmutables; volver a publicar crea otra fila. `published_version_id` solo puede apuntar a una versión del mismo proyecto. Al eliminar un proyecto, sus versiones se eliminan en cascada.

`POST /api/projects/:projectId/publish` valida el `draft_document_json` completo, normaliza `site.slug` con el slug del proyecto y comprueba que cada asset referenciado pertenezca al proyecto. En un batch atómico crea una fila inmutable de `site_versions` y cambia `projects.published_version_id` y `status`; nunca modifica `draft_document_json`. La revisión base evita publicar una copia que quedó desactualizada mientras se editaba.

### site_addresses

- id
- project_id
- kind: `managed_path` o `custom_domain`
- hostname: null en las direcciones administradas, que usan el host de la aplicación
- path_prefix
- verification_status: `pending`, `verified` o `failed`
- is_primary
- created_at
- updated_at

Cada fila es una dirección donde se sirve el sitio publicado de un proyecto. La
combinación de hostname y prefijo es única; como SQLite considera distintos los
nulls de un índice único, las direcciones administradas tienen su propio índice
sobre el prefijo. Cada proyecto tiene como máximo una dirección principal.

Cada proyecto tiene exactamente una fila `managed_path`, `/s/<slug>`, siempre
`verified` y, mientras no exista otra, principal. La crean y actualizan triggers
de D1 al insertar un proyecto o cambiar `projects.slug`, y se elimina en cascada
con el proyecto. Otros triggers impiden borrarla, moverla a otro proyecto,
cambiar su tipo o darle un prefijo distinto del slug. La aplicación no la
escribe, así que un Worker anterior a la tabla tampoco puede desincronizarla.
La migración `0005` creó la de cada proyecto existente.

Las filas `custom_domain` deben guardarse normalizadas: hostname en minúsculas
sin punto final y prefijo `/` o segmentos `[a-z0-9-]` sin barra final. Un `CHECK`
lo exige. Solo participan en la resolución cuando están `verified`. Las reglas de
resolución están en [Publicación y dominios](07-publicacion-y-dominios.md#direcciones-del-sitio).

### assets

- id
- project_id
- r2_key
- filename
- content_type
- byte_size
- alt_text
- created_at

Los bytes y metadata se administran de forma privada según la membresía y permisos del proyecto. La ruta pública solo puede servir un asset si pertenece al proyecto y su ID está en `referenced_asset_ids_json` del snapshot apuntado actualmente por `projects.published_version_id`; un asset usado solo por el borrador no es público.

### form_submissions

- id
- project_id
- site_version_id
- form_id
- form_type
- payload_version
- payload_json
- status
- created_at

Solo los formularios públicos crean filas, con `status = 'unread'`. Los valores enviados se guardan en `payload_json` como un objeto JSON; D1 rechaza cualquier otro valor. El resto de columnas son metadata para identificar e interpretar ese objeto:

- `form_type` indica qué formulario lo produjo (hoy solo `contact`).
- `payload_version` indica la forma del objeto para ese tipo. El par (`form_type`, `payload_version`) selecciona en `resources/messages/domain/forms.ts` el schema con el que se lee; `readStoredFormSubmission` devuelve `null` si no conoce el par o el objeto ya no cumple el schema. Cambiar los campos de un tipo exige una versión nueva y conservar o convertir la anterior.
- `form_id` es el id del bloque que mostró el formulario.
- `site_version_id` es el snapshot publicado que contenía ese bloque, y permite recuperar sus textos. Queda en `null` si esa versión se borra, de modo que podar versiones nunca borra mensajes.

El servidor resuelve `project_id` y `site_version_id` desde el slug y la versión publicada, y comprueba en ese snapshot que `form_id` es un formulario activo del tipo indicado; nunca acepta esos valores del cliente sin verificarlos. No se guardan IP, user agent ni otra metadata. Las longitudes de los campos (para `contact`, 100, 254 y 5000 caracteres) se validan en el servidor antes de serializar.

Para `contact`, versión 1, el objeto es `{"name": "...", "email": "...", "message": "..."}`. La migración `0004` recrea la tabla desde el formato anterior de una columna por campo; si había filas, las convierte a ese objeto con `form_id = 'legacy-contact'` y `site_version_id` nulo.

La bandeja cambia `status` mediante acciones con estado de origen: `mark_read` (`unread` → `read`), `archive` (`unread` o `read` → `archived`) y `restore` (`archived` → `read`). El estado de origen forma parte del `UPDATE`, de modo que una acción tardía no deshace otra; si no corresponde, el estado no cambia. Eliminar borra la fila. El listado se ordena por `created_at` e `id` descendentes y pagina con ambos, porque `created_at` solo tiene precisión de un segundo.

### form_submission_rate_limits

- project_id
- bucket_key
- window_ms
- window_start
- count

Contadores de ventana fija del formulario público. La clave primaria es `(project_id, bucket_key, window_ms, window_start)`. `bucket_key` vale `project` o `ip:<HMAC-SHA256>`, calculado con el secreto `FORM_RATE_LIMIT_SECRET`, así que la dirección IP nunca se guarda. Cada envío incrementa sus contadores en el mismo batch que inserta el mensaje, y ese batch borra las filas con más de 48 horas mediante el índice de `window_start`. Se eliminan en cascada con el proyecto.

## R2

R2 almacenará los bytes de imágenes y exportaciones. D1 solo conservará metadata, relaciones de propiedad y claves de objetos.

Las claves de objetos no deben depender únicamente del nombre original. Deben incluir el proyecto y un identificador generado por la aplicación. `assets.r2_key` es única; `filename`, `content_type`, `byte_size`, `alt_text` y fechas son metadata. La fila del asset se relaciona con el proyecto y hereda el acceso permitido por sus membresías y roles.

## Índices

Crear índices para las consultas reales del MVP:

- Membresías por usuario, proyecto y estado; roles por proyecto.
- Proyecto por slug.
- Direcciones por hostname y prefijo, por prefijo administrado y por proyecto.
- Versiones por project_id y fecha.
- Assets por project_id.
- Mensajes por project_id, estado y fecha.
- Mensajes por site_version_id, para la clave foránea.
- Contadores del formulario por fecha de inicio de ventana, para la limpieza.

Los timestamps se guardan como milisegundos Unix en columnas enteras. Los estados permitidos son `draft`, `published` y `archived` para proyectos; `active` e `inactive` para membresías; `unread`, `read` y `archived` para mensajes.

### Migraciones D1

La infraestructura de ambas bases se agrupa en `database/`; la estructura y los comandos están en [database/README.md](../database/README.md).

El esquema Drizzle vive en `database/d1/schema.ts`. `pnpm db:generate` crea el SQL versionado y su snapshot en `database/d1/migrations/`; revisa la migración antes de aplicarla. Los triggers de inmutabilidad y pertenencia de la versión publicada, y los que sincronizan la dirección administrada (`0005`), se expresan como SQL en la migración porque Drizzle no los representa en el schema TypeScript. Conserva esos triggers al crear cambios posteriores.

El baseline local inicial usa `projects.created_by` y el modelo de membresías. La D1 remota puede conservar la versión anterior de `0000` con `projects.owner_id`; como no hay datos, recrea la base remota vacía y actualiza `D1_DATABASE_ID` si esa migración ya se aplicó. Si aún no se aplicó, el primer despliegue puede usar el baseline actual sin recrear la base. Así se evita una migración `DROP`. Consulta [Base de datos](../database/README.md) para el procedimiento.

### Migraciones Supabase

Los cambios SQL específicos de Auth viven en `database/supabase/migrations/` y se aplican
con `supabase --workdir database db push --linked`. Tienen su propio historial en
`supabase_migrations.schema_migrations`; Wrangler y Drizzle administran solo D1.
El workflow de producción aplica ambas series antes de desplegar el Worker.
La configuración de GitHub y el uso local del CLI están en
[Autenticación y seguridad](04-autenticacion-y-seguridad.md).
