export const ApiKeyAuth = {
  type: "apiKey",
  in: "header",
  name: "x-budibase-api-key",
  description:
    "Your individual API key. Requests that specify a workspace require builder or global admin access. Requests without a workspace use the endpoint's existing permissions.",
}
