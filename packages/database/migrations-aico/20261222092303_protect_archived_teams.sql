-- Legacy deleteTeam removes the team's rules first. Raise inside the same
-- transaction so both deletes roll back, including during a mixed-version deploy.
CREATE OR REPLACE FUNCTION public.aico_protect_archived_team()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
SET row_security = off
AS $$
BEGIN
  -- A parent DELETE has already removed the organization when its FK cascades.
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.org_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23503', MESSAGE = 'ARCHIVED_TEAM_PROTECTED';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER aico_protect_archived_team
BEFORE DELETE ON public.organization_teams
FOR EACH ROW WHEN (OLD.archived_at IS NOT NULL)
EXECUTE FUNCTION public.aico_protect_archived_team();
