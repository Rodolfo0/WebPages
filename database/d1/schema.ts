import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const PROJECT_STATUSES = ['draft', 'published', 'archived'] as const;
export const FORM_SUBMISSION_STATUSES = ['unread', 'read', 'archived'] as const;
export const PROJECT_ROLE_KINDS = ['system_owner', 'custom'] as const;
export const PROJECT_MEMBER_STATUSES = ['active', 'inactive'] as const;
export const SITE_ADDRESS_KINDS = ['managed_path', 'custom_domain'] as const;
export const SITE_ADDRESS_VERIFICATION_STATUSES = ['pending', 'verified', 'failed'] as const;

export const PROJECT_PERMISSION_DEFINITIONS = [
  { code: 'project:read', description: 'Consultar el proyecto', memberGrantable: true },
  { code: 'project:update', description: 'Modificar la configuración del proyecto', memberGrantable: true },
  { code: 'project:delete', description: 'Eliminar el proyecto', memberGrantable: false },
  { code: 'sharing:manage', description: 'Administrar el acceso compartido', memberGrantable: false },
  { code: 'owners:manage', description: 'Agregar o quitar owners', memberGrantable: false },
  { code: 'assets:read', description: 'Consultar assets privados', memberGrantable: true },
  { code: 'assets:manage', description: 'Subir o eliminar assets', memberGrantable: true },
  { code: 'messages:read', description: 'Consultar mensajes', memberGrantable: true },
  { code: 'messages:manage', description: 'Organizar o eliminar mensajes', memberGrantable: true },
  { code: 'publication:publish', description: 'Publicar una versión', memberGrantable: true },
  { code: 'export:create', description: 'Generar o descargar una exportación', memberGrantable: true },
] as const;

export type ProjectPermissionCode = typeof PROJECT_PERMISSION_DEFINITIONS[number]['code'];

const idColumn = (name: string) =>
  text(name)
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

