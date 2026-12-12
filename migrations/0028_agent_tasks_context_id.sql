-- Add `agent_tasks.context_id`: the A2A `contextId` a task was started with,
-- which every later message onto the task carries again.
--
-- Required with no default, so existing rows are backfilled in the rebuild below
-- rather than defaulted, for the reason 0023 gives for `started_by`.
--
-- The backfill is not a stand-in. It is what the gate sent each of these tasks,
-- rebuilt with the formula that built it: the caller's instance key, the
-- channel, and the thread key, which is the thread a reply was in or, for a
-- top-level message, the message's own `ts`. It has to match exactly, because an
-- agent refuses a message onto a task whose `contextId` is not the task's, and
-- these rows include tasks still open when this deploys. The instance key is
-- `buildAgentInstanceKey` for a remote agent (`remote:<name>`), and the
-- built-ins' own for the two built-ins (`src/agents/identity.ts`): `admin`, and
-- `onboarding:<DM channel>`.
--
-- The gate encoded each part with `encodeURIComponent`, which SQL does not have.
-- It changes nothing here but the `:` in a key, written `%3A` below: agent names
-- are `[a-z0-9_-]` (the admin tools refuse anything else), channel ids are
-- uppercase letters and digits, and a Slack `ts` is digits and a dot.
-- `test/db/migrations/0028-agent-tasks-context-id.spec.ts` pins the result for
-- each kind of row against the literal string the gate sent.
--
-- The join is a LEFT JOIN so that a task with no agent row is not dropped
-- silently: its key comes out NULL and the insert fails the NOT NULL. The FK
-- makes such a row impossible, so that is a check, not a case.
--
-- A rebuild, not `ALTER TABLE ... ADD COLUMN`, as in 0023, and a straight one:
-- no table holds a foreign key to `agent_tasks`. The Worker this deploys over
-- records every task with a column list that omits `context_id`, which fails
-- the NOT NULL until the new Worker is live, as 0023's did. The whole file is
-- one transaction, so a failure anywhere rolls back to the state 0027 left.
CREATE TABLE `__new_agent_tasks` (
	`token` text PRIMARY KEY NOT NULL,
	`task_id` text,
	`agent_name` text NOT NULL,
	`channel_id` text NOT NULL,
	`message_ts` text NOT NULL,
	`reply_thread_ts` text,
	`event_id` text NOT NULL,
	`started_by` text NOT NULL,
	`context_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`cancel_requested` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`received_message_ids` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`agent_name`) REFERENCES `agents`(`name`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_agent_tasks`("token", "task_id", "agent_name", "channel_id", "message_ts", "reply_thread_ts", "event_id", "started_by", "context_id", "status", "cancel_requested", "last_error", "received_message_ids", "created_at", "completed_at")
SELECT
	t."token", t."task_id", t."agent_name", t."channel_id", t."message_ts", t."reply_thread_ts", t."event_id", t."started_by",
	'agent=' || CASE
		WHEN a."kind" = 'local' AND a."tenant_id" = 'admin' THEN 'admin'
		WHEN a."kind" = 'local' AND a."tenant_id" = 'onboarding' THEN 'onboarding%3A' || t."channel_id"
		ELSE a."kind" || '%3A' || a."name"
	END || '&channel=' || t."channel_id" || '&thread=' || COALESCE(t."reply_thread_ts", t."message_ts"),
	t."status", t."cancel_requested", t."last_error", t."received_message_ids", t."created_at", t."completed_at"
FROM `agent_tasks` t
LEFT JOIN `agents` a ON a."name" = t."agent_name";--> statement-breakpoint
DROP TABLE `agent_tasks`;--> statement-breakpoint
ALTER TABLE `__new_agent_tasks` RENAME TO `agent_tasks`;--> statement-breakpoint
CREATE INDEX `idx_agent_tasks_created_at` ON `agent_tasks` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_agent_tasks_channel_message_ts` ON `agent_tasks` (`channel_id`,`message_ts`);--> statement-breakpoint
CREATE INDEX `idx_agent_tasks_event_id` ON `agent_tasks` (`event_id`);
