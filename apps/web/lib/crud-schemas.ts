import { z } from "zod";

const required = (label: string) => z.string().min(1, `Informe ${label}`);

export const PlanFormSchema = z.object({
  name: required("o nome"),
  price: z.coerce.number().positive("Informe um valor sem fidelidade maior que zero"),
  priceWithLoyalty: z.preprocess((val) => {
    if (val === "" || val === null || val === undefined) return null;
    return val;
  }, z.coerce.number().positive("Informe um valor com fidelidade maior que zero").nullable().optional()),
  loyaltyMonths: z.coerce.number().int().min(0, "Informe meses de fidelidade válidos"),
  description: required("a descrição"),
  hubsoftServiceId: z.coerce.number().int().positive().nullable().optional(),
  imageUrl: z.string().nullable().optional(),
  active: z.boolean(),
  paymentMethodId: z.string().nullable().optional(),
  areaIds: z.array(z.string()).default([]),
  packageIds: z.array(z.string()).default([]),
  promotionIds: z.array(z.string()).default([]),
});

export const PackageFormSchema = z.object({
  name: required("o nome"),
  price: z.coerce.number().nonnegative("Informe um valor válido"),
  description: required("a descrição"),
  hubsoftPackageId: z.coerce.number().int().positive().nullable().optional(),
  active: z.boolean(),
  planIds: z.array(z.string()).default([]),
});

export const PromotionFormSchema = z.object({
  name: required("o nome"),
  description: z.string().optional().default(""),
  hubsoftPromotionId: z.coerce.number().int().positive("Informe um ID válido do Hubsoft").nullable().optional(),
  active: z.boolean(),
  planIds: z.array(z.string()).default([]),
});

export const AreaFormSchema = z.object({
  name: required("o nome da área"),
  observation: z.string(),
  active: z.boolean(),
  planIds: z.array(z.string()),
});

export const OriginFormSchema = z.object({
  name: required("o nome"),
  hubsoftOriginId: z.coerce.number().int().positive().nullable().optional(),
  active: z.boolean(),
});

export const DueDateFormSchema = z.object({
  day: z.coerce
    .number({ invalid_type_error: "Informe um dia válido" })
    .int("O dia deve ser um número inteiro")
    .min(1, "O dia deve ser entre 1 e 31")
    .max(31, "O dia deve ser entre 1 e 31"),
  hubsoftId: z.coerce
    .number({ invalid_type_error: "Informe o ID do Hubsoft" })
    .int("O ID do Hubsoft deve ser um número inteiro")
    .positive("O ID do Hubsoft deve ser maior que zero"),
  active: z.boolean().default(true),
});

export const PaymentMethodFormSchema = z.object({
  name: required("o nome"),
  description: z.string().optional().default(""),
  hubsoftId: z.coerce
    .number({ invalid_type_error: "Informe o ID do Hubsoft" })
    .int("O ID do Hubsoft deve ser um número inteiro")
    .positive("O ID do Hubsoft deve ser maior que zero"),
  active: z.boolean().default(true),
});

export const ClientEditSchema = z.object({
  name: z.string().nullable(),
  areaId: z.string().nullable(),
  originId: z.string().nullable(),
  stage: z.string(),
  currentProvider: z.string().nullable(),
  currentPrice: z.number().nonnegative("Informe um valor válido").nullable(),
  hadBadExperience: z.boolean().nullable(),
  badExperienceNote: z.string().nullable(),
});

const emptyOrUrl = z.union([z.string().url("Informe uma URL válida"), z.literal("")]);

