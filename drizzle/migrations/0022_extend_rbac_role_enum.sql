-- Stage 2 (1/3): Extend public.app_role enum with specialized operational roles.
-- PostgreSQL forbids adding enum values and referencing them in the same transaction.

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'event_manager';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'finance_admin';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'content_manager';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'team_manager';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'support_admin';
