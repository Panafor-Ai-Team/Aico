import { useProjectsEnabled } from '@/features/Projects/useProjectsEnabled';
import { useLoadedProjectList, useProjectStore } from '@/store/project';

/**
 * The project list a task surface maps ids through. Callers share one cached
 * request; `projects` stays `undefined` until it first loads.
 */
export const useTaskProjectList = () => {
  const enabled = useProjectsEnabled();
  const { error, revalidate } = useProjectStore((s) => s.useFetchProjectList)(enabled);
  const projects = useLoadedProjectList();

  return { enabled, error, projects, retry: revalidate };
};
