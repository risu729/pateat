CREATE TABLE `card_form_judgements` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`judged_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `owners`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `card_form_judgements_owner_judged` ON `card_form_judgements` (`owner_id`,`judged_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_inference_log` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`role` text NOT NULL,
	`provider` text,
	`source` text DEFAULT 'service' NOT NULL,
	`model_id` text,
	`effort` text,
	`speed` text,
	`prompt_version` text,
	`origin` text NOT NULL,
	`path` text NOT NULL,
	`request` text NOT NULL,
	`result` text,
	`answer` text,
	`outcome` text NOT NULL,
	`recipe_id` text,
	`branch` text,
	`layout` text,
	`base_revision` integer,
	`revision` integer,
	`recipe_page` text,
	`signed_in` integer,
	`page_kind` text,
	`irreversible` text,
	`build` text,
	`observation_hash` text,
	`input_tokens` integer,
	`output_tokens` integer,
	`cost_micro_usd` integer NOT NULL,
	`pre_model_ms` integer,
	`token_ms` integer,
	`model_ms` integer,
	`server_ms` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `owners`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "inference_log_role_check" CHECK("__new_inference_log"."role" IN ('generate', 'judge', 'card-form'))
);
--> statement-breakpoint
INSERT INTO `__new_inference_log`("id", "owner_id", "role", "provider", "source", "model_id", "effort", "speed", "prompt_version", "origin", "path", "request", "result", "answer", "outcome", "recipe_id", "branch", "layout", "base_revision", "revision", "recipe_page", "signed_in", "page_kind", "irreversible", "build", "observation_hash", "input_tokens", "output_tokens", "cost_micro_usd", "pre_model_ms", "token_ms", "model_ms", "server_ms", "created_at") SELECT "id", "owner_id", "role", "provider", "source", "model_id", "effort", "speed", "prompt_version", "origin", "path", "request", "result", "answer", "outcome", "recipe_id", "branch", "layout", "base_revision", "revision", "recipe_page", "signed_in", "page_kind", "irreversible", "build", "observation_hash", "input_tokens", "output_tokens", "cost_micro_usd", "pre_model_ms", "token_ms", "model_ms", "server_ms", "created_at" FROM `inference_log`;--> statement-breakpoint
DROP TABLE `inference_log`;--> statement-breakpoint
ALTER TABLE `__new_inference_log` RENAME TO `inference_log`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `inference_log_owner_created` ON `inference_log` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `inference_log_owner_recipe` ON `inference_log` (`owner_id`,`recipe_id`);--> statement-breakpoint
CREATE INDEX `inference_log_created` ON `inference_log` (`created_at`);
