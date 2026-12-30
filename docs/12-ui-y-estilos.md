# UI y estilos

Esta es la convención de estilos para el dashboard, el editor y los bloques del sitio. El dashboard y el editor la aplican en el área privada.

## Base visual de la aplicación

- Usa un fondo neutro claro, superficies blancas, texto de alto contraste y azul petróleo (`--accent`, `#0b4a5e`) como acento principal. Reserva los colores de estado para guardado, publicación, advertencias y errores.
- Los colores de cartulina (`--folder-tangerine`, `--folder-lime`, `--folder-lilac` y `--folder-aqua`) pertenecen a las carpetas de la portada, a las páginas de confirmación por correo y a la marca. No los uses para estados ni como relleno decorativo en el panel o el editor.
- Archivo es la única familia de la interfaz y se carga en `app/layout.tsx` con su eje de ancho. Los titulares de la portada y del acceso usan `font-stretch` entre 112 % y 120 %; el resto de la interfaz, el ancho normal.
- Define los tokens globales en `app/globals.css` y el tema Mantine privado en `resources/projects/ui/app-provider.tsx`; el tono 7 de `petroleo` en Mantine debe coincidir con `--accent`. La pantalla de autenticación puede consumir los tokens globales sin montar el proveedor privado.
- Mantén una escala consistente de separación basada en 8, 12, 16, 24 y 32 px. El padding exterior debe reducirse en móvil y crecer gradualmente en pantallas amplias.
- Usa radios moderados: aproximadamente 8–12 px para controles y 12–16 px para cards y paneles. Evita bordes anidados y sombras fuertes cuando un separador suave sea suficiente.
- Las páginas privadas deben adaptarse al viewport. En pantallas pequeñas, prioriza el contenido principal y apila los paneles secundarios; no fuerces columnas estrechas ni controles compactos.
- En el editor de escritorio, usa el espacio restante debajo del encabezado para el canvas y los paneles laterales, con desplazamiento independiente para cada panel. En móvil, deja que la página recupere el desplazamiento vertical normal.
- La autenticación comparte colores, radios y tipografía con la aplicación, pero mantiene sus componentes propios para no montar Mantine fuera del layout privado.

## Aplicación: Mantine para controles, Tailwind para layout

- Usa Mantine para los controles y patrones interactivos: botones, campos, selectores, tabs, menús, diálogos, notificaciones y estados de formulario. Los componentes propios del producto deben componer estos controles, no recrear su apariencia con HTML y clases utilitarias.
- Configura tema, colores, radios y variantes de Mantine una sola vez en el proveedor de la superficie privada que contiene dashboard y editor. Mantén una convención semántica para las acciones: acción principal con `variant="filled"`, acción secundaria con `variant="default"` y acción destructiva con `color="red"`.
- Usa Tailwind para la estructura de página y el layout alrededor de los controles: grid, flex, anchos, separación, alineación, overflow y cambios responsive.
- Prefiere Tailwind para layouts sencillos. Usa CSS Modules junto al recurso para composiciones complejas con paneles, canvas o estados visuales propios de una pantalla; no conviertas esa hoja en una colección de estilos globales.
- No uses Tailwind para volver a definir el aspecto o los estados de un control Mantine. Evita aplicar sobre esos controles clases de color, fondo, borde, radio, sombra, padding, foco o estado disabled. La tipografía de la interfaz usa los componentes de texto de Mantine; Tailwind puede posicionarlos y dimensionar su contenedor.
- Coloca cada componente junto al recurso que lo posee, normalmente en `resources/<recurso>/ui/`. Crea componentes en `shared/` solo cuando exista reutilización real entre recursos; la convención visual compartida viene del tema Mantine, no de imports entre recursos.

La navegación entre paneles privados vive en `shared/ui/panel-shell.tsx`; las pantallas de cada panel no la repiten. En móvil (hasta 52rem) sigue siendo lateral: se colapsa a una franja de iconos y se expande sobre el contenido, que queda inerte hasta que se cierra. Los enlaces conservan su nombre accesible cuando solo se ve el icono.

El proveedor de Mantine pertenece al layout privado de `/app` en `app/app/layout.tsx`, no al layout raíz que también pueda alojar rutas públicas. Así el shell y el tema del dashboard/editor no se convierten en dependencias del sitio publicado.

## Bloques: estilos propiedad del renderizador

- El componente de un bloque y sus estilos son una unidad. Usa clases con alcance al bloque mediante CSS Modules o una hoja de estilos propia del renderizador; no dependas de selectores globales del dashboard.
- Los bloques reciben contenido y tokens del tema desde `SiteDocument`. Su apariencia no depende del tema de Mantine, de componentes Mantine ni de clases del shell privado.
- El canvas del editor reutiliza el mismo componente React del bloque que usa el renderizador público. El editor aporta controles de selección fuera del contenido del bloque; no modifica ni reemplaza su skin.
- Cada sección es un contenedor (`container-type: inline-size`). Los bloques usan `@container` y unidades `cqi`, no media queries ni `vw`, para que la vista móvil del editor coincida con un teléfono.
- Si un bloque usa utilidades Tailwind, el paquete de estilos del renderizador público debe incluir el CSS generado para esas utilidades. No basta con que Tailwind esté cargado por el dashboard. La futura exportación Astro debe incluir los estilos equivalentes de los bloques que exporta.
- Mantén los estilos de aplicación y los estilos públicos en entradas separadas. Cada renderizador importa los estilos que necesita; ningún bloque importa CSS del dashboard para completar su presentación.

## Patrón para una pantalla funcional

```tsx
<MantineProvider theme={appTheme}>
  <main className="mx-auto grid w-full max-w-6xl gap-6 px-6 py-8 lg:grid-cols-[16rem_minmax(0,1fr)]">
    <ProjectActions>
      <Button variant="filled">Crear proyecto</Button>
    </ProjectActions>
  </main>
</MantineProvider>
```

El ejemplo usa Tailwind para el layout, Mantine para la acción y un componente propio para el concepto de producto. `appTheme` se define una sola vez y se comparte entre las pantallas privadas; los bloques públicos no lo consumen.
