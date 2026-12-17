-- Missing cases: brand from the sender API (stored + echoed in the webhook,
-- never shown in the app) and delivery state of the response webhook
-- (app/lib/services/missingWebhookService.ts). Additive: old code ignores it.
ALTER TABLE missing_cases ADD COLUMN IF NOT EXISTS brand text;
--> statement-breakpoint
ALTER TABLE missing_cases ADD COLUMN IF NOT EXISTS webhook_sent_at timestamptz;
--> statement-breakpoint
ALTER TABLE missing_cases ADD COLUMN IF NOT EXISTS webhook_attempts integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE missing_cases ADD COLUMN IF NOT EXISTS webhook_claimed_at timestamptz;
--> statement-breakpoint
ALTER TABLE missing_cases ADD COLUMN IF NOT EXISTS webhook_last_error text;
--> statement-breakpoint
-- Cases already closed before the webhook existed (answered, or No Response:
-- unanswered, not paused, deadline passed) are marked as sent so the first
-- sweep doesn't flood the receiver with old cases. Still-open cases stay
-- NULL and are sent when they close. Only touches rows never marked.
UPDATE missing_cases m SET webhook_sent_at = now()
WHERE m.webhook_sent_at IS NULL AND m.webhook_attempts = 0 AND m.brand IS NULL
  AND (m.answer_status IS NOT NULL
       OR (m.paused_since IS NULL
           AND m.created_at + ((coalesce(m.window_ms, 7200000) + m.paused_ms) * interval '1 millisecond') <= now()));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS missing_cases_webhook_pending_idx ON missing_cases (id) WHERE webhook_sent_at IS NULL;
