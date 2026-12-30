# Security triage standards

These standards define the security impact and priority thresholds for Budibase Cloud and self-hosted deployments. Priority reflects business urgency after assessing the supported impact and affected deployments; it does not inherit the reporter's severity or CVSS score. For private reporting and supported versions, see the [security policy](../SECURITY.md). The [vulnerability release process](VULNERABILITY_RELEASE_PROCESS.md) covers accepted fixes.

## Reports for defects already fixed on master

Check the reported defect against the current source on `master`. If the same defect has already been fixed there, close the report as already fixed rather than opening a new remediation issue. In automated triage, return `action: close` and `reason: already_fixed`; the handler also closes any dedicated tracking issue.

Explain the fix and cite current source evidence. Do not claim that the reported version was reproduced or that the fix has shipped unless separately verified. Older installations may remain affected until they upgrade to a release containing the fix.

Continue normal triage if the reported defect is still present on `master` or the apparent fix does not address the same defect. Assess any separate path that remains reachable on its own merits.

## Priority and disposition

| Disposition           | Standard                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Critical**          | A credible, reachable path to severe harm warrants immediate containment. Examples include remote code execution outside a controlled sandbox, tenant admin takeover, protected data exposure across customer tenants, control of shared infrastructure, or broadly exploitable credential theft or destructive writes. Source and deployment evidence can establish the path before a full exploit is demonstrated. |
| **High**              | A confirmed material security impact warrants a fix in the next remediation cycle but does not require immediate containment. Examples include bounded unauthorized access to protected records, protected data changes, privileged actions, or substantial denial of service.                                                                                                                                   |
| **Engineering chore** | A confirmed finding has limited security or operational consequences after its access requirements, affected deployments, and likely harm are checked. It does not meet the Critical or High business threshold.                                                                                                                                                                                                   |

### Engineering chores

Confirmed findings below the High threshold are engineering chores, including work that would otherwise sit in a lower-priority security backlog. Examples include account-state or limited directory enumeration without access to protected content, HTML injection where the deployed content security policy blocks script execution, changes to another user's UI preferences, an isolated feature outage caused by an authorized Builder's malformed configuration, quota abuse, and misuse of the Budibase-managed sender that primarily affects cost, deliverability, or reputation. The examples depend on actual deployed controls and affected users.

Material unauthorized access, unauthorized credential disclosure, privilege escalation, unauthorized code execution outside a controlled sandbox, a material failure of a security control, or substantial denial of service to core tenant or shared services meets the security threshold. Fix cost or a required customer configuration does not lower the demonstrated impact.

**Speculative** and **Invalid** describe the evidence for a claim; they are not priorities or engineering chores. A claim is **Speculative** when a necessary path or impact remains unverified after tracing the reported entry point and operation. A claim is **Invalid** when the exact operation on the exact target is authorized, the claimed path is unreachable in the affected deployment, or the behavior has no security consequence. A confirmed low-impact finding is neither Speculative nor Invalid. A duplicate is not Invalid merely because it was reported before.

### Builder responsibility

Classify a report as **Invalid** when the only impact is that a trusted Builder used their workspace permissions to share data they were authorized to disclose, even by mistake. Publishing a public view of the Users table and emailing the same data to an unintended recipient both fall under this rule.

Check what the Builder was authorized to share and what the recipient was granted. Assess any privilege escalation or access beyond either grant under the usual impact criteria. For example, a public view does not authorize visitors to retrieve fields excluded from that view.

### Resource read and write grants

The current Builder access controls for tables, views, and saved queries assign the selected role to both READ and WRITE. A split grant such as `WRITE = PUBLIC` and `READ = POWER` cannot be created through those controls. A report that requires a write-only app user or anonymous visitor must establish how that split exists in an affected deployment; a fixture or a manually constructed permission record does not establish exposure in a standard published app.

The builder-only permission API can store READ and WRITE grants separately, and older configurations may retain a split. Assess a demonstrated affected configuration on its own facts, and distinguish it from a configuration reachable through the current Builder UI. A separate defect that remains reachable with both READ and WRITE granted to the same role is assessed under the usual impact criteria.

