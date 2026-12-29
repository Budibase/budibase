import type { ProjectAssignmentResult } from "@budibase/types"

export const projectAssignmentWarning = (result?: ProjectAssignmentResult) =>
  result?.failedDependencyIds.length
    ? {
        warning:
          "Saved, but some dependencies could not be assigned to projects. Review project assignments in Builder.",
      }
    : {}
