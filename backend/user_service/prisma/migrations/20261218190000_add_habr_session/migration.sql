-- Сессия браузера Habr Карьера (account.habr.com). Хранится отдельно от hh_session.
ALTER TABLE "user"."application_settings"
  ADD COLUMN "habr_session" text;