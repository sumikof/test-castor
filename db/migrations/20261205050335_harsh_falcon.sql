DROP INDEX `ix_sync_project_committed`;--> statement-breakpoint
CREATE INDEX `ix_sync_project_origin_committed` ON `sync_sessions` (`project_id`,`status`,`origin`,`committed_at`);