# Publicación y dominios

## Despliegue de la aplicación

GitHub Actions publica el Worker al hacer push a `main` o al ejecutar
manualmente el workflow en esa rama. El orden es lint, build de producción,
migraciones D1 remotas y `wrangler deploy`. El plugin de Cloudflare genera la
configuración de Wrangler en `dist/server/wrangler.json` durante el build. El
comando de migraciones usa `--config dist/server/wrangler.json`; no sigue el
archivo de redirección `.wrangler/deploy/config.json` que consume `wrangler
deploy`. Ambos comandos usan la configuración generada por el mismo build. D1
registra cada migración aplicada y los siguientes despliegues solo ejecutan las
pendientes.

Antes del primer despliegue, crea una base D1 llamada `site-creator-d1` y un
bucket R2 llamado `site-creator-r2` en la cuenta de Cloudflare. El binding D1
`DB` y el binding R2 `FILES` ya están definidos por `.openai/hosting.json` y
`vite.config.ts`; la base debe existir antes de ejecutar el workflow. El Worker
se publica con el nombre `site-creator`. Créalo una vez en Cloudflare si quieres
que el token de GitHub solo necesite permiso de edición.

En GitHub, crea el Environment `production` y configura:

- Secret `CLOUDFLARE_API_TOKEN`, con permisos para editar Workers y escribir en
  D1, limitado a la cuenta del proyecto.
- Secret `CLOUDFLARE_ACCOUNT_ID`, con el ID de esa cuenta.
- Variable `D1_DATABASE_ID`, con el UUID de `site-creator-d1`.
- Variable `VARS_JSON`, con un objeto JSON que incluya
  `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY`, además de cualquier otra variable
  pública requerida por el Worker.
- Secret `SECRETS_JSON`, con un objeto JSON de secretos runtime; usa `{}`
  si el Worker no necesita secretos adicionales. El workflow los pasa a Wrangler
  durante el despliegue sin mostrarlos en los logs.

No guardes el token en el repositorio. El token necesita permisos Workers Edit
para publicar el Worker y D1 Edit para las migraciones, ambos limitados a la
cuenta del proyecto. Si Wrangler debe crear el Worker en el primer despliegue,
el token también necesita permisos para crearlo.

Si el lint o build falla, no se ejecutan migraciones. Si una migración falla,
Wrangler revierte esa migración y el workflow no publica el Worker. Si la
migración pasa pero falla el despliegue, el esquema permanece aplicado; por eso
las migraciones deben ser compatibles con el Worker anterior y los cambios
destructivos deben retirarse en un despliegue posterior. No se restaura D1
automáticamente porque eso puede descartar escrituras recientes.

## Publicación del MVP

La primera versión usa una URL administrada por subruta:

    /s/mi-portafolio

El flujo es:

1. El usuario publica un borrador válido.
2. Se crea una versión inmutable.
3. El proyecto apunta a esa versión como published_version_id.
4. La ruta pública resuelve el slug.
5. React renderiza únicamente el snapshot publicado.

El editor usa `POST /api/projects/:projectId/publish` y exige que el borrador esté guardado antes de habilitar el botón. El servidor requiere `publication:publish`, valida el documento completo, registra las referencias de assets del propio proyecto y comprueba la revisión del borrador. La inserción del snapshot y el cambio del puntero se ejecutan juntos en D1. Las filas de `site_versions` son inmutables: cada publicación agrega una nueva fila, y las ediciones posteriores solo cambian el borrador.

Los cambios posteriores se quedan en el borrador hasta que el usuario vuelva a publicar.

El menú de cada card del dashboard también ofrece «Publicar sitio» (o «Publicar de nuevo») y «Despublicar sitio» a quien tenga `publication:publish`, siempre con confirmación. Publicar desde la card usa el mismo `POST` con la `draftRevision` que devolvió la lista de proyectos: publica el último borrador guardado, y si cambió desde entonces responde `409`.

