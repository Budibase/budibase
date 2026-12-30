import type { User, UserAdminInfo, UserBuilderInfo } from "@budibase/types"
import { getTenantId } from "../context"

interface StoredBuilder extends NonNullable<UserBuilderInfo["builder"]> {
  global?: boolean
}

// Only persisted permissions may establish a grandfathered grant.
export const fromStoredUser = (user: User): User => {
  const stored: StoredBuilder | undefined = user.builder
  if (!stored || typeof stored !== "object" || !("global" in stored)) {
    return user
  }
  const { global, ...builder } = stored
  if (global === true && !user.admin?.global) {
    builder.creator = true
    builder.allWorkspaces = true
  }
  return { ...user, tenantId: user.tenantId ?? getTenantId(), builder }
}

// CouchDB and Redis must remain readable by versions that use builder.global.
export const toStoredUser = <T extends UserBuilderInfo & UserAdminInfo>(
  user: T
): T => {
  if (!user.builder) {
    return user
  }
  const stored: StoredBuilder = user.builder
  const { allWorkspaces, global: _global, ...builder } = stored
  const permissions: StoredBuilder =
    allWorkspaces === true || user.admin?.global
      ? { ...builder, global: true }
      : builder
  return { ...user, builder: permissions }
}
