-- Phase 1: Extend public.app_role enum cleanly in its own standalone migration.
-- PostgreSQL cannot add new enum values and reference them inside the same transaction.

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'super_admin';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'finance';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'viewer';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'coordinator';
