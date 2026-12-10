ALTER TABLE "user"."application_settings"
ADD COLUMN "telegram_disabled_events" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
