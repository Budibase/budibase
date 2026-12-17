import { z } from "zod"

export const resourceIdSchema = z.string().min(1)
export const resourceNameSchema = z.string().trim().min(1)
