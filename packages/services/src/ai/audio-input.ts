import { ServiceError } from "../types";

/** Shared byte validation for ephemeral audio preparation; no decoding or persistence. */
export function validateAudioPreview(bytes: Uint8Array, declaredMime: string, maxBytes: number): "audio/webm" | "audio/mp4" | "audio/wav" {
  if (!bytes.length || bytes.length > maxBytes) throw new ServiceError("VALIDATION", "Elegí un audio de hasta 3 MiB.");
  const mime = declaredMime.split(";")[0]!.trim().toLowerCase();
  const buffer = Buffer.from(bytes);
  const valid = mime === "audio/webm" ? buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    : mime === "audio/mp4" ? buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp"
    : mime === "audio/wav" ? buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE"
    : false;
  if (!valid) throw new ServiceError("VALIDATION", "El archivo debe ser audio WebM, MP4 o WAV válido.");
  return mime as "audio/webm" | "audio/mp4" | "audio/wav";
}
