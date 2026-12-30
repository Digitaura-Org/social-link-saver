-- Background title/description lookup for bulk-imported links.
ALTER TABLE `links` ADD COLUMN `metadata_status` VARCHAR(16) NULL,
    ADD COLUMN `metadata_attempts` INTEGER NOT NULL DEFAULT 0;

CREATE INDEX `links_metadata_status_platform_idx` ON `links`(`metadata_status`, `platform`);