`DELETE /api/projects/:projectId/publish` despublica el sitio. Exige el mismo permiso, pone `published_version_id` en `NULL` y devuelve el estado a `draft` (un proyecto archivado sigue archivado). Desde ese momento la página pública, sus assets y su formulario responden `404`, como un sitio nunca publicado. No borra snapshots ni toca el borrador, y volver a publicar crea un snapshot nuevo. Despublicar un sitio que no está publicado responde `400`.

## Normalización de slugs

El slug debe:

- Usar minúsculas.
- Permitir letras, números y guiones.
- Tener hasta 63 caracteres.
- Rechazar rutas reservadas.
- Ser único dentro del espacio de publicación.
- Mantener redirecciones si cambia y el producto decide soportarlas.

El dashboard normaliza acentos, espacios y puntuación antes de validar. Los
slugs `admin`, `api`, `app`, `assets`, `auth`, `help`, `login`, `mail`,
`messages`, `projects`, `public`, `register`, `s`, `settings`, `status` y `www`
están reservados. La lista solo se aplica al elegir un slug: ampliarla no deja
inaccesible un sitio existente. El servidor permite que un proyecto conserve un
slug que ya tenía aunque ahora esté reservado, y reenviarlo sin cambios no toca
el borrador ni adelanta su revisión. El dashboard solo envía el slug si la
persona edita el campo. Al cambiar un slug, el servidor actualiza la
columna indexada del proyecto y el slug de su borrador en una sola operación.

El slug sugerido a partir del nombre se recorta a 63 caracteres. El que escribe
la persona no se recorta: si es demasiado largo o está en blanco, se rechaza.

El formato y la longitud se definen en `shared/slug`; la normalización y los
reservados, en `resources/projects/domain/project.ts`.

## Resolución de la dirección pública

`/s/:slug` usa `resolvePublishedSite` (`resources/publication/server`), que busca
la dirección administrada `/s/<slug>` en `site_addresses` (ver «Direcciones del
sitio»):

| Caso | Respuesta |
| --- | --- |
| Publicado y no archivado | `200` |
| Inexistente, sin publicar, archivado o con formato inválido | `404`, con la misma página |
| Válido salvo por las mayúsculas | `308` a minúsculas con los mismos parámetros, sin consultar D1 |
| Fallo de D1 | `500`, sin detalle |

- Al cambiar un slug, el anterior deja de resolver y queda libre. No hay
  redirecciones desde slugs anteriores.
- La ruta no tiene `error.tsx` a propósito: con él, Vinext responde `200` cuando
  falla D1.
- Un snapshot ilegible responde `404` y registra `published_snapshot_unreadable`
  con los IDs del proyecto y de la versión, sin contenido.
- Un snapshot que ya no cumple el registro de bloques vigente responde `404` y
  registra `published_snapshot_invalid`, también solo con IDs. Lo mismo pasa si
  no tiene página `/`.
- Las respuestas no se almacenan en caché (ver «Caché e invalidación»).
- La página renderiza los bloques de la página `/` del snapshot con los mismos
  componentes del editor y el tema del documento. Los bloques ocultos no se
  incluyen en el HTML. El formulario de contacto recibe
  `/api/sites/{slug}/messages` como destino.
- La página se puede indexar y lleva la metadata descrita en «SEO básico».

## Direcciones del sitio

El slug es la dirección administrada del proyecto, no su identidad: la identidad
es `projects.id`. El slug es único en toda la plataforma porque también podrá
servir como subdominio. Las direcciones por las que se sirve un sitio se guardan
en `site_addresses` como hostname más prefijo de ruta, lo que cubre estas formas:

1. Subruta administrada: /s/mi-portafolio. Existe para todos los proyectos.
2. Dominio propio por proyecto: www.estudio-ejemplo.com, con prefijo `/`.
3. Subdominio bajo un dominio compartido: mi-portafolio.producto.com.
4. Dominio propio compartido con subrutas: misitio.com/portafolio.