const hexColor = z
  .string()
  .regex(/^#([0-9A-Fa-f]{6})$/, "Use uma cor hexadecimal (#RRGGBB)");

export const SettingsBrandingSchema = z.object({
  brandName: required("o nome do sistema").max(80, "Máximo 80 caracteres"),
  brandLogo: z.string().nullable(),
  colorPrimary: hexColor,
  colorSecondary: hexColor,
  colorBackground: hexColor,
});

export const SettingsTimezoneSchema = z.object({
  timezone: z
    .string()
    .trim()
    .min(1, "Selecione um fuso horário")
    .max(64, "Fuso horário inválido"),
});

export const SettingsWebhooksSchema = z.object({
  agentWebhookUrl: emptyOrUrl,
  outboundWebhookUrl: emptyOrUrl,
  contractWebhookUrl: emptyOrUrl,
  prospectingTextWebhookUrl: emptyOrUrl,
  outboundWebhookSecret: z.string().nullable(),
});

export const SettingsElevenLabsSchema = z
  .object({
    elevenLabsApiKey: z.string(),
    elevenLabsAgentId: z.string(),
    elevenLabsPhoneNumberId: z.string(),
    elevenLabsWebhookSecret: z.string(),
    elevenLabsResourcePrefix: z.string().max(40, "Máximo 40 caracteres").optional(),
    elevenLabsLlmModel: z.string().max(120, "Máximo 120 caracteres").optional(),
    elevenLabsTtsModelId: z.string().max(120, "Máximo 120 caracteres").optional(),
    elevenLabsPhoneFormat: z.enum(["e164", "trunk_prefix"]).default("e164"),
    elevenLabsPhoneTrunkPrefix: z
      .string()
      .trim()
      .regex(/^\d*$/, "Use apenas dígitos no prefixo do tronco")
      .max(15, "Máximo 15 dígitos")
      .default("99999"),
    elevenLabsPhoneAlwaysAddNine: z.boolean().default(false),
    prospectingConcurrency: z.coerce
      .number({ invalid_type_error: "Informe um número válido" })
      .int("Informe um número inteiro")
      .min(1, "Mínimo de 1 ligação em paralelo")
      .max(50, "Máximo de 50 ligações em paralelo")
      .default(1),
  })
  .superRefine((data, ctx) => {
    if (data.elevenLabsPhoneFormat === "trunk_prefix" && !data.elevenLabsPhoneTrunkPrefix) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["elevenLabsPhoneTrunkPrefix"],
        message: "Informe o prefixo do tronco (ex.: 99999)",
      });
    }
  });

export const SettingsPromptSchema = z.object({
  aiPrompt: z.string(),
  voiceAiPrompt: z.string().optional(),
  voiceFirstMessage: z.string().optional(),
  textAiPrompt: z.string().optional(),
});

export const SettingsHubsoftSchema = z.object({
  hubsoftBaseUrl: z.string().url("Informe uma URL válida"),
  hubsoftClientId: z.string().max(120, "Client ID muito longo").default(""),
  hubsoftClientSecret: z.string().max(255, "Client Secret muito longo").default(""),
  hubsoftUsername: z.string().max(255, "Usuário muito longo").default(""),
  hubsoftPassword: z.string().max(255, "Senha muito longa").default(""),
  hubsoftVendedorId: z.coerce.number().int().positive("Informe um ID válido"),
  hubsoftMotivoContratacaoId: z.coerce.number().int().positive("Informe um ID válido"),
  hubsoftGruposClienteIds: z.array(z.coerce.number().int()).default([4]),
  hubsoftGruposServicoIds: z.array(z.coerce.number().int()).default([835]),
  hubsoftServicoStatusId: z.coerce.number().int().positive("Informe um ID válido"),
  hubsoftCarne: z.boolean().default(true),
});

const timeFormat = z
  .union([
    z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Formato HH:mm (ex: 08:00)"),
    z.literal(""),
  ])
  .nullable()
  .optional()
  .transform((val) => (val === "" ? null : val));

export const SettingsFollowUpSchema = z.object({
  followUpStartTime: timeFormat,
  followUpEndTime: timeFormat,
  followUpIntervals: z
    .array(
      z
        .number()
        .int("Deve ser um número inteiro")
        .min(1, "O intervalo mínimo é de 1 minuto")
        .max(43200, "O intervalo máximo é de 30 dias (43.200 minutos)")
    )
    .min(1, "Configure ao menos 1 etapa de follow-up")
    .max(10, "Máximo de 10 etapas de follow-up"),
});

export const ProspectLeadFormSchema = z.object({
  name: required("o nome ou razão social"),
  phone: required("o telefone"),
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



