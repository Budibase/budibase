import { Document, Plugin, Snippet, Theme, User } from ".."
import { SocketSession } from "../../sdk"

export type WorkspaceMetadataErrors = { [key: string]: string[] }
export type WorkspaceMetadataAutomationStops = { [key: string]: string[] }
export type TranslationOverrides = Record<string, string>

export interface Workspace extends Document {
  appId: string
  type: string
  version: string
  /** Original client semantics after a manual upgrade or template import. */
  clientCompatibilityVersion?: string
  componentLibraries: string[]
  name: string
  url: string | undefined
  template: string | undefined
  instance: WorkspaceInstance
  tenantId: string
  status: string
  theme?: Theme
  customTheme?: AppCustomTheme
  revertableVersion?: string
  lockedBy?: User
  sessions?: SocketSession[]
  /** @deprecated use workspace app navigation instead */
  navigation?: AppNavigation
  automationErrors?: WorkspaceMetadataErrors
  automationStops?: WorkspaceMetadataAutomationStops
  backupErrors?: WorkspaceMetadataErrors
  icon?: WorkspaceIcon
  features?: WorkspaceFeatures
  automations?: AutomationSettings
  usedPlugins?: Plugin[]
  upgradableVersion?: string
  snippets?: Snippet[]
  creationVersion?: string
  updatedBy?: string
  pwa?: PWAManifest
  scripts?: AppScript[]
  // list of origins (e.g. https://example.com) allowed to embed this
  // workspace's apps in an iframe. Empty/unset means any origin is allowed.
  embedAllowedOrigins?: string[]
  // configuration for authenticating embedded users via a signed token passed
  // by the host site (e.g. Nextcloud). The token's identity is mapped to an
  // existing Budibase user.
  embedSSO?: EmbedSSOConfig
  // stores a list of IDs (automations, workspace apps, anything that can be published)
  // and when they were last published (timestamp)
  resourcesPublishedAt?: Record<string, string>
  // Only these tables may resume seeding into a non-empty production table.
  pendingTableSeeds?: string[]
  // stores a list of IDs (resources that were published while enabled/live)
  // and when they were last deployed live (timestamp)
  resourcesDeployedAt?: Record<string, string>
  /** @deprecated translations are configured globally via ConfigType.TRANSLATIONS */
  translationOverrides?: TranslationOverrides
}

export type EmbedSSOAlgorithm = "ES256" | "RS256" | "HS256"

export interface EmbedSSOConfig {
  enabled: boolean
  // verification algorithm for the incoming token. ES256/RS256 use an
  // asymmetric public key, HS256 uses a shared secret.
  algorithm: EmbedSSOAlgorithm
  // PEM-encoded public key (ES256/RS256) or shared secret (HS256). Stored
  // encrypted at rest and never returned to the browser.
  key: string
  // expected "aud" claim for tokens issued to this workspace.
  audience?: string
  // optional expected issuer (the "iss" claim) to validate against.
  issuer?: string
  // dot-path into the token payload for the user's email, e.g. "userdata.email"
  // for Nextcloud. Defaults to "email".
  emailClaim?: string
}

export interface WorkspaceInstance {
  _id: string
}

export interface AppNavigation {
  navigation: "Top" | "Left"
  title?: string
  navWidth?: string
  sticky?: boolean
  showLoginButton?: boolean
  hideLogo?: boolean
  logoUrl?: string
  hideTitle?: boolean
  navBackground?: string
  navTextColor?: string
  navLinkHoverTextColor?: string
  navLinkHoverIconColor?: string
  navLinkHoverBackground?: string
  navLinkActiveTextColor?: string
  navLinkActiveIconColor?: string
  navLinkActiveBackground?: string
  banner?: AppBanner
  links?: AppNavigationLink[]
  textAlign?: "Left" | "Center" | "Right"
  collapsible?: boolean
}

export interface AppNavigationLink {
  text: string
  url: string
  id?: string
  roleId?: string
  type: "link" | "sublinks"
  subLinks?: AppNavigationLink[]
  parentLinkEnabled?: boolean
  icon?: string
}

export enum AppFontFamily {
  SOURCE_SANS = "sourceSans",
  INTER = "inter",
}

export interface AppCustomTheme {
  buttonBorderRadius?: string
  fontFamily?: AppFontFamily
  primaryColor?: string
  primaryColorHover?: string

  // Used to exist before new design UI
  navTextColor?: string
  navBackground?: string
}

export interface AppBanner {
  text?: string
  background?: string
  textColor?: string
  textSize?: number
}

export interface WorkspaceIcon {
  name: string
  color: string
}

export interface WorkspaceFeatures {
  componentValidation?: boolean
  disableUserMetadata?: boolean
  skeletonLoader?: boolean
  recaptchaEnabled?: boolean
  suppressErrorNotifications?: boolean
}

export interface AutomationSettings {
  chainAutomations?: boolean
}

export interface PWAManifest {
  name: string
  short_name: string
  description: string
  scope: string
  icons: PWAManifestImage[]
  screenshots: PWAManifestImage[]
  background_color: string
  theme_color: string
  display?: string
  start_url: string
}

export interface PWAManifestImage {
  src: string
  sizes: string
  type: string
  form_factor?: "wide" | "narrow" | undefined
  label?: string
}

export interface AppScript {
  id: string
  name: string
  location: "Head" | "Body"
  html?: string
  cspWhitelist?: string
}
