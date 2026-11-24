import { normalizePathForScope, resolvePathWithScope } from '@lobechat/tool-runtime';
import { type DynamicInterventionResolver } from '@lobechat/types';

const SAFE_PATH_PREFIXES = ['/tmp', '/var/tmp'] as const;

interface SafePathAuditParams {
  paths: string[];
  resolveAgainstScope: string;
}

interface PathScopeAuditOptions {
  areAllPathsSafe?: (params: SafePathAuditParams) => boolean | Promise<boolean>;
  areWorkspacePathsSafe?: (
    params: SafePathAuditParams & { workingDirectory: string },
  ) => Promise<boolean>;
}

const isWithinPathPrefixes = (targetPath: string, prefixes: readonly string[]): boolean =>
  prefixes.some((prefix) => targetPath === prefix || targetPath.startsWith(prefix + '/'));

const isPathWithinWorkingDirectory = (
  targetPath: string,
  workingDirectory: string,
  resolveAgainstScope: string,
): boolean => {
  const resolvedTarget = resolvePathWithScope(targetPath, resolveAgainstScope) ?? targetPath;
  const normalizedTarget = normalizePathForScope(resolvedTarget);
  const normalizedWorkingDir = normalizePathForScope(workingDirectory);

  return (
    normalizedTarget === normalizedWorkingDir ||
    normalizedTarget.startsWith(normalizedWorkingDir + '/')
  );
};

export const globApprovalPaths = (pattern: string, scope?: string): string[] =>
  scope ? [scope, resolvePathWithScope(pattern, scope) ?? pattern] : [pattern];

const extractPaths = (toolArgs: Record<string, any>, apiName?: string): string[] => {
  const paths: string[] = [];
  const pathParamNames = ['path', 'file_path', 'directory', 'oldPath', 'newPath'];

  for (const paramName of pathParamNames) {
    const pathValue = toolArgs[paramName];
    if (pathValue && typeof pathValue === 'string') {
      paths.push(pathValue);
    }
  }

  if (typeof toolArgs.pattern === 'string' && apiName !== 'grepContent') {
    paths.push(toolArgs.pattern);
  }

  if (apiName === 'grepContent' && typeof toolArgs.glob === 'string') paths.push(toolArgs.glob);

  if (Array.isArray(toolArgs.items)) {
    for (const item of toolArgs.items) {
      if (item && typeof item === 'object') {
        if (item.oldPath) paths.push(item.oldPath);
        if (item.newPath) paths.push(item.newPath);
      }
    }
  }

  return paths;
};

const areAllPathsSafeCandidates = (paths: string[], resolveAgainstScope: string): boolean => {
  if (paths.length === 0) return false;

  return paths.every((currentPath) => {
    const resolvedPath = resolvePathWithScope(currentPath, resolveAgainstScope) ?? currentPath;
    const normalizedPath = normalizePathForScope(resolvedPath);

    return isWithinPathPrefixes(normalizedPath, SAFE_PATH_PREFIXES);
  });
};

export const createPathScopeAudit = (
  options: PathScopeAuditOptions = {},
): DynamicInterventionResolver => {
  const { areAllPathsSafe, areWorkspacePathsSafe } = options;

  return async (
    toolArgs: Record<string, any>,
    metadata?: Record<string, any>,
  ): Promise<boolean> => {
    const workingDirectory = metadata?.workingDirectory as string | undefined;
    const toolScope = toolArgs.scope as string | undefined;

    if (!workingDirectory) {
      return false;
    }

    if (toolScope && !isPathWithinWorkingDirectory(toolScope, workingDirectory, workingDirectory)) {
      return true;
    }

    const effectiveScope =
      resolvePathWithScope(toolScope, workingDirectory) ?? toolScope ?? workingDirectory;

    const paths = extractPaths(toolArgs, metadata?.apiName);

    if (areAllPathsSafe && areAllPathsSafeCandidates(paths, effectiveScope)) {
      const allSafe = await areAllPathsSafe({ paths, resolveAgainstScope: effectiveScope });
      if (allSafe) return false;
    }

    if (paths.some((p) => !isPathWithinWorkingDirectory(p, workingDirectory, effectiveScope)))
      return true;
    if (areWorkspacePathsSafe) {
      return !(await areWorkspacePathsSafe({
        paths: [effectiveScope, ...paths],
        resolveAgainstScope: effectiveScope,
        workingDirectory,
      }));
    }
    return false;
  };
};

export const pathScopeAudit = createPathScopeAudit();