Hoy solo existe la primera. La fila `/s/<slug>` de cada proyecto la mantienen
triggers de D1 a partir de `projects.slug`, que sigue siendo la fuente de verdad:
la aplicación nunca la escribe. Las demás formas usarán filas `custom_domain`
cuando exista la gestión de dominios. Falta definir si el subdominio
administrado será una fila propia o se derivará del slug.

`resolvePublishedSiteAt(database, { hostname, pathname })` resuelve cualquier
dirección; acepta un `URL` tal cual. Hoy solo lo usa `resolvePublishedSite`, con
la dirección administrada:

- Primero busca un dominio propio verificado del hostname y elige el prefijo más
  largo que contenga la ruta. Solo se consideran prefijos de hasta tres segmentos
  con formato de slug.
- Si el hostname no tiene dominios verificados, busca `/s/<slug>`. Un dominio
  propio nunca sirve direcciones administradas, ni las de otros proyectos.
- Primero elige la dirección y después comprueba el proyecto. Si el prefijo más
  largo pertenece a un proyecto sin publicar o archivado, la respuesta es `404`;
  no se usa un prefijo más corto.
- Devuelve el snapshot, la dirección encontrada y `pagePath`, la ruta de la
  página dentro del sitio (por ejemplo `/blog` para `/s/ana/blog`).
- Las filas `pending` o `failed` no participan en la resolución.

Nunca uses el `site.slug` de un snapshot para resolver ni para construir URLs:
los snapshots son inmutables y conservan el slug que tenía el proyecto al
publicarse. El formulario de contacto sigue usando
`/api/sites/{slug}/messages`. Funciona también en un dominio propio, porque
todo proyecto conserva su dirección administrada.

## Dominio propio

`site_addresses` ya guarda el hostname, el prefijo, el estado de verificación
y la dirección principal; su unicidad impide que dos proyectos reclamen la misma
dirección. La implementación futura necesitará además:

- Registro y normalización del hostname y el prefijo desde el panel, con
  rechazo del host de la propia aplicación.
- Instrucciones DNS.
- Comprobación de propiedad.
- Emisión o gestión de certificado TLS.
- Redirección de HTTP a HTTPS.
- Enrutar en el Worker las peticiones de otros hosts hacia la página pública,
  que hoy solo existe en `/s/:slug`.
- Cambiar la dirección principal: hoy siempre es la administrada, y al promover
  otra hay que desmarcarla en la misma operación.

La compra de dominios y la configuración DNS no forman parte del MVP.

## Caché e invalidación

La página pública no se guarda en ninguna caché, así que la ventana es cero: la
petición siguiente a una publicación confirmada ya sirve el nuevo snapshot.

- `app/s/[slug]/page.tsx` declara `dynamic = 'force-dynamic'`. Cada petición
  lee de D1 el `published_version_id` activo y Vinext responde con
  `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`.
- No hay nada que invalidar al publicar: el cambio del puntero en D1 es la
  invalidación.
- Si más adelante se cachea en el edge, la clave debe incluir el ID de la
  versión publicada, o publicar debe purgar la URL. Hay que documentar la ventana
  elegida aquí.

## SEO básico

El título y la descripción son `site.title` y `site.description` del documento.
Se editan en el editor con **Datos del sitio** y, como el resto del borrador, se
publican con la siguiente publicación. Una descripción vacía se elimina del
documento.

`generateMetadata` de `/s/:slug` los lee del snapshot y Vinext los escribe en el
HTML inicial, renderizado en el servidor:

- `<title>` y `<meta name="description">`, que se omite si no hay descripción.
- `<link rel="canonical">` con la dirección administrada `/s/<slug>`, hoy la
  única y la principal. Cuando existan dominios propios, debe apuntar a la
  dirección principal.
- Open Graph (`og:type`, `og:title`, `og:description`, `og:url`,
  `og:site_name`) y `twitter:card` `summary`.

La URL absoluta se construye con el header `Host` de la petición
(`managedSiteUrl`): `https` en cualquier host desplegado y `http` en
`localhost`. Si el `Host` no es un host con puerto opcional, se omiten la URL
canónica y `og:url`. Todavía no hay imagen para compartir ni `robots.txt` o
sitemap.
