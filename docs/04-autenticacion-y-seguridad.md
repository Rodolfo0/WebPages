# Autenticación y seguridad

## Principio

No se debe construir un sistema de contraseñas propio. El registro, el almacenamiento seguro de credenciales, la recuperación de acceso, la verificación de email y la gestión de sesiones deben delegarse a una librería o servicio reconocido y mantenido.

La implementación usa Supabase Auth gestionado y su SDK oficial con `@supabase/ssr` en Cloudflare Workers. El proveedor permanece dentro de `resources/auth/server/supabase-adapter.ts` y `supabase-server.ts`; no se construyen contraseñas ni sesiones propias.

## Adaptador

La aplicación debe ocultar el proveedor detrás de una interfaz pequeña:

    type AuthUser = {
      id: string
      email: string
    }

    interface AuthAdapter {
      getUser(): Promise<AuthUser | null>
      requireUser(): Promise<AuthUser>
      signOut(): Promise<void>
      applyResponse(response: Response): Response
    }

`createAuthAdapter(request, bindings)` crea una instancia por petición y selecciona el proveedor. El contrato también incluye consulta de existencia de correo (`emailExists`), registro, login, reenvío de confirmación, solicitud de recuperación, verificación de enlaces y actualización de contraseña. Sus resultados y errores usan tipos internos; nunca devuelven el cliente, la sesión, tokens, metadata ni errores originales de Supabase.

La API pública para el servidor se importa desde `resources/auth/server`; los tipos compartidos desde `resources/auth`. Los route handlers de `app/` obtienen los bindings de Cloudflare y delegan en esas entradas.

Las cookies de sesión son `HttpOnly`, `SameSite=Lax` y `Secure` en HTTPS. El navegador consulta las rutas de la aplicación y no instancia el SDK de Supabase; la lectura y renovación de tokens ocurre en el servidor. La UI revalida la sesión al volver a enfocar la ventana.

Las superficies HTTP privadas usan `withAuthUser(request, bindings, user => response)`: valida con `requireUser()`, entrega solamente `AuthUser` al recurso y conserva cookies y encabezados de renovación incluso al denegar acceso. Si se usa el adaptador directamente, hay que finalizar toda respuesta con `applyResponse()`. No se deben perder los `Set-Cookie` del SDK ni cachear respuestas privadas.

`getUser()` valida con el servidor de Auth, reutiliza esa comprobación solo dentro de la misma petición y devuelve `null` para sesiones ausentes, inválidas o vencidas sin posibilidad de renovación. `requireUser()` rechaza esos casos con errores internos y HTTP 401; una caída del proveedor produce 502 y una configuración incompleta 503. Un access token vencido se renueva mediante el SDK si su refresh token todavía es válido. La invalidación y eliminación de cookies también se delegan al SDK.

El resto de la aplicación recibe `{ id, email }`, con email obligatorio, no un objeto específico del proveedor. Este `id` identifica al sujeto de autenticación y se relacionará con `users.auth_subject`; no es el UUID interno de la fila D1.

## Flujos

- Registro en dos pasos: comprobar el email y después solicitar contraseña y confirmación. La UI exige que ambas contraseñas coincidan antes de enviar el registro; la confirmación no se incluye en el payload.
- Confirmación de email cuando el proveedor lo requiera.
- Inicio de sesión. Cuando `/api/auth/session` confirma una sesión válida, la pantalla de acceso (`/`) redirige con `location.replace` a `/app/projects`, tanto después del login como al visitarla con una sesión activa. La única excepción es el regreso de un enlace de recuperación (`/?auth=recovery`), que muestra el formulario de nueva contraseña y redirige al guardarla u omitirla.
- Cierre de sesión desde el panel de proyectos, que vuelve a `/`.
- Recuperación y cambio de contraseña mediante el proveedor.
- Renovación y expiración de sesión.
- Mensaje claro para una sesión inválida o expirada.

### Registro en dos pasos

1. La UI solicita solo el correo y envía `POST /api/auth/signup/check-email` con `{ email }`. La ruta exige el origen de la aplicación, valida el email y devuelve únicamente `{ exists: boolean }`, sin caché. El adaptador consulta `public.auth_email_exists` mediante RPC con la clave publicable existente; no crea cuentas ni envía correos.
2. Si existe una cuenta (confirmada, pendiente o invitada), la UI vuelve al login con el correo y ofrece iniciar sesión o recuperar acceso. Si no existe, muestra contraseña y confirmación, y mantiene el correo en solo lectura. «Cambiar correo» regresa al primer paso y descarta las contraseñas. Un error de consulta mantiene al usuario en el primer paso; nunca se interpreta como un correo disponible.
3. El segundo paso envía `POST /api/auth/signup`. La consulta previa no reserva el correo: Supabase sigue siendo responsable de la unicidad y el adaptador conserva el manejo de registros duplicados para cambios ocurridos entre ambos pasos.

