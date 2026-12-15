import { z } from "zod";
import { SaleStage, ProspectStatus } from "@jonas/db";

export { SaleStage, ProspectStatus };

/** Objeto livre de metadados opacos do chat externo (ecoados nos webhooks). */
export const MetadataSchema = z.record(z.string(), z.unknown());
export type WebhookMetadata = z.infer<typeof MetadataSchema>;

/** Normaliza Json do Prisma / valor desconhecido para o objeto de metadata do webhook. */
export function asWebhookMetadata(value: unknown): WebhookMetadata | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as WebhookMetadata;
}

// Payload aceito pelo webhook de entrada (apps/web/app/api/webhooks/inbound).
export const InboundWebhookSchema = z
  .object({
    phone: z.string().min(1),
    type: z.enum(["text", "audio"]),
    text: z.string().optional(),
    transcription: z.string().optional(),
    audioBase64: z.string().optional(),
    mimeType: z.string().optional(),
    metadata: MetadataSchema.optional(),
  })
  .refine(
    (data) =>
      data.type === "text"
        ? !!data.text
        : !!(data.audioBase64 || data.transcription || data.text),
    {
      message:
        "text é obrigatório quando type=text; audioBase64, transcription ou text quando type=audio",
    }
  );

export type InboundWebhookPayload = z.infer<typeof InboundWebhookSchema>;

/** Resposta da IA externa → lead (salva Message assistant + envia ao chat). */
export const AgentReplySchema = z.object({
  phone: z.string().min(1),
  text: z.string().min(1),
  metadata: MetadataSchema.optional(),
});
export type AgentReplyPayload = z.infer<typeof AgentReplySchema>;

// Payload enviado ao webhook de saída (chat) e ao webhook de contrato.
export interface OutboundMessagePayload {
  phone: string;
  text: string;
  metadata?: WebhookMetadata;
}

export interface ContractWebhookPayload {
  phone: string;
  personType?: "pf" | "pj";
  fullName?: string | null;
  cpf?: string | null;
  companyName?: string | null;
  tradeName?: string | null;
  cnpj?: string | null;
  stateRegistration?: string | null;
  contactName?: string | null;
  phonePrimary: string;
  phoneSecondary?: string | null;
  email: string;
  gender?: string | null;
  observation?: string;
  planId?: string;
  rg?: string | null;
  rgEmissor?: string | null;
  birthDate?: string | null;
  motherName?: string | null;
  fatherName?: string | null;
  maritalStatus?: string | null;
  profession?: string | null;
  nationality?: string | null;
  cep?: string | null;
  street?: string | null;
  number?: string | null;
  neighborhood?: string | null;
  complement?: string | null;
  reference?: string | null;
  hubsoftClientId?: number | null;
  dueDate?: {
    id: string;
    day: number;
    hubsoftId: number;
  } | null;
  packages?: Array<{
    id: string;
    name: string;
    price: number;
    hubsoftPackageId?: number | null;
  }>;
  metadata?: WebhookMetadata;
}

/** Eventos enviados ao sistema de IA externo (agentWebhookUrl). */
export type AgentWebhookPayload =
  | {
      event: "message.inbound";
      phone: string;
      clientId: string;
      type: "text" | "audio";
      text?: string;
      transcription?: string;
      audioBase64?: string;
      mimeType?: string;
      metadata?: WebhookMetadata;
      client: Record<string, unknown>;
      history: Array<{
        role: string;
        content: string;
        kind: string;
        createdAt: string;
      }>;
    }
  | {
      event: "followup.due";
      phone: string;
      clientId: string;
      attempt: number;
      metadata?: WebhookMetadata;
      client: Record<string, unknown>;
      history?: Array<{
        role: string;
        content: string;
        kind: string;
        createdAt: string;
      }>;
    };

// Job enfileirado na fila "messages".
export interface IncomingMessageJob {
  phone: string;
  type: "text" | "audio";
  text?: string;
  transcription?: string;
  audioBase64?: string;
  mimeType?: string;
  metadata?: WebhookMetadata;
}

// Job enfileirado na fila "followups".
export interface FollowUpJob {
  phone: string;
  attempt: number;
}

