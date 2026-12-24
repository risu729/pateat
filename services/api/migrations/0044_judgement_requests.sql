CREATE TABLE `judgement_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`recipe_id` text NOT NULL,
	`judged_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `owners`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `judgement_requests_owner_recipe` ON `judgement_requests` (`owner_id`,`recipe_id`,`judged_at`);--> statement-breakpoint
DROP INDEX `page_judgements_day`;