Después de que Supabase crea la cuenta, el servidor asegura la fila correspondiente en D1 usando el `id` y el email devueltos por el proveedor. La operación es idempotente por `users.auth_subject`. Si falla la escritura local, el siguiente inicio de sesión vuelve a comprobar la fila y la crea si hace falta; ninguna consulta privada continúa sin una identidad local resuelta. Nunca se toma el ID de usuario del cliente.

#### Configuración en Supabase

La función se crea con [`database/supabase/migrations/20261015000000_add_auth_email_exists.sql`](../database/supabase/migrations/20261015000000_add_auth_email_exists.sql). El CLI aplica solo las migraciones pendientes y registra sus versiones en `supabase_migrations.schema_migrations`; el historial es independiente del de D1. La Data API debe estar habilitada y exponer el esquema `public`.

La función tiene `SECURITY DEFINER` para consultar `auth.users`, fija `search_path = ''` y usa nombres completos de tablas. Solo devuelve la existencia de una coincidencia exacta de correo, ignorando mayúsculas y espacios de los extremos; no devuelve IDs, contraseñas, tokens ni metadata. Revoca los permisos por defecto de `PUBLIC` y concede únicamente ejecución a `anon` y `authenticated`, sin conceder lectura sobre `auth.users`. Esta decisión permite conocer si un correo está registrado también mediante la Data API con la clave publicable.

El workflow `.github/workflows/deploy-production.yml` hace build, aplica las migraciones de Supabase, aplica las de D1 y despliega el Worker. Si falla una migración, no continúa con el despliegue. Una migración completada no se revierte si falla un paso posterior: los cambios de base deben conservar compatibilidad con el Worker anterior. Esta migración agrega una función y no modifica cuentas existentes.

En **GitHub → Settings → Environments → production**, configura:

| Tipo | Nombre | Valor |
| --- | --- | --- |
| Secret | `SUPABASE_ACCESS_TOKEN` | Token personal de Supabase, limitado al proyecto de destino. Para `supabase --workdir database link`, necesita lectura de Project Settings, API Keys y API Key Secrets. |
| Secret | `SUPABASE_DB_PASSWORD` | Contraseña de PostgreSQL del proyecto; no es la contraseña de una cuenta de la aplicación ni una API key. |
| Variable | `SUPABASE_PROJECT_REF` | Referencia del proyecto, el identificador en `https://supabase.com/dashboard/project/<referencia>`. |
| Variable | `VARS_JSON` | Objeto JSON con las variables no secretas del Worker, incluidas `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY`. |
| Secret | `SECRETS_JSON` | Objeto JSON de secretos runtime del Worker; usa `{}` si no necesita secretos adicionales. |

`VARS_JSON` debe ser un objeto JSON, por ejemplo `{"SUPABASE_URL":"https://<referencia>.supabase.co","SUPABASE_PUBLISHABLE_KEY":"sb_publishable_..."}`. El build valida las dos claves requeridas y las incluye en `vars` de la configuración generada por Wrangler. Ese JSON es la fuente de verdad para las variables públicas: las variables del Dashboard que no aparezcan allí pueden ser reemplazadas durante el despliegue. `SECRETS_JSON` debe ser un objeto JSON cuyas claves son nombres de bindings y cuyos valores son strings; GitHub Actions lo guarda temporalmente en el runner y Wrangler lo sube con el despliegue. Los secretos omitidos del JSON se conservan en Cloudflare; bórralos explícitamente cuando quieras retirarlos. Los nombres no pueden repetirse entre ambos objetos. `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` y `SUPABASE_PROJECT_REF` siguen usándose solo para migraciones; no agregues credenciales administrativas ni una clave `service_role` a las variables públicas. La referencia del workflow debe corresponder al proyecto indicado en `VARS_JSON`.

Para aplicar las migraciones al proyecto gestionado usado en desarrollo o pruebas, instala el CLI de Supabase y ejecuta desde la raíz del repositorio:

```sh
supabase login
supabase --workdir database link --project-ref <referencia-del-proyecto>
supabase --workdir database db push --linked
```

`--workdir database` hace que el CLI encuentre `database/supabase/config.toml` y sus migraciones. El workflow usa la misma ruta.

