import type { z } from "zod";

export type JsonSchema = Record<string, unknown>;

export interface ZodToJsonSchemaOptions {
  /** 是否在根 Schema 附带 Draft-07 $schema URI（默认 true） */
  includeSchemaUri?: boolean;
}

interface InternalZodDef {
  typeName?: string;
  description?: string;
  checks?: Array<Record<string, unknown>>;
  values?: unknown;
  value?: unknown;
  type?: z.ZodTypeAny;
  innerType?: z.ZodTypeAny;
  schema?: z.ZodTypeAny;
  valueType?: z.ZodTypeAny;
  shape?: (() => Record<string, z.ZodTypeAny>) | Record<string, z.ZodTypeAny>;
  unknownKeys?: string;
  defaultValue?: (() => unknown) | unknown;
  options?: z.ZodTypeAny[] | Map<unknown, z.ZodTypeAny>;
  minLength?: { value: number } | null;
  maxLength?: { value: number } | null;
  exactLength?: { value: number } | null;
}

function attachDescription(
  target: JsonSchema,
  description: unknown,
): JsonSchema {
  if (typeof description === "string" && description.length > 0) {
    return { ...target, description };
  }
  return target;
}

function convertZodString(def: InternalZodDef): JsonSchema {
  const result: JsonSchema = { type: "string" };
  for (const check of def.checks ?? []) {
    switch (check.kind) {
      case "min":
        if (typeof check.value === "number") {
          result.minLength =
            typeof result.minLength === "number"
              ? Math.max(result.minLength, check.value)
              : check.value;
        }
        break;
      case "max":
        if (typeof check.value === "number") {
          result.maxLength =
            typeof result.maxLength === "number"
              ? Math.min(result.maxLength, check.value)
              : check.value;
        }
        break;
      case "length":
        if (typeof check.value === "number") {
          result.minLength = check.value;
          result.maxLength = check.value;
        }
        break;
      case "url":
        result.format = "uri";
        break;
      case "email":
        result.format = "email";
        break;
      case "uuid":
        result.format = "uuid";
        break;
      case "datetime":
        result.format = "date-time";
        break;
      case "regex":
        if (check.regex instanceof RegExp) {
          result.pattern = check.regex.source;
        }
        break;
      default:
        break;
    }
  }
  return result;
}

function convertZodNumber(def: InternalZodDef): JsonSchema {
  const result: JsonSchema = { type: "number" };
  for (const check of def.checks ?? []) {
    switch (check.kind) {
      case "int":
        result.type = "integer";
        break;
      case "min":
        if (typeof check.value === "number") {
          if (check.inclusive === false) {
            result.exclusiveMinimum = check.value;
          } else {
            result.minimum = check.value;
          }
        }
        break;
      case "max":
        if (typeof check.value === "number") {
          if (check.inclusive === false) {
            result.exclusiveMaximum = check.value;
          } else {
            result.maximum = check.value;
          }
        }
        break;
      case "multipleOf":
        if (typeof check.value === "number") {
          result.multipleOf = check.value;
        }
        break;
      default:
        break;
    }
  }
  return result;
}