### Credential disclosure and rotation

Unauthorized disclosure of usable credentials caused by Budibase code or shipped configuration is **Critical**.

Budibase intentionally leaves rotation of existing credentials to users. A continuing disclosure to an unauthorized party caused by Budibase code or shipped configuration remains **Critical**. Rotation of previously exposed credentials after the source is fixed is the affected users' responsibility, not a separate Budibase vulnerability.

### Credentials in builder-managed data sources

For impact classification, a Builder's authority over a workspace includes operational use of credentials on data sources they can manage there, even when another person entered the credential. Masking a secret on read and rejecting connection changes that reuse it limit what the product permits, but do not establish a separate security boundary between that Builder and the workspace's data source. A bypass of either safeguard may be an ordinary product bug; it does not alone establish unauthorized credential disclosure.

A claim is **Invalid** when the actor has builder access to the target workspace, controls the affected data source and query, and the sole effect is directing that workspace data source's request with its stored credential to an attacker-controlled destination. This classification depends on the actor's grant, the affected credential and request path, and the absence of another impact. A caller without that builder authority obtaining or redirecting the credential, a credential outside the actor's builder scope, or effects on another workspace, tenant, shared infrastructure, or the host are assessed under the usual impact criteria.

### CSV formula injection

CSV formula injection claims are **Speculative** unless opening the Budibase CSV export with the spreadsheet application's default settings is shown to disclose data to an unauthorized party or execute a command on the user's machine. A cell displaying the result of a calculation demonstrates formula evaluation alone.

If either impact is demonstrated, severity depends on the usual impact criteria. If the effect requires enabling external content, overriding a security warning, or clicking a link after opening the file, the claim that opening the export alone causes harm remains **Speculative**.

### Bash automation arguments are Builder configured

The Bash automation step is an explicit command-execution capability on self-hosted deployments. Builders choose its command and arguments and are responsible for keeping untrusted values out of shell code, including interpreter script arguments such as `bash -c` or `sh -c`. A public webhook does not change who configured the step.

Classify a report as **Invalid** when its only command-execution path requires an authorized Builder to place an untrusted binding into an argument that the Builder chose to execute as code. The resulting execution follows that unsafe configuration, even if a webhook caller controls the binding's value. Check for a separate Budibase flaw that executes data as code despite a safe Builder configuration, lets someone without Builder authority change the step, or crosses another security boundary; assess any such path under the usual standards. This step is unavailable on Budibase Cloud.

### Client IP controls belong at the deployment edge

The deployment owns client IP identification and IP-based traffic controls. The trusted client address depends on which proxies and load balancers handle the request and how they forward it. Budibase Cloud uses Cloudflare at the edge. Self-hosted operators configure these controls at their WAF, load balancer, or reverse proxy.

A claim is **Invalid** on both Cloud and self-hosted when its only finding is that the application lacks an IP-based restriction or that a caller can evade one by changing the apparent client IP. For example, obtaining a fresh per-IP request quota by appearing to come from a different address falls under this rule. A bypass of an account-based lockout, unauthorized access to protected data, or a failure of a configured deployment-edge control is a separate claim with its own impact.

### Bounded account lockout races

Per-account lockouts limit password guessing; large spam or distributed attacks need controls at the network edge. A race that permits a bounded, modest increase in password checks is an **engineering chore** when login still requires the correct password and the additional guesses remain far below what would make a practical dictionary attack feasible. A correct guess completing after another request sets the lock does not, by itself, establish a separate account-takeover path.

An account-based control bypass that permits enough password checks to make account compromise credible, or causes another material security impact, can meet the High or Critical threshold. IP-only controls remain the deployment edge's responsibility.

### Plugins as trusted code

Installing or uploading a plugin is a decision to trust its code, especially on self-hosted deployments where the operator controls which plugins run. Code run by an authorized plugin uploader is trusted within that installation. A developer deliberately using their own plugin to crash, exhaust resources, or execute code in their own installation does not, by itself, establish a security impact. Bypassing plugin runtime limits alone does not establish a vulnerability.

