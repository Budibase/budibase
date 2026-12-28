import { extname } from "path"
import { SupportedFileType } from "@budibase/types"

export function getMimeType(type: SupportedFileType): string {
  const mimeTypeByFileType: Record<SupportedFileType, string> = {
    [SupportedFileType.PDF]: "application/pdf",
    [SupportedFileType.JPG]: "image/jpeg",
    [SupportedFileType.PNG]: "image/png",
    [SupportedFileType.JPEG]: "image/jpeg",
  }
  return mimeTypeByFileType[type]
}

const attachmentMimeAliases = new Map([
  ["binary/octet-stream", "application/octet-stream"],
  ["image/jpg", "image/jpeg"],
  ["application/x-pdf", "application/pdf"],
])

interface ResolveFileTypeOptions {
  fileName: string
  contentType?: string
  allowedTypes: readonly SupportedFileType[]
}

export const resolveFileType = ({
  fileName,
  contentType,
  allowedTypes,
}: ResolveFileTypeOptions): SupportedFileType | undefined => {
  const extension = extname(fileName).slice(1).toLowerCase()
  const fileType = allowedTypes.find(type => type === extension)
  if (!fileType) {
    return undefined
  }

  const mimeType = contentType?.split(";")[0].trim().toLowerCase() ?? ""
  const storedMimeType = attachmentMimeAliases.get(mimeType) ?? mimeType
  if (
    storedMimeType &&
    storedMimeType !== "application/octet-stream" &&
    storedMimeType !== getMimeType(fileType)
  ) {
    return undefined
  }
  return fileType
}
