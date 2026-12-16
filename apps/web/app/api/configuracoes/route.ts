import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  DEFAULT_ELEVENLABS_TRUNK_PREFIX,
  ELEVENLABS_PHONE_FORMATS,
  MASKED_SECRET_SENTINEL,
  MAX_PROSPECTING_CONCURRENCY,
  MIN_PROSPECTING_CONCURRENCY,
  getSettings,
  isValidIanaTimeZone,
  normalizeElevenLabsPrefix,
  publishProspectingConcurrencyUpdate,
  updateSettings,
} from "@jonas/shared";
import { sanitizeSettingsForResponse } from "@/lib/settings-sanitizer";

const emptyOrUrl = z.union([z.string().url(), z.literal("")]);

const hexColor = z.string().regex(/^#([0-9A-Fa-f]{6})$/);

const timeFormat = z
  .union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Formato HH:mm (ex: 08:00)"), z.literal("")])
  .nullable()
  .optional()
  .transform((val) => (val === "" ? null : val));

// Logo data URL: limite ~750 KB de base64 (~500 KB de arquivo) para não estourar o body/JSON.
const brandLogo = z
  .string()
  .max(1_000_000, "Logo muito grande — use imagem menor (até ~500 KB)")
  .nullable();

const SettingsUpdateSchema = z.object({
  brandName: z.string().min(1).max(80).optional(),
  brandLogo: brandLogo.optional(),
  colorPrimary: hexColor.optional(),
  colorSecondary: hexColor.optional(),
  colorBackground: hexColor.optional(),
  aiPrompt: z.string().optional(),
  voiceAiPrompt: z.string().optional(),
  voiceFirstMessage: z.string().optional(),
  textAiPrompt: z.string().optional(),
  elevenLabsApiKey: z.string().optional(),
  elevenLabsAgentId: z.string().optional(),
  elevenLabsPhoneNumberId: z.string().optional(),
  elevenLabsWebhookSecret: z.string().optional(),
  elevenLabsResourcePrefix: z.string().max(40).optional(),
  elevenLabsLlmModel: z.string().max(120).optional(),
  elevenLabsTtsModelId: z.string().max(120).optional(),
  elevenLabsPhoneFormat: z.enum(ELEVENLABS_PHONE_FORMATS).optional(),
  elevenLabsPhoneTrunkPrefix: z
    .string()
    .trim()
    .regex(/^\d*$/, "Use apenas dígitos no prefixo do tronco")
    .max(15, "Máximo 15 dígitos")
    .optional(),
  elevenLabsPhoneAlwaysAddNine: z.boolean().optional(),
  prospectingConcurrency: z
    .number()
    .int("Informe um número inteiro")
    .min(MIN_PROSPECTING_CONCURRENCY, `Mínimo ${MIN_PROSPECTING_CONCURRENCY}`)
    .max(MAX_PROSPECTING_CONCURRENCY, `Máximo ${MAX_PROSPECTING_CONCURRENCY}`)
    .optional(),
  agentWebhookUrl: emptyOrUrl.optional(),
  outboundWebhookUrl: emptyOrUrl.optional(),
  contractWebhookUrl: emptyOrUrl.optional(),
  prospectingTextWebhookUrl: emptyOrUrl.optional(),
  outboundWebhookSecret: z.string().nullish(),
  followUpStartTime: timeFormat,
  followUpEndTime: timeFormat,
  followUpIntervals: z.array(z.number().int().min(1).max(43200)).min(1).max(10).optional(),
  hubsoftBaseUrl: z.string().url().optional(),
  hubsoftClientId: z.string().max(120).optional(),
  hubsoftClientSecret: z.string().max(255).optional(),
  hubsoftUsername: z.string().max(255).optional(),
  hubsoftPassword: z.string().max(255).optional(),
  hubsoftVendedorId: z.number().int().positive().optional(),
  hubsoftMotivoContratacaoId: z.number().int().positive().optional(),
  hubsoftGruposClienteIds: z.array(z.number().int()).optional(),
  hubsoftGruposServicoIds: z.array(z.number().int()).optional(),
  hubsoftServicoStatusId: z.number().int().positive().optional(),
  hubsoftCarne: z.boolean().optional(),
  timezone: z
    .string()
    .trim()
    .refine(isValidIanaTimeZone, "Fuso horário IANA inválido (ex.: America/Sao_Paulo)")
    .optional(),
}).superRefine((data, ctx) => {
  if (
    data.elevenLabsPhoneFormat === "trunk_prefix" &&
    data.elevenLabsPhoneTrunkPrefix !== undefined &&
    !data.elevenLabsPhoneTrunkPrefix
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["elevenLabsPhoneTrunkPrefix"],
      message: "Informe o prefixo do tronco (ex.: 99999)",
    });
  }
});

export async function GET() {
  const settings = await getSettings();
  return NextResponse.json(sanitizeSettingsForResponse(settings));
}

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = SettingsUpdateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

  const updateData = { ...parsed.data };
  if (updateData.elevenLabsApiKey === MASKED_SECRET_SENTINEL) {
    delete updateData.elevenLabsApiKey;
  }
  if (updateData.elevenLabsWebhookSecret === MASKED_SECRET_SENTINEL) {
    delete updateData.elevenLabsWebhookSecret;
  }
  if (updateData.hubsoftClientSecret === MASKED_SECRET_SENTINEL) {
    delete updateData.hubsoftClientSecret;
  }
  if (updateData.hubsoftPassword === MASKED_SECRET_SENTINEL) {
    delete updateData.hubsoftPassword;
  }
  if (typeof updateData.hubsoftClientId === "string") {
    updateData.hubsoftClientId = updateData.hubsoftClientId.trim();
  }
  if (typeof updateData.hubsoftUsername === "string") {
    updateData.hubsoftUsername = updateData.hubsoftUsername.trim();
  }
  if (typeof updateData.elevenLabsResourcePrefix === "string") {
    updateData.elevenLabsResourcePrefix = normalizeElevenLabsPrefix(
      updateData.elevenLabsResourcePrefix
    );
  }
  if (typeof updateData.elevenLabsPhoneTrunkPrefix === "string") {
    const trimmedTrunkPrefix = updateData.elevenLabsPhoneTrunkPrefix.trim();
    if (!trimmedTrunkPrefix) {
      if (updateData.elevenLabsPhoneFormat === "e164") {
        updateData.elevenLabsPhoneTrunkPrefix = DEFAULT_ELEVENLABS_TRUNK_PREFIX;
      } else {
        delete updateData.elevenLabsPhoneTrunkPrefix;
      }
    } else {
      updateData.elevenLabsPhoneTrunkPrefix = trimmedTrunkPrefix;
    }
  }

  const settings = await updateSettings(updateData);
  if (updateData.prospectingConcurrency !== undefined) {
    await publishProspectingConcurrencyUpdate(settings.prospectingConcurrency);
  }
  return NextResponse.json(sanitizeSettingsForResponse(settings));
}
