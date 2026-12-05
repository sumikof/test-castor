-- void:allow-destructive
-- Only an index is dropped (replaced by a wider one on the same columns plus origin); no data is lost.
DROP INDEX `ix_sync_project_committed`;--> statement-breakpoint
CREATE INDEX `ix_sync_project_origin_committed` ON `sync_sessions` (`project_id`,`status`,`origin`,`committed_at`);
