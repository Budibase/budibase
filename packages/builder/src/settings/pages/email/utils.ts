import { API } from "@/api"
import { notifications } from "@budibase/bbui"
import {
  ConfigType,
  type Config,
  type FindConfigResponse,
} from "@budibase/types"
import type { FetchedSMTP, SMTPForm } from "./types"

// The server returns an empty object when no config is saved
const isSavedConfig = (doc: FindConfigResponse): doc is Config => "_id" in doc

// A config that hasn't been saved, as the form starts it. The auth is always
// attached for the form's purpose - it's removed on save if not required
export const newSmtpConfig = (): SMTPForm => ({
  type: ConfigType.SMTP,
  config: {
    secure: true,
    auth: {
      type: "login",
      user: "",
      pass: "",
    },
  },
})

function ensureAuth(config: Config) {
  if (config.config.auth == null) {
    config.config.auth = newSmtpConfig().config.auth
  } else if (config.config.auth) {
    config.config.auth.user ??= ""
    config.config.auth.pass ??= ""
  }
}

export async function fetchSmtp(): Promise<FetchedSMTP | null> {
  try {
    // Fetch the configs for smtp
    const smtpDoc = await API.getConfig(ConfigType.SMTP)
    if (!isSavedConfig(smtpDoc)) {
      return { smtpConfig: newSmtpConfig(), requireAuth: true }
    }
    // read before the auth is attached, so a config saved without a sign in
    // doesn't load with it required
    const requireAuth = smtpDoc.config.auth != null
    ensureAuth(smtpDoc)
    return { smtpConfig: smtpDoc, requireAuth }
  } catch (error) {
    notifications.error("Error fetching SMTP config")
    return null
  }
}
