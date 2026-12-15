import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@jonas/db";
import { syncProspectCallAudioFromElevenLabs } from "@jonas/shared";
import { buildAudioResponse } from "@/lib/audio-response";

/**
 * GET /api/prospeccao/:id/audio
 * Serve (ou baixa com ?download=1) a gravação da ligação salva no banco para o lead.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const lead = await prisma.prospectLead.findUnique({
    where: { id },
    select: {
      id: true,
      phone: true,
      callAudioMessage: {
        select: {
          audioData: true,
          audioMimeType: true,
        },
      },
    },
  });

  const audio = lead?.callAudioMessage;
  if (!lead || !audio?.audioData) {
    return NextResponse.json({ error: "Gravação não encontrada para este lead." }, { status: 404 });
  }

  return buildAudioResponse(
    req,
    audio.audioData,
    audio.audioMimeType || "audio/mpeg",
    `ligacao_${lead.phone}_${lead.id}`,
    { cacheControl: "private, no-cache" }
  );
}

/**
 * POST /api/prospeccao/:id/audio
 * Baixa a gravação da ElevenLabs via API REST e salva no banco (para ligações antigas ou fallback manual).
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const result = await syncProspectCallAudioFromElevenLabs(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao sincronizar gravação da ligação.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
