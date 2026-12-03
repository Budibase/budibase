import { API } from "@/api"
import { notifications } from "@budibase/bbui"
import {
  ConfigType,
  type Config,
  type FindConfigResponse,
} from "@budibase/types"
import type { SMTPForm } from "./types"

// The server returns an empty object when no config is saved
const isSavedConfig = (doc: FindConfigResponse): doc is Config => "_id" in doc

function ensureAuth(smtp: SMTPForm) {
  if (smtp.config.auth == null) {
    smtp.config.auth = {
      type: "login",
      user: "",
      pass: "",
    }
  } else if (smtp.config.auth) {
    smtp.config.auth.user ??= ""
    smtp.config.auth.pass ??= ""
  }
}

export async function fetchSmtp(): Promise<SMTPForm | null> {
  try {
    // Fetch the configs for smtp
    const smtpDoc = await API.getConfig(ConfigType.SMTP)
    const smtpConfig: SMTPForm = isSavedConfig(smtpDoc)
      ? smtpDoc
      : {
          type: ConfigType.SMTP,
          config: {
            secure: true,
          },
        }

    // Always attach the auth for the forms purpose -
    // this will be removed later if required
    ensureAuth(smtpConfig)
    return smtpConfig
  } catch (error) {
    notifications.error("Error fetching SMTP config")
    return null
  }
}
