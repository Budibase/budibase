import type { Workspace } from "@budibase/types"
import { BudiStore } from "../BudiStore"
import { workspaceStore } from "./workspace"

interface RecaptchaState {
  available: boolean
  enabled: boolean
}

export class RecaptchaStore extends BudiStore<RecaptchaState> {
  constructor() {
    super({
      available: false,
      enabled: false,
    })
  }

  syncRecaptcha = (workspace: Workspace, key?: string) => {
    this.set({
      available: !!key,
      enabled: !!workspace.features?.recaptchaEnabled && !!key,
    })
  }

  setAvailable = (available: boolean) => {
    this.update(state => {
      state.available = available
      state.enabled = state.enabled && available
      return state
    })
  }

  async setState(enabled: boolean) {
    const workspace = await workspaceStore.updateWorkspace({
      features: { recaptchaEnabled: enabled },
    })
    if (!workspace) {
      return
    }
    this.update(state => {
      state.enabled = state.available && enabled
      return state
    })
  }
}

export const recaptchaStore = new RecaptchaStore()
