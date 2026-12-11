import { EmailAttachment, EmailInvite } from "../../../documents"
import SMTPTransport from "nodemailer/lib/smtp-transport"

export enum EmailTemplatePurpose {
  CORE = "core",
  BASE = "base",
  PASSWORD_RECOVERY = "password_recovery",
  INVITATION = "invitation",
  WORKSPACE_INVITATION = "workspace_invitation",
  WELCOME = "welcome",
  CUSTOM = "custom",
}

export const sendEmailPurposes = [
  EmailTemplatePurpose.PASSWORD_RECOVERY,
  EmailTemplatePurpose.INVITATION,
  EmailTemplatePurpose.WELCOME,
  EmailTemplatePurpose.CUSTOM,
] as const

export interface SendEmailRequest {
  email: string
  userId?: string
  purpose: (typeof sendEmailPurposes)[number]
  contents?: string
  from?: string
  subject: string
  cc?: string
  bcc?: string
  replyTo?: string
  automation?: boolean
  invite?: EmailInvite
  attachments?: EmailAttachment[]
}
export interface SendEmailResponse extends SMTPTransport.SentMessageInfo {
  message: string
}
