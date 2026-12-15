import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@jonas/db";
import { buildAudioResponse } from "@/lib/audio-response";

/** Serve o áudio original de uma mensagem (somente se autenticado via middleware). */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const message = await prisma.message.findUnique({
    where: { id },
    select: {
      id: true,
      kind: true,
      audioData: true,
      audioMimeType: true,
    },
  });

  if (!message || !message.audioData) {
    return NextResponse.json({ error: "áudio não encontrado" }, { status: 404 });
  }

  return buildAudioResponse(
    req,
    message.audioData,
    message.audioMimeType || "audio/ogg",
    `audio_${message.id}`
  );
}
