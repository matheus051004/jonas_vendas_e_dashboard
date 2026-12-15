import { NextResponse, type NextRequest } from "next/server";

const SAFE_AUDIO_MIME_REGEX = /^audio\/[a-z0-9.+-]+$/i;

function sanitizeAudioMimeType(raw: string | null | undefined, fallback = "audio/mpeg"): string {
  const clean = (raw ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return SAFE_AUDIO_MIME_REGEX.test(clean) ? clean : fallback;
}

function extensionForMime(mimeType: string): string {
  const clean = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  switch (clean) {
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/ogg":
      return "ogg";
    case "audio/wav":
    case "audio/x-wav":
      return "wav";
    case "audio/webm":
      return "webm";
    case "audio/mp4":
    case "audio/m4a":
      return "m4a";
    default:
      return "audio";
  }
}

function sanitizeFilenameBase(name: string): string {
  const cleaned = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return cleaned || "gravacao";
}

export interface BuildAudioResponseOptions {
  cacheControl?: string;
}

/**
 * Monta resposta HTTP de áudio com suporte a `Range` (seek no player) e `?download=1`.
 */
export function buildAudioResponse(
  req: NextRequest,
  rawData: Uint8Array | Buffer,
  mimeType: string,
  filenameBase: string,
  options?: BuildAudioResponseOptions
): NextResponse {
  // Zero-copy view sobre o buffer subjacente (evita duplicar até 25 MB em cada request Range)
  const body = new Uint8Array(
    rawData.buffer as ArrayBuffer,
    rawData.byteOffset,
    rawData.byteLength
  );
  const total = body.byteLength;
  const contentType = sanitizeAudioMimeType(mimeType);
  const wantsDownload = req.nextUrl.searchParams.get("download") === "1";

  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": options?.cacheControl ?? "private, max-age=3600",
    "Accept-Ranges": "bytes",
  };

  if (wantsDownload) {
    const ext = extensionForMime(contentType);
    const safeName = `${sanitizeFilenameBase(filenameBase)}.${ext}`;
    headers["Content-Disposition"] = `attachment; filename="${safeName}"`;
  }

  const rangeHeader = req.headers.get("range")?.trim();
  if (rangeHeader && rangeHeader.startsWith("bytes=") && !rangeHeader.includes(",") && total > 0) {
    const spec = rangeHeader.slice("bytes=".length).trim();
    const parts = spec.split("-");
    if (parts.length !== 2) {
      return new NextResponse(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }

    const startStr = parts[0]!.trim();
    const endStr = parts[1]!.trim();
    if (!/^\d*$/.test(startStr) || !/^\d*$/.test(endStr) || (!startStr && !endStr)) {
      return new NextResponse(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }

    let start: number;
    let end: number;

    if (startStr === "" && endStr) {
      const suffixLen = Number.parseInt(endStr, 10);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      start = Math.max(0, total - suffixLen);
      end = total - 1;
    } else {
      start = Number.parseInt(startStr, 10);
      end = endStr ? Number.parseInt(endStr, 10) : total - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      end = Math.min(end, total - 1);
    }

    const chunk = body.subarray(start, end + 1);
    return new NextResponse(chunk, {
      status: 206,
      headers: {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(chunk.byteLength),
      },
    });
  }

  return new NextResponse(body, {
    status: 200,
    headers: {
      ...headers,
      "Content-Length": String(total),
    },
  });
}
