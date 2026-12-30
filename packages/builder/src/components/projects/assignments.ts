import { notifications } from "@budibase/bbui"
import type { UpdateProjectAssignmentRequest } from "@budibase/types"
import { projectsStore } from "@/stores/portal"

export const saveProjectAssignment = async ({
  resourceId,
  selection,
}: {
  resourceId: string
  selection: UpdateProjectAssignmentRequest
}) => {
  await projectsStore.updateAssignment({
    resourceId,
    request: selection,
  })
  notifications.success("Projects updated successfully")
}
