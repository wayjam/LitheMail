import { z } from "zod";

// Auth schemas

export const loginSchema = z.object({
  email: z
    .string({ message: "Enter your email." })
    .trim()
    .toLowerCase()
    .min(1, "Enter your email.")
    .max(254, "Enter your email."),
  password: z.string().optional(),
  setupToken: z.string().optional(),
});

export const verifySchema = z.object({
  code: z
    .string({ message: "Enter a verification code." })
    .trim()
    .min(1, "Enter a verification code."),
  newPassword: z.string().optional(),
});

export const createInvitationSchema = z.object({
  email: z
    .string({ message: "Enter a valid email." })
    .trim()
    .toLowerCase()
    .max(254, "Enter a valid email.")
    .regex(/^[^\s@]+@[^\s@]+$/, "Enter a valid email."),
});

export const updateAccountSchema = z.object({
  disabled: z.boolean({ message: "Set disabled to true or false." }),
});

export const createAppTokenSchema = z.object({
  name: z
    .string({ message: "Enter a token name." })
    .trim()
    .min(1, "Enter a token name.")
    .transform((s) => s.slice(0, 64)),
});

// Address / Temp alias / Policy schemas

export const createAddressSchema = z.object({
  local: z.string().optional(),
  domain: z.string().optional(),
  kind: z.enum(["permanent", "temp"]).optional().default("permanent"),
  note: z.string().nullable().optional(),
  ttlMinutes: z.number().finite().positive().nullable().optional(),
  autoPurge: z.boolean().optional(),
});

export const setDefaultAddressSchema = z.object({
  address: z.string().trim().toLowerCase().min(1, "Provide an alias address."),
});

export const setAddressStateSchema = z.object({
  address: z.string().trim().toLowerCase().min(1, "Provide an alias address."),
  enabled: z.boolean({ message: "Provide a boolean enabled value." }),
});

export const updateAddressMetaSchema = z
  .object({
    address: z.string().trim().toLowerCase().min(1, "Provide an alias address."),
    note: z.string().nullable().optional(),
    ttlMinutes: z.number().finite().positive().nullable().optional(),
    autoPurge: z.boolean().optional(),
  })
  .refine((d) => d.note !== undefined || d.ttlMinutes !== undefined || d.autoPurge !== undefined, {
    message: "No metadata fields to update.",
  });

export const setTempPurgePolicySchema = z
  .object({
    tempAutoPurge: z.boolean().optional(),
    tempPurgeGraceSeconds: z
      .number()
      .int("Provide a valid grace period in seconds.")
      .min(0, "Provide a valid grace period in seconds.")
      .max(365 * 86400, "Provide a valid grace period in seconds.")
      .optional(),
  })
  .refine((d) => d.tempAutoPurge !== undefined || d.tempPurgeGraceSeconds !== undefined, {
    message: "No policy fields to update.",
  });

export const setCatchAllSchema = z.object({
  enabled: z.boolean({ message: "Provide a boolean enabled value." }),
});

export const cfSyncSchema = z.object({
  domain: z.string().trim().toLowerCase().min(1, "Domain is not configured."),
  workerName: z.string().trim().optional(),
});

// Inbound routing rule schemas

export const ruleMatchFieldSchema = z.enum(["from", "domain", "subject", "to", "is_bulk"], {
  message: "Invalid match field.",
});

export const ruleMatchOperatorSchema = z.enum(["contains", "equals", "ends_with"], {
  message: "Invalid match operator.",
});

export const ruleActionSchema = z.enum(
  ["skip_notify", "mark_read", "archive", "trash", "reject", "webhook"],
  { message: "Invalid rule action." },
);

export const createRuleSchema = z.object({
  name: z
    .string({ message: "Enter a rule name and match value." })
    .trim()
    .min(1, "Enter a rule name and match value.")
    .transform((s) => s.slice(0, 80)),
  matchField: ruleMatchFieldSchema,
  matchOperator: ruleMatchOperatorSchema,
  matchValue: z
    .string({ message: "Enter a rule name and match value." })
    .trim()
    .min(1, "Enter a rule name and match value.")
    .transform((s) => s.slice(0, 200)),
  action: ruleActionSchema,
  priority: z
    .number()
    .finite()
    .transform((n) => Math.trunc(n))
    .optional()
    .default(0),
  webhookUrl: z.string().trim().max(2048, "Enter a valid public HTTPS webhook URL.").optional(),
  webhookSecret: z.string().trim().max(1024, "Webhook secret is too long.").optional(),
  webhookIncludeBody: z.boolean().optional().default(true),
});

export const updateRuleSchema = z.object({
  enabled: z.boolean().optional(),
  name: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, 80))
    .optional(),
  matchField: ruleMatchFieldSchema.optional(),
  matchOperator: ruleMatchOperatorSchema.optional(),
  matchValue: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, 200))
    .optional(),
  action: ruleActionSchema.optional(),
  webhookUrl: z.string().trim().max(2048).optional(),
  webhookSecret: z.string().trim().max(1024).optional(),
  webhookIncludeBody: z.boolean().optional(),
});
