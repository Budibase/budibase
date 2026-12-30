import { features } from "@budibase/backend-core"
import { type Ctx, FeatureFlag } from "@budibase/types"
import type { Next } from "koa"

export async function projectTemplatesEnabled(ctx: Ctx, next: Next) {
  if (!(await features.isEnabled(FeatureFlag.TEMPLATES))) {
    ctx.throw(404)
  }
  return next()
}
