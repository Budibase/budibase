import type { Snippet, UpdateWorkspaceResponse } from "@budibase/types"
import { get } from "svelte/store"
import { BudiStore } from "../BudiStore"
import { workspaceStore } from "./workspace"

export class SnippetStore extends BudiStore<Snippet[]> {
  constructor() {
    super([])
  }

  syncMetadata = (metadata: UpdateWorkspaceResponse) => {
    this.set(metadata?.snippets || [])
  }

  private async save(snippets: Snippet[]) {
    const workspace = await workspaceStore.updateWorkspace({ snippets })
    if (workspace) {
      this.syncMetadata(workspace)
    }
  }

  saveSnippet = async (updatedSnippet: Snippet) => {
    await this.save([
      ...get(this).filter(snippet => snippet.name !== updatedSnippet.name),
      updatedSnippet,
    ])
  }

  deleteSnippet = async (snippetName: string) => {
    await this.save(get(this).filter(snippet => snippet.name !== snippetName))
  }
}

export const snippets = new SnippetStore()
