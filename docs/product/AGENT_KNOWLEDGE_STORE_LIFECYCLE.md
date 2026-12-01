# Agent knowledge store lifecycle

Development and production share one Gemini store per knowledge base. Gemini
documents have a visibility tag for development, production, or both. The
development database holds the shared store ID, indexed versions, pending
upload, and per-version failures in a record excluded from CouchDB replication.
Each workspace's file records describe the file versions it wants to index.

## Updating documents in a Gemini store

Manual uploads, SharePoint file changes, and file removal queue the same
background reconciliation job for that workspace and knowledge base. Removal
deletes the workspace file record first. The object storage copy is retained
while the other workspace references it.

The worker compares the desired versions across both workspaces. If both point
to the same version, one Gemini document serves both. If the versions differ,
each workspace gets its own tagged document. A changed version or visibility
tag is uploaded under a unique name. The worker verifies that the replacement
is active and has the expected tag before deleting the old copy. Unchanged
documents stay indexed. A file's ingestion failure has its own retry schedule,
while store-level errors retry through the queue. The worker looks for an
interrupted upload by its unique name if it has no operation ID.

## Publishing

Publish uses CouchDB replication to copy manually uploaded file records and
deletions from development to production. Production retains its own SharePoint
file records and sync state. After replication, publish removes SharePoint file
records for disconnected sites, queues production knowledge reconciliation, and
queues the normal SharePoint sync for connected sites. Gemini indexing continues
in the background after publish returns.

## Syncing production back to development

After a successful full workspace sync from production to development,
development queues reconciliation against its resulting file records.
Automation-only syncs skip knowledge reconciliation.

## Searching

Every Gemini search includes a filter for the current workspace's visibility
tag and the shared tag. An older copy can still match its original visibility
filter until the background worker deletes it. A store is skipped while the
worker is submitting an upload whose operation ID is still unknown.