export const UpdateClientBodySchema = z.object({
  name: z.unknown().optional(),
  areaId: z.unknown().optional(),
  originId: z.unknown().optional(),
  currentProvider: z.unknown().optional(),
  currentPrice: z.unknown().optional(),
  hadBadExperience: z.unknown().optional(),
  badExperienceNote: z.unknown().optional(),
});

export const SetStageBodySchema = z.object({
  stage: z.preprocess((val) => {
    if (typeof val === "string") {
      return val.trim().toUpperCase().replace(/\s+/g, "_");
    }
    return val;
  }, z.nativeEnum(SaleStage)),
});

export const RegisterContractBodySchema = z.object({
  hubsoftToken: z.string().nullish(),
  planId: z.unknown().optional(),
  fullName: z.string().min(1, "Nome completo é obrigatório"),
  cpf: z.string().min(1, "CPF é obrigatório"),
  phonePrimary: z.string().min(1, "Telefone principal é obrigatório"),
  email: z.string().min(1, "E-mail é obrigatório"),
  gender: z.string().min(1, "Gênero é obrigatório"),
  observation: z.unknown().optional(),
  rg: z.string().min(1, "RG é obrigatório"),
  rgEmissor: z.string().min(1, "Órgão emissor do RG é obrigatório"),
  birthDate: z.string().min(1, "Data de nascimento é obrigatória"),
  motherName: z.string().min(1, "Nome da mãe é obrigatório"),
  fatherName: z.unknown().optional(),
  maritalStatus: z.string().min(1, "Estado civil é obrigatório"),
  profession: z.string().min(1, "Profissão é obrigatória"),
  nationality: z.unknown().optional(),
  cep: z.string().min(1, "CEP é obrigatório"),
  street: z.string().min(1, "Rua/logradouro é obrigatório"),
  number: z.string().min(1, "Número do endereço é obrigatório"),
  neighborhood: z.string().min(1, "Bairro é obrigatório"),
  complement: z.unknown().optional(),
  reference: z.unknown().optional(),
  packageIds: z.preprocess((val) => {
    if (Array.isArray(val)) return val.map((item) => (item != null ? String(item).trim() : "")).filter(Boolean);
    return val;
  }, z.array(z.string()).optional()),
  dueDateId: z.string().min(1, "dueDateId (ID da data de vencimento) é obrigatório"),
});

export type RegisterContractInput = z.infer<typeof RegisterContractBodySchema>;

export const RegisterContractPJBodySchema = z.object({
  hubsoftToken: z.string().nullish(),
  planId: z.unknown().optional(),
  dueDateId: z.string().min(1, "dueDateId (ID da data de vencimento) é obrigatório"),
  companyName: z.string().min(1, "Razão social é obrigatória"),
  tradeName: z.unknown().optional(),
  cnpj: z.string().min(1, "CNPJ é obrigatório"),
  stateRegistration: z.unknown().optional(),
  contactName: z.string().min(1, "Nome do responsável é obrigatório"),
  phonePrimary: z.string().min(1, "Telefone principal é obrigatório"),
  email: z.string().min(1, "E-mail corporativo é obrigatório"),
  observation: z.unknown().optional(),
  cep: z.string().min(1, "CEP é obrigatório"),
  street: z.string().min(1, "Rua/logradouro é obrigatório"),
  number: z.string().min(1, "Número do endereço é obrigatório"),
  neighborhood: z.string().min(1, "Bairro é obrigatório"),
  complement: z.unknown().optional(),
  reference: z.unknown().optional(),
  packageIds: z.preprocess((val) => {
    if (Array.isArray(val)) return val.map((item) => (item != null ? String(item).trim() : "")).filter(Boolean);
    return val;
  }, z.array(z.string()).optional()),
});

export type RegisterContractPJInput = z.infer<typeof RegisterContractPJBodySchema>;

export const DueDateSchema = z.object({
  day: z.coerce
    .number({ invalid_type_error: "Informe um dia válido" })
    .int("O dia deve ser um número inteiro")
    .min(1, "O dia deve ser entre 1 e 31")
    .max(31, "O dia deve ser entre 1 e 31"),
  hubsoftId: z.coerce
    .number({ invalid_type_error: "Informe o ID do Hubsoft" })
    .int("O ID deve ser um número inteiro")
    .positive("O ID do Hubsoft deve ser maior que zero"),
  active: z.boolean().default(true),
});

