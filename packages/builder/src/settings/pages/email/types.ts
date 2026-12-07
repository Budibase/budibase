import type { ConfigType } from "@budibase/types"

// The SMTP settings form. A new config starts with only `secure` and an empty
// sign in set, and the port input gives null when it's cleared
export interface SMTPFormAuth {
  type?: string
  user?: string
  pass?: string
}

export interface SMTPFormConfig {
  host?: string
  port?: number | null
  from?: string
  secure: boolean
  auth: SMTPFormAuth
}

export interface SMTPForm {
  _id?: string
  _rev?: string
  type: ConfigType
  config: SMTPFormConfig
}

export interface FetchedSMTP {
  smtpConfig: SMTPForm
  requireAuth: boolean
}
