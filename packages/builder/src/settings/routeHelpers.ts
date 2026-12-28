import type { Route } from "@/types/routing"

export const resolvePathParams = (
  path: string | undefined,
  params: Record<string, string>
) => path?.replace(/:([^/]+)/g, (_match, key) => params[key] ?? `:${key}`)

export const resolveTitle = (
  title: Route["title"],
  path: string | undefined
) => (typeof title === "function" ? title(path) : title)