const createdAtColumn = (name = 'created_at') =>
  integer(name, { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

export const users = sqliteTable(
  'users',
  {
    id: idColumn('id'),
    authSubject: text('auth_subject').notNull(),
    email: text('email').notNull(),
    createdAt: createdAtColumn(),
    updatedAt: createdAtColumn('updated_at'),
  },
  (table) => [
    uniqueIndex('users_auth_subject_uidx').on(table.authSubject),
    index('users_email_idx').on(table.email),
  ],
);

export const projects = sqliteTable(
  'projects',
  {
    id: idColumn('id'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    status: text('status', { enum: PROJECT_STATUSES }).notNull().default('draft'),
    draftDocumentJson: text('draft_document_json').notNull(),
    draftRevision: integer('draft_revision').notNull().default(0),
    publishedVersionId: text('published_version_id'),
    createdAt: createdAtColumn(),
    updatedAt: createdAtColumn('updated_at'),
  },
  (table) => [
    check('projects_name_nonempty', sql`length(trim(${table.name})) > 0`),
    check('projects_slug_nonempty', sql`length(trim(${table.slug})) > 0`),
    check(
      'projects_status_valid',
      sql`${table.status} in ('draft', 'published', 'archived')`,
    ),
    check('projects_draft_document_json_valid', sql`json_valid(${table.draftDocumentJson})`),
    index('projects_created_by_idx').on(table.createdBy),
    uniqueIndex('projects_slug_uidx').on(table.slug),
    index('projects_status_created_at_idx').on(table.status, table.createdAt),
    index('projects_created_at_idx').on(table.createdAt),
  ],
);

export const projectPermissions = sqliteTable(
  'project_permissions',
  {
    code: text('code').primaryKey(),
    description: text('description').notNull(),
    memberGrantable: integer('member_grantable', { mode: 'boolean' }).notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    check(
      'project_permissions_member_grantable_valid',
      sql`${table.memberGrantable} in (0, 1)`,
    ),
  ],
);

export const projectRoles = sqliteTable(
  'project_roles',
  {
    id: idColumn('id'),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: PROJECT_ROLE_KINDS }).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: createdAtColumn('updated_at'),
  },
  (table) => [
    check('project_roles_name_nonempty', sql`length(trim(${table.name})) > 0`),
    check('project_roles_kind_valid', sql`${table.kind} in ('system_owner', 'custom')`),
    uniqueIndex('project_roles_project_id_id_uidx').on(table.projectId, table.id),
    uniqueIndex('project_roles_project_name_uidx').on(table.projectId, table.name),
    uniqueIndex('project_roles_one_system_owner_uidx')
      .on(table.projectId)
      .where(sql`${table.kind} = 'system_owner'`),
    index('project_roles_project_created_at_idx').on(table.projectId, table.createdAt),
  ],
);

export const projectRolePermissions = sqliteTable(
  'project_role_permissions',
  {
    projectId: text('project_id').notNull(),
    roleId: text('role_id').notNull(),
    permissionCode: text('permission_code').notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    primaryKey({
      name: 'project_role_permissions_pk',
      columns: [table.projectId, table.roleId, table.permissionCode],
    }),
    foreignKey({
      name: 'project_role_permissions_project_role_fk',
      columns: [table.projectId, table.roleId],
      foreignColumns: [projectRoles.projectId, projectRoles.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'project_role_permissions_permission_fk',
      columns: [table.permissionCode],
      foreignColumns: [projectPermissions.code],
    }).onDelete('restrict'),
    index('project_role_permissions_role_idx').on(table.projectId, table.roleId),
  ],
);

export const projectMembers = sqliteTable(
  'project_members',
  {
    projectId: text('project_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    roleId: text('role_id').notNull(),
    status: text('status', { enum: PROJECT_MEMBER_STATUSES }).notNull().default('active'),
    createdAt: createdAtColumn(),
    updatedAt: createdAtColumn('updated_at'),
  },
  (table) => [
    primaryKey({
      name: 'project_members_pk',
      columns: [table.projectId, table.userId],
    }),
    check('project_members_status_valid', sql`${table.status} in ('active', 'inactive')`),
    foreignKey({
      name: 'project_members_project_fk',
      columns: [table.projectId],
      foreignColumns: [projects.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'project_members_project_role_fk',
      columns: [table.projectId, table.roleId],
      foreignColumns: [projectRoles.projectId, projectRoles.id],
    }).onDelete('no action'),
    index('project_members_user_status_project_idx').on(table.userId, table.status, table.projectId),
    index('project_members_project_status_role_idx').on(table.projectId, table.status, table.roleId),
  ],
);

export const siteVersions = sqliteTable(
  'site_versions',
  {
    id: idColumn('id'),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    documentJson: text('document_json').notNull(),
    referencedAssetIdsJson: text('referenced_asset_ids_json').notNull().default('[]'),
    documentVersion: integer('document_version').notNull(),
    createdAt: createdAtColumn(),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    check('site_versions_document_json_valid', sql`json_valid(${table.documentJson})`),
    check(
      'site_versions_referenced_asset_ids_json_array',
      sql`json_valid(${table.referencedAssetIdsJson}) and json_type(${table.referencedAssetIdsJson}) = 'array'`,
    ),
    check('site_versions_document_version_positive', sql`${table.documentVersion} > 0`),
    index('site_versions_project_created_at_idx').on(table.projectId, table.createdAt),
  ],
);

/**
 * Where a project's published site is served: a hostname and a path prefix.
 *
 * `managed_path` is the address the platform gives every project, `/s/<slug>` on the host of the
 * application; its `hostname` is null. One row per project is kept equal to `projects.slug` by
 * triggers in the migration, so neither the application nor an older Worker has to write it.
 * `custom_domain` rows name a hostname and a prefix (`/` for the whole host); they only take part in
 * resolution once `verification_status` is `verified`. The pair (hostname, path_prefix) is unique,
 * which keeps two projects from claiming the same address.
 */
export const siteAddresses = sqliteTable(
  'site_addresses',
  {
    id: idColumn('id'),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: SITE_ADDRESS_KINDS }).notNull(),
    hostname: text('hostname'),
    pathPrefix: text('path_prefix').notNull(),
    verificationStatus: text('verification_status', { enum: SITE_ADDRESS_VERIFICATION_STATUSES })
      .notNull()
      .default('pending'),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: createdAtColumn('updated_at'),
  },
  (table) => [
    check('site_addresses_kind_valid', sql`${table.kind} in ('managed_path', 'custom_domain')`),
    check(
      'site_addresses_verification_status_valid',
      sql`${table.verificationStatus} in ('pending', 'verified', 'failed')`,
    ),
    check('site_addresses_is_primary_valid', sql`${table.isPrimary} in (0, 1)`),
    // Managed rows mirror `projects.slug`, whose format the application enforces: this only pins
    // their shape. Custom rows are written by the application and must already be normalized.
    check('site_addresses_shape_valid', sql`(
      ${table.kind} = 'managed_path'
        AND ${table.hostname} IS NULL
        AND ${table.pathPrefix} LIKE '/s/_%'
        AND substr(${table.pathPrefix}, 4) NOT LIKE '%/%'
        AND ${table.verificationStatus} = 'verified'
    ) OR (
      ${table.kind} = 'custom_domain'
        AND ${table.hostname} IS NOT NULL
        AND length(${table.hostname}) BETWEEN 1 AND 253
        AND ${table.hostname} NOT GLOB '*[^a-z0-9.-]*'
        AND ${table.hostname} LIKE '%_.__%'
        AND ${table.hostname} NOT LIKE '.%'
        AND ${table.hostname} NOT LIKE '%.'
        AND ${table.hostname} NOT LIKE '%..%'
        AND (
          ${table.pathPrefix} = '/'
          OR (
            substr(${table.pathPrefix}, 1, 1) = '/'
            AND ${table.pathPrefix} NOT LIKE '%/'
            AND ${table.pathPrefix} NOT LIKE '%//%'
            AND ${table.pathPrefix} NOT GLOB '*[^a-z0-9/-]*'
          )
        )
    )`),
    uniqueIndex('site_addresses_hostname_path_uidx').on(table.hostname, table.pathPrefix),
    // SQLite treats nulls as distinct in unique indexes, so managed paths need their own.
    uniqueIndex('site_addresses_managed_path_uidx')
      .on(table.pathPrefix)
      .where(sql`${table.hostname} IS NULL`),
    uniqueIndex('site_addresses_one_managed_uidx')
      .on(table.projectId)
      .where(sql`${table.kind} = 'managed_path'`),
    uniqueIndex('site_addresses_one_primary_uidx')
      .on(table.projectId)
      .where(sql`${table.isPrimary} = 1`),
    index('site_addresses_project_idx').on(table.projectId),
  ],
);

export const assets = sqliteTable(
  'assets',
  {
    id: idColumn('id'),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    uploadedByUserId: text('uploaded_by_user_id')
      .references(() => users.id, { onDelete: 'restrict' }),
    r2Key: text('r2_key').notNull(),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    altText: text('alt_text'),
    createdAt: createdAtColumn(),
  },
  (table) => [
    check('assets_byte_size_positive', sql`${table.byteSize} > 0`),
    uniqueIndex('assets_r2_key_uidx').on(table.r2Key),
    index('assets_project_created_at_idx').on(table.projectId, table.createdAt),
    index('assets_uploaded_by_user_id_idx').on(table.uploadedByUserId),
  ],
);

/**
 * Messages sent through the public forms of a published site.
 *
 * The submitted values live in `payload_json`, a JSON object whose shape is defined in code by the
 * pair (`form_type`, `payload_version`), so new form types need no schema change. `form_id` is the id
 * of the block that rendered the form and `site_version_id` the published snapshot it belonged to;
 * together they identify which form, with which labels, produced the message. The snapshot reference
 * becomes null if that version is ever deleted, so pruning versions never deletes messages.
 */
export const formSubmissions = sqliteTable(
  'form_submissions',
  {
    id: idColumn('id'),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    siteVersionId: text('site_version_id')
      .references(() => siteVersions.id, { onDelete: 'set null' }),
    formId: text('form_id').notNull(),
    formType: text('form_type').notNull(),
    payloadVersion: integer('payload_version').notNull(),
    payloadJson: text('payload_json').notNull(),
    status: text('status', { enum: FORM_SUBMISSION_STATUSES }).notNull().default('unread'),
    createdAt: createdAtColumn(),
  },
  (table) => [
    check('form_submissions_form_id_nonempty', sql`length(trim(${table.formId})) > 0`),
    check('form_submissions_form_type_nonempty', sql`length(trim(${table.formType})) > 0`),
    check('form_submissions_payload_version_positive', sql`${table.payloadVersion} > 0`),
    check(
      'form_submissions_payload_json_object',
      sql`json_valid(${table.payloadJson}) and json_type(${table.payloadJson}) = 'object'`,
    ),
    check(
      'form_submissions_status_valid',
      sql`${table.status} in ('unread', 'read', 'archived')`,
    ),
    index('form_submissions_project_status_created_at_idx').on(
      table.projectId,
      table.status,
      table.createdAt,
    ),
    index('form_submissions_site_version_id_idx').on(table.siteVersionId),
  ],
);

/**
 * Fixed-window counters for the public contact form.
 *
 * `bucket_key` is either `project` or `ip:<HMAC-SHA256 hex>`; the raw address is never stored. Each
 * submission increments one row per window in the same D1 batch that inserts the message, so
 * concurrent requests cannot exceed a limit. Rows older than every window are deleted on write.
 */
export const formSubmissionRateLimits = sqliteTable(
  'form_submission_rate_limits',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    bucketKey: text('bucket_key').notNull(),
    windowMs: integer('window_ms').notNull(),
    windowStart: integer('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: 'form_submission_rate_limits_pk',
      columns: [table.projectId, table.bucketKey, table.windowMs, table.windowStart],
    }),
    check('form_submission_rate_limits_window_positive', sql`${table.windowMs} > 0`),
    check('form_submission_rate_limits_count_nonnegative', sql`${table.count} >= 0`),
    index('form_submission_rate_limits_window_start_idx').on(table.windowStart),
  ],
);
