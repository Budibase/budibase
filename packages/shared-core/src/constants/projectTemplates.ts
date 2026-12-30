export const MAX_PROJECT_TEMPLATE_SLUG_LENGTH = 160
export const MAX_PROJECT_TEMPLATE_KEY_LENGTH =
  "project/".length + MAX_PROJECT_TEMPLATE_SLUG_LENGTH
export const PROJECT_TEMPLATE_KEY_PATTERN =
  /^project\/[a-z0-9]+(?:-[a-z0-9]+)*$/