function convertZodNode(schema: z.ZodTypeAny): JsonSchema {
  const def = schema._def as InternalZodDef;
  const typeName = def?.typeName;
  const description = schema.description ?? def?.description;

  let converted: JsonSchema;

  switch (typeName) {
    case "ZodObject": {
      const rawShape =
        typeof def.shape === "function" ? def.shape() : (def.shape ?? {});
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];

      for (const [key, fieldSchema] of Object.entries(rawShape)) {
        properties[key] = convertZodNode(fieldSchema);
        if (!fieldSchema.isOptional()) {
          required.push(key);
        }
      }

      converted = {
        type: "object",
        properties,
        required,
      };
      if (def.unknownKeys === "strict") {
        converted.additionalProperties = false;
      } else if (def.unknownKeys === "passthrough") {
        converted.additionalProperties = true;
      }
      break;
    }

    case "ZodString":
      converted = convertZodString(def);
      break;

    case "ZodNumber":
      converted = convertZodNumber(def);
      break;

    case "ZodBoolean":
      converted = { type: "boolean" };
      break;

    case "ZodEnum":
      converted = {
        type: "string",
        enum: Array.isArray(def.values) ? [...def.values] : [],
      };
      break;

    case "ZodNativeEnum": {
      const enumMap = (def.values ?? {}) as Record<string, string | number>;
      const validKeys = Object.keys(enumMap).filter(
        (key) => typeof enumMap[String(enumMap[key])] !== "number",
      );
      converted = {
        enum: validKeys.map((key) => enumMap[key]),
      };
      break;
    }

    case "ZodArray": {
      converted = {
        type: "array",
        items: def.type ? convertZodNode(def.type) : {},
      };
      if (def.minLength) {
        converted.minItems = def.minLength.value;
      }
      if (def.maxLength) {
        converted.maxItems = def.maxLength.value;
      }
      if (def.exactLength) {
        converted.minItems = def.exactLength.value;
        converted.maxItems = def.exactLength.value;
      }
      break;
    }

    case "ZodRecord": {
      const valueType = def.valueType;
      const valueTypeName = (valueType?._def as InternalZodDef | undefined)
        ?.typeName;
      converted = {
        type: "object",
        additionalProperties:
          !valueType ||
          valueTypeName === "ZodUnknown" ||
          valueTypeName === "ZodAny"
            ? true
            : convertZodNode(valueType),
      };
      break;
    }

    case "ZodOptional":
      converted = def.innerType ? convertZodNode(def.innerType) : {};
      break;

    case "ZodDefault": {
      const inner = def.innerType ? convertZodNode(def.innerType) : {};
      const defaultVal =
        typeof def.defaultValue === "function"
          ? def.defaultValue()
          : def.defaultValue;
      converted =
        defaultVal !== undefined
          ? { ...inner, default: structuredClone(defaultVal) }
          : { ...inner };
      break;
    }

    case "ZodEffects":
      converted = def.schema ? convertZodNode(def.schema) : {};
      break;

    case "ZodNullable":
      converted = {
        anyOf: [
          def.innerType ? convertZodNode(def.innerType) : {},
          { type: "null" },
        ],
      };
      break;

    case "ZodLiteral": {
      const val = def.value;
      if (
        typeof val === "string" ||
        typeof val === "number" ||
        typeof val === "boolean"
      ) {
        converted = { type: typeof val, const: val };
      } else if (val === null) {
        converted = { type: "null", const: null };
      } else {
        converted = { const: val };
      }
      break;
    }

    case "ZodUnion":
    case "ZodDiscriminatedUnion": {
      const optionsList = Array.isArray(def.options)
        ? def.options
        : def.options instanceof Map
          ? Array.from(def.options.values())
          : [];
      converted = {
        anyOf: optionsList.map((opt) => convertZodNode(opt)),
      };
      break;
    }

    case "ZodUnknown":
    case "ZodAny":
      converted = {};
      break;

    case "ZodNull":
      converted = { type: "null" };
      break;

    case "ZodReadonly":
    case "ZodBranded":
    case "ZodCatch":
      converted = def.innerType
        ? convertZodNode(def.innerType)
        : def.type
          ? convertZodNode(def.type)
          : {};
      break;

    default:
      throw new Error(`Unsupported Zod schema type: ${String(typeName)}`);
  }

  return attachDescription(converted, description);
}

/** 格式化 Zod 校验失败信息为单行可读文本 */
export function formatZodIssues(
  issues: ReadonlyArray<{ path: Array<string | number>; message: string }>,
): string {
  return issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
}

/** 递归将 Zod v3 Schema 转换为 JSON Schema Draft-07 对象 */
export function zodToJsonSchema(
  schema: z.ZodTypeAny,
  options: ZodToJsonSchemaOptions = {},
): JsonSchema {
  const jsonSchema = convertZodNode(schema);
  if (options.includeSchemaUri === false) {
    return jsonSchema;
  }
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    ...jsonSchema,
  };
}
