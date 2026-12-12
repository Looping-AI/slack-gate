-- Add `agents.context_scope`: how far this agent's A2A `contextId` reaches, one
-- of `agent`, `channel` or `thread` (`CONTEXT_SCOPES` in `src/db/schema.ts`).
--
-- Required with no default, so existing rows are backfilled in the rebuild below
-- rather than defaulted, for the reason 0021 gives for `task_deadline_seconds`.
-- The `'channel'` in the INSERT below is the ONE place the value appears in SQL:
-- `DEFAULT_CONTEXT_SCOPE` in `src/config.ts` is the only default, and
-- `registerAgent` passes it on every insert. `channel` is also what the built-in
-- `admin` and `onboarding` rows get here, and keep, since the admin tools cannot
-- modify them.
--
-- A rebuild, not `ALTER TABLE ... ADD COLUMN`: SQLite cannot add a NOT NULL
-- column without a DEFAULT, and that is all drizzle-kit emitted for it. `agents`
-- is the FK parent of `agent_channels`, `agent_tasks` and `hitl_forms`, so they
-- move out of the way first, for the reason 0021's header gives. None of them
-- changes, so each is emptied and refilled rather than recreated.
--
-- The Worker this deploys over never reads the column, and its only insert into
-- `agents` is an admin registering an agent, which fails the NOT NULL until the
-- new Worker is live. The whole file is one transaction, so a failure anywhere
-- rolls back to the state 0026 left.
CREATE TABLE `__bkp_agent_channels` AS SELECT * FROM `agent_channels`;--> statement-breakpoint
CREATE TABLE `__bkp_agent_tasks` AS SELECT * FROM `agent_tasks`;--> statement-breakpoint
CREATE TABLE `__bkp_hitl_forms` AS SELECT * FROM `hitl_forms`;--> statement-breakpoint
DELETE FROM `agent_channels`;--> statement-breakpoint
DELETE FROM `agent_tasks`;--> statement-breakpoint
DELETE FROM `hitl_forms`;--> statement-breakpoint

-- Both CHECKs name their column unqualified, as 0011, 0019, 0021 and 0025 wrote
-- them.
CREATE TABLE `__new_agents` (
	`name` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`display_name` text,
	`icon_url` text,
	`a2a_endpoint` text NOT NULL,
	`tenant_id` text NOT NULL,
	`card_signing_jku` text,
	`card_signing_kid` text,
	`enabled` integer DEFAULT true NOT NULL,
	`notify_on` text NOT NULL,
	`task_deadline_seconds` integer NOT NULL,
	`context_scope` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "agents_name_lowercase" CHECK("name" = lower("name")),
	CONSTRAINT "agents_tenant_id_nonempty" CHECK("tenant_id" <> '')
);
--> statement-breakpoint
INSERT INTO `__new_agents`("name", "kind", "display_name", "icon_url", "a2a_endpoint", "tenant_id", "card_signing_jku", "card_signing_kid", "enabled", "notify_on", "task_deadline_seconds", "context_scope", "created_at", "updated_at") SELECT "name", "kind", "display_name", "icon_url", "a2a_endpoint", "tenant_id", "card_signing_jku", "card_signing_kid", "enabled", "notify_on", "task_deadline_seconds", 'channel', "created_at", "updated_at" FROM `agents`;--> statement-breakpoint
DROP TABLE `agents`;--> statement-breakpoint
ALTER TABLE `__new_agents` RENAME TO `agents`;--> statement-breakpoint

-- Restore the children. Every agent name survived the rebuild unchanged, so
-- each row finds the parent it had before.
INSERT INTO `agent_channels` SELECT * FROM `__bkp_agent_channels`;--> statement-breakpoint
INSERT INTO `agent_tasks` SELECT * FROM `__bkp_agent_tasks`;--> statement-breakpoint
INSERT INTO `hitl_forms` SELECT * FROM `__bkp_hitl_forms`;--> statement-breakpoint
DROP TABLE `__bkp_agent_channels`;--> statement-breakpoint
DROP TABLE `__bkp_agent_tasks`;--> statement-breakpoint
DROP TABLE `__bkp_hitl_forms`;