export type DueDateInput = z.infer<typeof DueDateSchema>;

// Prospecção de Leads (ElevenLabs SIP + Fallback de Texto opcional)
export interface ProspectingCallJob {
  leadId: string;
}

export interface ProspectingTextFallbackPayload {
  leadId: string;
  clientId: string;
  phone: string;
  name: string;
  action: "TEXT";
  metadata?: Record<string, unknown>;
}

export const ElevenLabsTranscriptTurnSchema = z.object({
  role: z.string(),
  message: z.string().nullish(),
  time_in_call_secs: z.number().nullish(),
});

const ElevenLabsInitClientDataSchema = z
  .object({
    dynamic_variables: z.record(z.string(), z.unknown()).nullish(),
  })
  .passthrough()
  .nullish();

export const ElevenLabsPostCallTranscriptionSchema = z.object({
  type: z.literal("post_call_transcription"),
  event_timestamp: z.number().nullish(),
  data: z
    .object({
      agent_id: z.string().nullish(),
      conversation_id: z.string().min(1),
      status: z.string().nullish(),
      transcript: z
        .array(ElevenLabsTranscriptTurnSchema)
        .nullish()
        .transform((val) => val ?? []),
      metadata: z
        .object({
          call_duration_secs: z.number().nullish(),
          termination_reason: z.string().nullish(),
          phone_call: z
            .object({
              external_number: z.string().nullish(),
              agent_number: z.string().nullish(),
              call_sid: z.string().nullish(),
            })
            .passthrough()
            .nullish(),
        })
        .passthrough()
        .nullish(),
      analysis: z
        .object({
          call_successful: z.string().nullish(),
          transcript_summary: z.string().nullish(),
        })
        .passthrough()
        .nullish(),
      dynamic_variables: z.record(z.string(), z.unknown()).nullish(),
      conversation_initiation_client_data: ElevenLabsInitClientDataSchema,
    })
    .passthrough(),
});

export const ElevenLabsCallInitiationFailureSchema = z.object({
  type: z.literal("call_initiation_failure"),
  event_timestamp: z.number().nullish(),
  data: z
    .object({
      agent_id: z.string().nullish(),
      conversation_id: z.string().nullish(),
      error_reason: z.string().nullish(),
      failure_reason: z.string().nullish(),
      error: z.string().nullish(),
      destination_phone_number: z.string().nullish(),
      dynamic_variables: z.record(z.string(), z.unknown()).nullish(),
      conversation_initiation_client_data: ElevenLabsInitClientDataSchema,
      metadata: z.record(z.string(), z.unknown()).nullish(),
    })
    .passthrough(),
});

export const ElevenLabsPostCallAudioSchema = z.object({
  type: z.literal("post_call_audio"),
  event_timestamp: z.number().nullish(),
  data: z
    .object({
      agent_id: z.string().nullish(),
      conversation_id: z.string().min(1),
      full_audio: z.string().min(1),
    })
    .passthrough(),
});

export const ElevenLabsWebhookEventSchema = z.discriminatedUnion("type", [
  ElevenLabsPostCallTranscriptionSchema,
  ElevenLabsPostCallAudioSchema,
  ElevenLabsCallInitiationFailureSchema,
]);

export type ElevenLabsPostCallTranscriptionEvent = z.infer<
  typeof ElevenLabsPostCallTranscriptionSchema
>;
export type ElevenLabsPostCallAudioEvent = z.infer<
  typeof ElevenLabsPostCallAudioSchema
>;
export type ElevenLabsCallInitiationFailureEvent = z.infer<
  typeof ElevenLabsCallInitiationFailureSchema
>;
export type ElevenLabsWebhookEvent = z.infer<typeof ElevenLabsWebhookEventSchema>;

export const ProspectLeadSchema = z.object({
  name: z.string().min(1, "Nome é obrigatório"),
  phone: z.string().min(1, "Telefone é obrigatório"),
  secondaryPhone: z.string().optional().nullable(),
  email: z.string().optional().nullable(),
  rawDocument: z.string().optional().nullable(),
  street: z.string().optional().nullable(),
  number: z.string().optional().nullable(),
  complement: z.string().optional().nullable(),
  neighborhood: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  state: z.string().optional().nullable(),
  cep: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

export type ProspectLeadInput = z.infer<typeof ProspectLeadSchema>;

