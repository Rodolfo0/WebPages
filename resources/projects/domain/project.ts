import { z } from 'zod';
import { isSlug, SLUG_MAX_LENGTH } from '../../../shared/slug';

const projectNameSchema = z.string().trim().min(1, 'Escribe un nombre para el proyecto.').max(
  120,
  'El nombre no puede superar 120 caracteres.',
).refine(
  (name) => !/[\u0000-\u001f\u007f-\u009f]/.test(name),
  'El nombre no puede contener caracteres de control.',
);
const projectSlugSchema = z.string().trim().max(160, 'El slug es demasiado largo.');

const createProjectSchema = z.strictObject({
  name: projectNameSchema,
  slug: projectSlugSchema.optional(),
});

const updateProjectSchema = z.strictObject({
  name: projectNameSchema.optional(),
  slug: projectSlugSchema.optional(),
  draftDocument: z.unknown().optional(),
  draftRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
});

const publishProjectSchema = z.strictObject({
  draftRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});

/**
 * Words a project cannot choose: paths of the application and likely subdomains. The list only
 * applies when choosing a slug, so extending it never makes an existing site unreachable.
 */
const RESERVED_PROJECT_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'help',
  'login',
  'mail',
  'messages',
  'projects',
  'public',
  'register',
  's',
  'settings',
  'status',
  'www',
]);

export class ProjectInputError extends Error {
  readonly code = 'project_invalid';
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ProjectInputError';
  }
}

export function slugifyProjectName(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

/**
 * Suggests a slug for a name, shortened to the maximum length. Only suggestions are shortened: a
 * slug the person wrote is rejected when it is too long instead of being silently changed.
 */
export function deriveProjectSlug(name: string) {
  return slugifyProjectName(name).slice(0, SLUG_MAX_LENGTH).replace(/-+$/, '');
}

export function isReservedProjectSlug(slug: string) {
  return RESERVED_PROJECT_SLUGS.has(slug);
}

export function reservedSlugError() {
  return new ProjectInputError('Ese slug está reservado. Elige otro.');
}

/** Normalizes a slug and checks its format, but not whether it may be chosen. */
function normalizeSlugFormat(value: string) {
  const slug = slugifyProjectName(value);
  if (!slug) {
    throw new ProjectInputError('El slug debe incluir al menos una letra o un número.');
  }
  if (!isSlug(slug)) {
    throw new ProjectInputError('El slug debe tener hasta 63 caracteres y usar minúsculas, números y guiones.');
  }
  return slug;
}

export function normalizeProjectSlug(value: string) {
  const slug = normalizeSlugFormat(value);
  if (isReservedProjectSlug(slug)) throw reservedSlugError();
  return slug;
}

export function parseCreateProjectInput(input: unknown) {
  const result = createProjectSchema.safeParse(input);
  if (!result.success) {
    throw new ProjectInputError(result.error.issues[0]?.message ?? 'Revisa los datos del proyecto.');
  }

  const name = result.data.name;
  return { name, slug: normalizeProjectSlug(result.data.slug ?? deriveProjectSlug(name)) };
}

export function parseUpdateProjectInput(input: unknown) {
  const result = updateProjectSchema.safeParse(input);
  if (!result.success) {
    throw new ProjectInputError(result.error.issues[0]?.message ?? 'Revisa los datos del proyecto.');
  }

  const name = result.data.name;
  // Reserved words are checked by `updateProject`: a project may keep the one it already has.
  const slug = result.data.slug === undefined ? undefined : normalizeSlugFormat(result.data.slug);
  const { draftDocument, draftRevision } = result.data;

  if (!name && !slug && draftDocument === undefined) {
    throw new ProjectInputError('No se proporcionaron cambios para guardar.');
  }
  if ((draftDocument === undefined) !== (draftRevision === undefined)) {
    throw new ProjectInputError('Envía el borrador junto con la revisión sobre la que se editó.');
  }

  return { name, slug, draftDocument, draftRevision };
}

export function parsePublishProjectInput(input: unknown) {
  const result = publishProjectSchema.safeParse(input);
  if (!result.success) {
    throw new ProjectInputError(result.error.issues[0]?.message ?? 'Envía la revisión del borrador que quieres publicar.');
  }
  return result.data;
}

