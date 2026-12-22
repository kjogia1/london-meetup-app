import { z } from "zod";

export const ModeSchema = z.enum(["transit", "cycling", "driving", "walking"]);
export const ObjectiveSchema = z.enum(["fair", "fastest"]);
export const CategorySchema = z.enum(["pub", "bar", "cafe", "restaurant", "park", "other"]);

const coord = z.coerce.number().finite();
const lat = coord.refine((v) => v >= -90 && v <= 90, "lat out of range");
const lon = coord.refine((v) => v >= -180 && v <= 180, "lon out of range");

/** Accepts {lat, lon} or {lat, lng}; label optional. */
export const LocationSchema = z
  .object({
    lat,
    lon: lon.optional(),
    lng: lon.optional(),
    label: z.string().max(200).optional(),
    precision: z.enum(["exact", "postcode", "neighbourhood"]).optional(),
  })
  .refine((l) => l.lon !== undefined || l.lng !== undefined, { message: "location.lon (or lng) is required" })
  .transform((l) => ({ lat: l.lat, lon: (l.lon ?? l.lng)!, label: l.label, precision: l.precision }));

export const ParticipantInputSchema = z.object({
  id: z.string().max(64).optional(),
  name: z.string().max(80).optional(),
  location: LocationSchema,
  mode: ModeSchema,
});

/** Flat participant shape (name, lat, lng/lon, label, mode) also accepted by the task spec. */
const FlatParticipant = z
  .object({
    id: z.string().max(64).optional(),
    name: z.string().max(80).optional(),
    lat,
    lon: lon.optional(),
    lng: lon.optional(),
    label: z.string().max(200).optional(),
    mode: ModeSchema,
  })
  .refine((l) => l.lon !== undefined || l.lng !== undefined, { message: "lon (or lng) is required" })
  .transform((l) => ({ id: l.id, name: l.name, mode: l.mode, location: { lat: l.lat, lon: (l.lon ?? l.lng)!, label: l.label, precision: undefined } }));

export const AnyParticipantInput = z.union([ParticipantInputSchema, FlatParticipant]);

const isoDate = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), "departureTime must be an ISO 8601 date-time")
  .nullable()
  .optional();

export const CreateSessionSchema = z.object({
  title: z.string().max(120).nullable().optional(),
  departureTime: isoDate,
  objective: ObjectiveSchema.optional(),
  participants: z.array(AnyParticipantInput).max(8).optional().default([]),
  participant: AnyParticipantInput.optional(),
});

const LocationPatch = z
  .object({
    lat: lat.optional(),
    lon: lon.optional(),
    lng: lon.optional(),
    label: z.string().max(200).optional(),
    precision: z.enum(["exact", "postcode", "neighbourhood"]).optional(),
  })
  .optional();

export const ParticipantPatchSchema = z.union([
  z.object({ op: z.literal("add"), participant: AnyParticipantInput }),
  z.object({
    op: z.literal("update"),
    id: z.string().min(1),
    editToken: z.string().optional(),
    hostToken: z.string().optional(),
    patch: z.object({ name: z.string().max(80).optional(), location: LocationPatch, mode: ModeSchema.optional() }),
  }),
  z.object({ op: z.literal("remove"), id: z.string().min(1), editToken: z.string().optional(), hostToken: z.string().optional() }),
  // Flat "add or update" shape from the task spec
  z
    .object({
      id: z.string().optional(),
      name: z.string().max(80).optional(),
      lat,
      lon: lon.optional(),
      lng: lon.optional(),
      label: z.string().max(200).optional(),
      mode: ModeSchema,
      editToken: z.string().optional(),
    })
    .refine((l) => l.lon !== undefined || l.lng !== undefined, { message: "lon (or lng) is required" }),
]);

export const PatchSessionSchema = z.object({
  objective: ObjectiveSchema.optional(),
  departureTime: isoDate,
  title: z.string().max(120).nullable().optional(),
  status: z.enum(["planning", "confirmed"]).optional(),
  confirmedVenueId: z.string().max(120).nullable().optional(),
});

export const VoteSchema = z.object({
  candidateId: z.string().min(1).max(120).optional(),
  venueId: z.string().min(1).max(120).optional(),
  participantId: z.string().max(64).optional(),
  voterId: z.string().max(64).optional(),
  vote: z.boolean().optional(),
});

export const LockSchema = z.object({
  candidateId: z.string().min(1).max(120).nullable().optional(),
  venueId: z.string().min(1).max(120).nullable().optional(),
  hostToken: z.string().optional(),
  unlock: z.boolean().optional(),
});

const csvCategories = z
  .union([z.array(CategorySchema), z.string()])
  .optional()
  .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : (v.split(",").map((s) => s.trim()).filter(Boolean) as z.infer<typeof CategorySchema>[])));

export const SolveSchema = z.object({
  participants: z.array(AnyParticipantInput).min(2, "At least 2 participants are required").max(8, "At most 8 participants are supported"),
  objective: ObjectiveSchema.optional(),
  preset: ObjectiveSchema.optional(),
  departureTime: isoDate,
  includeVenues: z.boolean().optional(),
  includeIsochrones: z.boolean().optional(),
  categories: csvCategories,
  maxResults: z.coerce.number().int().min(1).max(10).optional(),
  maxMinutesPerPerson: z.coerce.number().positive().max(300).optional(),
});

export const GeocodeQuerySchema = z.object({
  q: z.string().max(200),
  limit: z.coerce.number().int().min(1).max(10).optional().default(6),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

export const VenuesQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  radius: z.coerce.number().min(50).max(5000).optional().default(800),
  categories: csvCategories,
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  slug: z.string().optional(),
  candidateId: z.string().optional(),
});