El CLI solicita la contraseña de PostgreSQL; no la incluyas en comandos ni archivos versionados. Si ya ejecutaste el SQL manualmente, esta primera migración puede volver a aplicarlo con `create or replace` y registrar su versión. Si el proyecto ya tiene otras migraciones en su historial, hay que sincronizarlas con el repositorio antes del despliegue; el workflow no repara ni reescribe ese historial automáticamente. Los futuros cambios se agregan como migraciones nuevas, sin editar las versiones ya aplicadas.

Si falta la función o su permiso, la API responde `email_check_not_configured` (503) y la UI no avanza.

#### Registro duplicado al enviar la contraseña

El adaptador traduce `user_already_exists`, `email_exists` y una respuesta de registro sin sesión y con `identities` explícitamente vacío a `account_already_exists` (HTTP 409). Supabase puede devolver esta última respuesta al repetir el registro de una cuenta confirmada; también puede ocultar las identidades de una cuenta invitada. La UI conserva el correo, borra la contraseña y vuelve al inicio de sesión con la opción de recuperar el acceso.

Esta segunda detección usa la respuesta del registro, sin listar usuarios con privilegios administrativos ni usar D1 como fuente de cuentas de Auth. Depende de las señales del proveedor: la ausencia del campo `identities` no se interpreta como cuenta existente. El mensaje de confirmación restante es condicional y no asegura que se creó una cuenta o que se entregó un correo. El error 409 hace visible que el correo ya tiene una cuenta en los casos detectados; la recuperación conserva su respuesta neutral.

La confirmación de email debe funcionar cuando se abre el correo en otro navegador o dispositivo. Para lograrlo con `@supabase/ssr`, la plantilla de confirmación envía `TokenHash` a una página de confirmación de la aplicación; una acción explícita verifica el token mediante `verifyOtp()` y crea la sesión en el navegador que la realizó. No se debe depender del verificador PKCE que quedó en el navegador del registro.

### Recuperación de contraseña

`POST /api/auth/password/recover` solicita el correo y devuelve `{ sent: true }` tanto para cuentas existentes como para correos desconocidos. Los errores operativos no incluyen detalles del proveedor ni confirman la existencia de la cuenta.

En Supabase, configura **Authentication → Email Templates → Reset password** con:

    <a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}">Recuperar acceso</a>

Permite `/auth/recovery/start` en **Authentication → URL Configuration → Redirect URLs** para cada origen local, de prueba y producción. El servidor envía esa URL en `resetPasswordForEmail()`; el proyecto debe tener Email/Password habilitado y correo/SMTP configurado.

El enlace llega a `GET /auth/recovery/start`, que prepara una cookie temporal y redirige al formulario de confirmación. Ningún GET consume el token. `POST /auth/recovery/verify` exige el origen de la aplicación y el estado de ese navegador antes de verificar el token de tipo `recovery`. Crea la sesión mediante Supabase, elimina el estado temporal y redirige sin tokens a `/?auth=recovery`.

La pantalla de nueva contraseña recibe un `AuthUser` validado. `POST /api/auth/password` vuelve a exigir origen y usuario autenticado antes de delegar en `updateUser()`. El proveedor aplica su política de contraseña. Si la sesión venció, la UI solicita un enlace nuevo. Los enlaces expirados o reutilizados se rechazan con un mensaje genérico. Las rutas de logout y actualización de contraseña exigen `Origin` igual al origen de la aplicación, también para clientes HTTP fuera del navegador.

## Autorización

La autenticación identifica al usuario. La autorización decide qué puede hacer con cada recurso.

Cada consulta privada debe resolver `AuthUser.id` contra `users.auth_subject` y comprobar en el servidor una membresía activa en el proyecto y el permiso requerido. La condición de permiso se incluye en la misma consulta que lee o cambia el recurso; una comprobación separada no autoriza una escritura posterior. No basta con ocultar botones en React. Las operaciones que requieren esta comprobación incluyen:

- Leer o modificar un proyecto.
- Subir, eliminar o usar un asset.
- Leer mensajes.
- Crear una versión publicada o despublicar el sitio (ambas con `publication:publish`).
- Generar una exportación.

Cada proyecto tiene un único rol de sistema `owner`, asignado a entre una y tres membresías activas. Todos los owners tienen permisos completos; un owner puede agregar o quitar owners si el proyecto conserva al menos uno y nunca supera tres. La creación del proyecto, del rol owner y de la membresía de quien lo crea se ejecuta en un batch atómico de D1. Los roles personalizados son propios del proyecto y solo pueden usar los permisos asignados por un owner. Publicar, consultar/gestionar mensajes y exportar requieren el permiso correspondiente; los permisos para gestionar roles, owners o eliminar el proyecto quedan reservados al rol `owner`.