A plugin-related security impact requires a demonstrated or source-supported path beyond that trust: for example, someone without plugin-management authority can run plugin code, or plugin execution compromises another tenant, shared infrastructure, the underlying host, or protected data outside the uploader's authority. A confirmed plugin finding below High is an **engineering chore**, even if a greater escalation is claimed without evidence. Behavior within the uploader's authority is **Invalid** as a security claim; a path or impact needed to establish any finding that remains unverified is **Speculative**. Self-hosted scope alone does not rule out a serious cross-boundary vulnerability.

### Code execution in an isolated VM

Unauthorized remote execution of arbitrary code outside a controlled sandbox is **Critical**. This includes code that runs directly with the host or worker process's authority and code that gains that authority by escaping a sandbox.

Code running inside a VM has an impact defined by the data it can read, the operations it can perform, and the deployment's resource limits. For example, suppose execution is demonstrated only inside an isolated VM, the code has access only to data and operations already authorized for the caller, and an enforced timeout bounds each invocation. A claimed sandbox escape, unauthorized access, or material service disruption without further evidence is **Speculative**.

An independently supported impact is assessed under the usual standards. Access to another user's protected data can warrant a security fix even inside a VM. A timeout bounds one invocation. A denial-of-service finding requires evidence of disruption to the affected service, such as bounded invocations collectively exhausting shared capacity.

### Choosing between Critical, High, and an engineering chore

Priority depends on the least access the attacker needs; what they can newly read, change, or disrupt; affected deployments and versions; the number of customers exposed; attacker-controlled conditions; exploit evidence; and available mitigations. A cross-workspace boundary within one tenant is different from a boundary between customer tenants. The demonstrated or source-supported outcome sets the priority, not an assumed downstream chain.

**Critical** applies when the supported path warrants containment now, including unauthorized server-side code execution outside a controlled sandbox, tenant admin control, protected data disclosure across customer tenants, broad compromise across tenants, or control of shared infrastructure such as the update channel. A reachable low-privilege path to destructive customer-data changes can also be Critical when the affected deployment and blast radius justify immediate containment. A source-supported path with confirmed deployment exposure does not need a live attack to meet this standard.

**High** applies when a material unauthorized capability needs a fix in the next remediation cycle but its scope, prerequisites, or available controls do not demand immediate containment. For example, an app user reading a peer's protected file within their tenant or changing a protected workspace setting can be High. Reading another customer's protected file or gaining tenant admin authority is Critical. A limited directory listing, content injection blocked from executing script, or a Builder-triggered slowdown confined to one feature can be an engineering chore when no greater impact is supported.

Disclosure of account existence or password state alone through an unauthenticated login response is an engineering chore for supported accounts. A response that exposes a secret or enables account access has a separate, greater impact. Anonymous access usually increases urgency compared with the same outcome requiring a trusted Builder or Admin, but a privileged starting role can still reach Critical by crossing a tenant or infrastructure boundary. An admin in tenant A has no authority over tenant B by virtue of that role.

### Target and downstream effects

Authorization depends on the **same target** and operation, including ownership, document type, active use, and protected built-in records. An actor's ability to delete one kind of workspace document does not establish permission to delete every document in that workspace. A generic operation that accepts more than one resource type can cross different boundaries for each reachable type.

For example, a Builder may delete an ordinary table through its management route, while role deletion rejects built-in roles and roles assigned to users. If an AI configuration endpoint accepts a role ID and deletes that role without those checks, the Builder gains a **High** severity protected deletion capability even when a proof demonstrates only that the endpoint deletes a table. The role impact is source-supported until tested directly.

Stored or queued input can affect later reads, background jobs, and deployment. A malformed resource may make other resources or shared operations fail. The affected users, duration, and ability of an Org Admin to recover through the product determine the impact beyond the initial authorized edit.

