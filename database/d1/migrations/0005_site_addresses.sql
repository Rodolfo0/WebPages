CREATE TABLE `site_addresses` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`hostname` text,
	`path_prefix` text NOT NULL,
	`verification_status` text DEFAULT 'pending' NOT NULL,
	`is_primary` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "site_addresses_kind_valid" CHECK("site_addresses"."kind" in ('managed_path', 'custom_domain')),
	CONSTRAINT "site_addresses_verification_status_valid" CHECK("site_addresses"."verification_status" in ('pending', 'verified', 'failed')),
	CONSTRAINT "site_addresses_is_primary_valid" CHECK("site_addresses"."is_primary" in (0, 1)),
	CONSTRAINT "site_addresses_shape_valid" CHECK((
      "site_addresses"."kind" = 'managed_path'
        AND "site_addresses"."hostname" IS NULL
        AND "site_addresses"."path_prefix" LIKE '/s/_%'
        AND substr("site_addresses"."path_prefix", 4) NOT LIKE '%/%'
        AND "site_addresses"."verification_status" = 'verified'
    ) OR (
      "site_addresses"."kind" = 'custom_domain'
        AND "site_addresses"."hostname" IS NOT NULL
        AND length("site_addresses"."hostname") BETWEEN 1 AND 253
        AND "site_addresses"."hostname" NOT GLOB '*[^a-z0-9.-]*'
        AND "site_addresses"."hostname" LIKE '%_.__%'
        AND "site_addresses"."hostname" NOT LIKE '.%'
        AND "site_addresses"."hostname" NOT LIKE '%.'
        AND "site_addresses"."hostname" NOT LIKE '%..%'
        AND (
          "site_addresses"."path_prefix" = '/'
          OR (
            substr("site_addresses"."path_prefix", 1, 1) = '/'
            AND "site_addresses"."path_prefix" NOT LIKE '%/'
            AND "site_addresses"."path_prefix" NOT LIKE '%//%'
            AND "site_addresses"."path_prefix" NOT GLOB '*[^a-z0-9/-]*'
          )
        )
    ))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_addresses_hostname_path_uidx` ON `site_addresses` (`hostname`,`path_prefix`);--> statement-breakpoint
CREATE UNIQUE INDEX `site_addresses_managed_path_uidx` ON `site_addresses` (`path_prefix`) WHERE "site_addresses"."hostname" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `site_addresses_one_managed_uidx` ON `site_addresses` (`project_id`) WHERE "site_addresses"."kind" = 'managed_path';--> statement-breakpoint
CREATE UNIQUE INDEX `site_addresses_one_primary_uidx` ON `site_addresses` (`project_id`) WHERE "site_addresses"."is_primary" = 1;--> statement-breakpoint
CREATE INDEX `site_addresses_project_idx` ON `site_addresses` (`project_id`);--> statement-breakpoint
-- Every existing project gets its managed address, /s/<slug>. Ids are random UUIDs v4 built in SQL,
-- the same format `crypto.randomUUID()` gives the rows the application creates.
INSERT INTO `site_addresses` (`id`, `project_id`, `kind`, `hostname`, `path_prefix`, `verification_status`, `is_primary`, `created_at`, `updated_at`)
SELECT
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-'
		|| substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
	`id`, 'managed_path', NULL, '/s/' || `slug`, 'verified', 1, `created_at`, `updated_at`
FROM `projects`;--> statement-breakpoint
-- `projects.slug` stays the source of the managed address. These triggers keep its row in step, so
-- the application never writes it and a Worker that predates this table cannot leave it behind.
CREATE TRIGGER `projects_managed_address_insert`
AFTER INSERT ON `projects`
BEGIN
	INSERT INTO `site_addresses` (`id`, `project_id`, `kind`, `hostname`, `path_prefix`, `verification_status`, `is_primary`)
	VALUES (
		lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-'
			|| substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
		NEW.`id`, 'managed_path', NULL, '/s/' || NEW.`slug`, 'verified', 1
	);
END;--> statement-breakpoint
CREATE TRIGGER `projects_managed_address_slug_update`
AFTER UPDATE OF `slug` ON `projects`
WHEN NEW.`slug` <> OLD.`slug`
BEGIN
	UPDATE `site_addresses`
	SET `path_prefix` = '/s/' || NEW.`slug`, `updated_at` = (unixepoch() * 1000)
	WHERE `project_id` = NEW.`id` AND `kind` = 'managed_path';
END;--> statement-breakpoint
-- The managed row belongs to the project for its whole life: it can only leave with the project.
CREATE TRIGGER `site_addresses_managed_delete`
BEFORE DELETE ON `site_addresses`
WHEN OLD.`kind` = 'managed_path'
	AND EXISTS (SELECT 1 FROM `projects` WHERE `id` = OLD.`project_id`)
BEGIN
	SELECT RAISE(ABORT, 'managed site address follows its project');
END;--> statement-breakpoint
CREATE TRIGGER `site_addresses_managed_update`
BEFORE UPDATE OF `project_id`, `kind`, `hostname`, `path_prefix` ON `site_addresses`
WHEN (OLD.`kind` = 'managed_path' OR NEW.`kind` = 'managed_path')
	AND (
		NEW.`project_id` <> OLD.`project_id`
		OR NEW.`kind` <> OLD.`kind`
		OR NEW.`path_prefix` <> '/s/' || (SELECT `slug` FROM `projects` WHERE `id` = NEW.`project_id`)
	)
BEGIN
	SELECT RAISE(ABORT, 'managed site address follows its project');
END;
