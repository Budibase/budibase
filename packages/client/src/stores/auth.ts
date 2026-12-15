import { API } from "@/api"
import type {
  ContextUserMetadata,
  GetGlobalSelfResponse,
  SelfResponse,
} from "@budibase/types"
import { get, writable } from "svelte/store"
import { appStore } from "./app"

type AuthState = ContextUserMetadata | GetGlobalSelfResponse | undefined

const createAuthStore = () => {
  const store = writable<AuthState>()

  const hasAppSelfUser = (
    user: SelfResponse | null
  ): user is ContextUserMetadata => {
    return user != null && "_id" in user
  }

  // Fetches the user object if someone is logged in and has reloaded the page
  const fetchUser = async () => {
    let globalSelf, appSelf

    // Embed SSO sessions can only read the user for their workspace.
    if (!get(appStore).embedded) {
      try {
        globalSelf = await API.fetchBuilderSelf()
      } catch {
        store.set(undefined)
        return
      }
    }

    try {
      const res = await API.fetchSelf()
      if (hasAppSelfUser(res)) {
        appSelf = res
      }
    } catch {
      // A standalone app can still use the global user.
    }

    store.set(appSelf ?? globalSelf)
  }

  const logOut = async () => {
    try {
      await API.logOut()
      window.location.href = "/"
    } catch (error) {
      // Do nothing
    }

    // Manually destroy cookie to be sure
    window.document.cookie = `budibase:auth=; budibase:currentapp=; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT;`
  }

  return {
    subscribe: store.subscribe,
    actions: { fetchUser, logOut },
  }
}

export const authStore = createAuthStore()