El acceso público a archivos tiene una excepción acotada: solo se sirve un asset si pertenece al proyecto y su ID está en la lista de referencias calculada por el servidor para la versión publicada actualmente. Cada bloque declara qué props contienen referencias a assets; el servidor valida el documento antes de guardar esa lista con el snapshot inmutable. La lectura y administración desde el editor siguen siendo privadas y dependen de la membresía y los permisos; que un cliente conozca un `assetId` o `projectId` no concede acceso.

El formulario de contacto es la otra excepción pública. `POST /api/sites/{slug}/messages` no requiere sesión, pero solo crea mensajes en un proyecto no archivado cuyo snapshot publicado tenga, con el id y el tipo que indica la petición, un bloque de formulario visible con `formEnabled`. Exige `Origin` igual al de la aplicación, acepta solo JSON de hasta 16 KiB y responde con el mismo `404` cuando el slug no existe, no está publicado, está archivado o no ofrece el formulario. Sus respuestas no incluyen IDs del proyecto ni datos de sus miembros. El límite por IP usa un HMAC con `FORM_RATE_LIMIT_SECRET`; la IP en claro no se guarda ni se registra. La ruta no escribe logs con el cuerpo, el email, el nombre, el mensaje ni la IP.

La página pública `/s/:slug` no requiere sesión. Lee solo el snapshot publicado de un proyecto no archivado y responde con la misma página `404` si el slug no existe, no está publicado, está archivado o no es válido, para que no se pueda averiguar qué proyectos existen. Un fallo de D1 responde `500` sin detalle. El formulario de contacto resuelve el sitio con la misma función. Los bloques se renderizan con React a partir del snapshot validado, lo que escapa sus textos; los bloques ocultos no se envían en el HTML.

Las direcciones de dominio propio (`site_addresses`) no tienen efecto hasta estar `verified`, y un hostname con dominios verificados solo sirve sus propias direcciones: no expone `/s/:slug` de ningún proyecto. La unicidad de hostname y prefijo impide que dos proyectos reclamen la misma dirección. La gestión y verificación de dominios aún no existe; al implementarla se debe impedir registrar el host de la propia aplicación.

La bandeja (`/api/projects/{projectId}/messages`) es privada. Listar y abrir exigen `messages:read`; marcar como leído, archivar, restaurar y eliminar exigen `messages:manage`. Cada consulta filtra por proyecto e incluye el permiso. Un proyecto o mensaje inexistente, un mensaje de otro proyecto y la falta de permiso responden con el mismo `404`. Las mutaciones exigen `Origin` igual al de la aplicación y sus respuestas no incluyen contenido del mensaje. Las rutas `GET` no cambian datos, y ningún error registra ni devuelve el contenido de un mensaje.

## Reglas de seguridad

- No almacenar contraseñas, hashes, tokens de sesión ni códigos de recuperación en D1.
- No incluir claves privadas en el navegador ni dentro de un ZIP exportado.
- Validar los cuerpos de las peticiones en el servidor.
- Escapar textos y URLs al renderizar bloques.
- Permitir solo protocolos seguros en enlaces externos.
- Comprobar tipo y tamaño antes de guardar archivos.
- Evitar que un usuario use un projectId ajeno aunque lo modifique manualmente en la petición.
- Registrar errores sin guardar contraseñas, tokens o contenido sensible innecesario.
- Mantener dependencias actualizadas y bloquear versiones en producción.

## Pruebas de seguridad

- Registro e inicio de sesión correctos.
- Sesión ausente, inválida y expirada.
- Acceso a un proyecto de otro usuario.
- Creación idempotente de la fila D1 al registrar y reconciliación al siguiente inicio de sesión si falla el primer intento.
- Límite de tres owners activos por proyecto y protección contra quitar al último.
- Manipulación de IDs en rutas y cuerpos.
- Rechazo de assets no referenciados por la versión publicada en rutas públicas.
- Subida de archivos no permitidos.
- Enlaces con protocolos inseguros.
- Recuperación de contraseña sin revelar si un email existe.
- Bandeja: matriz de permisos por operación, aislamiento entre proyectos y `404` uniforme.
- Formulario público: origen, tamaño, honeypot, límite de envíos y `404` uniforme sin datos del proyecto.
