import { z } from "zod"

export const resourceIdSchema = z.string().min(1)
export const resourceNameSchema = z.string().trim().min(1)

export const appSummarySchema = z.object({
  appId: z.string(),
  name: z.string(),
})

export const tableSummarySchema = z.object({
  tableId: z.string(),
  tableRevision: z.string().optional(),
  name: z.string(),
})

export const screenSummarySchema = z.object({
  screenId: z.string(),
  screenRevision: z.string().optional(),
  appId: z.string(),
  name: z.string().optional(),
  route: z.string(),
  builderPath: z.string(),
})

export const createAppOutputSchema = appSummarySchema.extend({
  warning: z.string().optional(),
  url: z.string(),
})

export const tableOutputSchema = tableSummarySchema.extend({
  warning: z.string().optional(),
  tableRevision: resourceIdSchema,
  schema: z.record(z.string(), z.looseObject({})),
})

export const screenOutputSchema = screenSummarySchema.extend({
  warning: z.string().optional(),
  screenRevision: resourceIdSchema,
  components: z.looseObject({}),
})