An isolated feature outage caused by an authorized Builder's malformed input is an engineering chore even when recovery requires manual repair. A substantial denial of service to core tenant or shared services is **High** when the affected paths are supported by source or reproduction, and **Critical** if current exposure calls for immediate containment. Unverified Cloud exposure alone does not make a source-supported, high-impact path Speculative; the deployment still needs checking. A demonstrated generic deletion sink with reachable protected document types is neither Invalid nor Speculative.

## Root cause and duplicate findings

Reports share a root cause when the same failing permission check, unsafe write or read, shared helper, and required fix account for their supported attack paths. Different reporters, entry points, or advisories can describe one root cause. A similar symptom or CWE alone does not establish one; reports requiring separate fixes have separate root causes. Priority for a shared root cause reflects its most serious supported outcome. Duplication does not change the validity or severity of an independently supported finding.

## Attack types and disposition examples

Each row classifies the specific outcome described, subject to its starting access and deployment facts. The attack types draw on the [OWASP Top 10:2025](https://top10.owasp.org/2025/).

| Attack type                                            | Budibase context                                                                                                                                                              | Disposition       |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| RCE or sandbox escape                                  | A reachable worker operation plausibly lets a remote caller execute arbitrary code with the worker's authority outside the intended sandbox. The caller needs builder access. | Critical          |
| Tenant isolation failure                               | A failure in a shared service gives one tenant broad read or write access across customer tenants.                                                                            | Critical          |
| Authentication and recovery                            | An anonymous caller can take over arbitrary administrators across tenants.                                                                                                    | Critical          |
| Command or template injection                          | The input plausibly reaches arbitrary server-side execution with the service's privileges.                                                                                    | Critical          |
| Secret disclosure                                      | A disclosed platform credential grants control over many customer tenants.                                                                                                    | Critical          |
| Secret disclosure                                      | An app user who can run a configured query can also retrieve a usable data source credential beyond their grant.                                                              | Critical          |
| Artifact integrity                                     | An unauthorized party can distribute executable code to customers through a trusted Budibase update.                                                                          | Critical          |
| Broken access control                                  | An app user can retrieve a protected file or export belonging to a different tenant despite the returned object's ownership.                                                 | Critical          |
| Authentication and recovery                            | A caller can take over a tenant admin account through the recovery flow.                                                                                                       | Critical          |
| Privilege escalation                                   | A workspace user can grant themselves tenant admin, directly or through group membership.                                                                                     | Critical          |
| SQL, NoSQL, or template injection                      | End-user input changes an authorized query so it returns protected data using the data source's credentials.                                                                  | High              |
| Browser script injection or cross-site request forgery | Content supplied by an app user causes a privileged change through another user's browser.                                                                                    | High              |
| Server-side request forgery or path traversal          | The worker exposes a protected file or internal response. The affected deployment confines the disclosure to ordinary records within one tenant.                              | High              |
| Security misconfiguration                              | A shipping default exposes private workspace data to anonymous visitors on an affected deployment.                                                                            | High              |
| Denial of service                                      | An unauthenticated caller can repeatedly disable core app functionality for a tenant.                                                                                         | High              |
| Exceptional conditions                                 | When a permission lookup fails, the request proceeds and returns records outside the user's grant.                                                                            | High              |
| Audit integrity                                        | A user can erase protected audit evidence of their own privileged changes.                                                                                                    | High              |
| Account lockout race                                   | A bounded, modest increase in online password checks still requires the correct password and does not make dictionary attacks practical.                                      | Engineering chore |
| Limited information disclosure                         | An app user can enumerate email addresses in another workspace in the same tenant, without protected workspace content, roles, or credentials.                                | Engineering chore |
| HTML injection                                         | User-controlled content can spoof a published app screen, but the deployed policy blocks script execution and no privileged action is established.                            | Engineering chore |
| Limited availability impact                            | A Builder can slow an isolated feature in their workspace without disrupting core tenant or shared services.                                                                  | Engineering chore |
| Software supply chain                                  | An affected dependency ships in the worker. A specific integration might reach the vulnerable behavior, but that connection remains unverified.                               | Speculative       |
| Logging                                                | A report identifies a possible route for secrets into a support log. Redaction and reader access on the affected deployment remain unverified.                                | Speculative       |

## User types and access boundaries

A **builder** is any user who can open the **workspace builder** to design or change a workspace. This includes Org Admins, Creators for the workspaces they can build, and Developers under the legacy permission model. Someone who can build workspace A may have only End user access in workspace B.

| User type                             | Expected access                                                                                                                                                                                                                                                                                         | Boundary to check during triage                                                                                                                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Org Admin (Tenant admin)**          | Administers the organization, including tenant settings, users, groups, and access grants. Can create workspaces and use the builder across the tenant's workspaces to manage apps, data sources, queries, and automations.                                                                             | The admin's authority ends at the tenant. Access to another tenant's private files, shared Cloud infrastructure, or the underlying self-hosted server requires separate authority.                                                                                                                                                         |
| **Creator**                           | Can use the builder in workspaces they created or where they received a Creator grant, directly or through a group. Within that scope they can design screens, configure data sources and queries, and build automations. A tenant-level workspace creation grant also lets them create new workspaces. | Their authority depends on the grant on the specific workspace. Permission to create a workspace or use a published app does not confer builder access to every existing workspace. Tenant-wide user management and organization settings require separate privileges.                                                                       |
| **End user**                          | Can use published apps made available to them. Their effective workspace role, including group grants and inherited permissions, determines which protected data they can read or change and which actions they can run.                                                                                | Running a configured query through an app grants the result and actions allowed by the app's permissions. Editing the query definition, retrieving its stored credentials, or opening the workspace builder requires additional authority. An Admin role **within an app** is scoped to that app and does not confer Org Admin privileges. |
| **Developer (legacy global builder)** | This role no longer exists as a current user type. Under the legacy model, a global builder could create workspaces and use the builder across the tenant's workspaces without an individual grant for each one.                                                                                        | An effective legacy global builder grant explains tenant-wide builder access. Organization administration, another tenant's data, and host access fall outside it.                                                                                                                                                                        |

For example, a Creator editing an automation in their assigned workspace is using an expected capability. The same Creator editing a private automation in an unassigned workspace crosses a workspace boundary. See the [user privilege definitions](../packages/shared-core/src/sdk/documents/users.ts) and [group membership checks](../packages/backend-core/src/users/utils.ts).

### Public API access by user type

The public API (`/api/public/v1`) authenticates a personal API key as its owner. For workspace operations, the owner must be an Org Admin or have builder access to the target workspace. The requested operation also has its own authorization rules. Tenant-level operations have endpoint-specific grants, including any change to the target user's privileges.

| User type                             | Expected public API access                                                                                                                                                                                                                                                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Org Admin (Tenant admin)**          | Can use their own key across the tenant's workspaces and perform supported tenant administration, including assigning Org Admin privileges. Their key is scoped to their tenant.                                                                                                                                                         |
| **Creator**                           | Can use their own key for supported operations in workspaces they can build, such as searching rows or managing tables. Permission to create workspaces does not grant API access to all existing workspaces. Assigning workspace roles requires authority over the affected workspace. Granting Org Admin requires Org Admin authority. |
| **End user**                          | Uses published apps under their assigned app role. Personal key issuance is restricted to builders and Org Admins. Even if an End user already holds a key, a workspace API request must be denied when the user has only app access there. This includes searching a table they can read in the published app.                          |
| **Developer (legacy global builder)** | An account that retains an effective global builder grant can use its own key for builder operations across the tenant's workspaces. Granting Org Admin still requires a separate Org Admin grant.                                                                                                                                       |

For example, a Creator who builds workspace A and uses workspace B as an End user can search an authorized table in A with their key. The same key must be denied for a row search in B, even when the Creator can read that table through B's published app. See the [workspace access check](../packages/server/src/middleware/currentWorkspace.ts) and [role assignment checks](../packages/server/src/api/controllers/public/globalRoleValidation.ts)
