/**
 * `accounts_list`, `accounts_add` and `accounts_remove`: listing static and dynamic Granola account aliases, and
 * adding or removing dynamic Way B aliases at runtime without editing `opencode.json` or restarting the plugin.
 */
import {
  ACCOUNTS_ADD_SCHEMA,
  ACCOUNTS_REMOVE_SCHEMA,
  type DynamicAccountAddInput,
  type DynamicAccountErrorCode,
  type DynamicAccountRemoveInput,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError, TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { runtimeAccounts, type HandlerRuntime } from "./index.ts"
import { EMPTY, refuseInput } from "./shared.ts"

/** Strict answer schema for `accounts_list`. */
export const ACCOUNTS_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          server: { type: "string", minLength: 1 },
          integrationID: { type: "string", minLength: 1 },
          credentialID: { type: "string", minLength: 1 },
          label: { type: "string", minLength: 1 },
          email: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "server", "active"],
        additionalProperties: false,
      },
    },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
}

/** Strict answer schema for `accounts_add`. */
export const ACCOUNTS_ADD_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    addedAt: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    ownerId: { type: "string", minLength: 1 },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "addedAt", "problems"],
  additionalProperties: false,
}

/** Strict answer schema for `accounts_remove`. */
export const ACCOUNTS_REMOVE_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    removed: { type: "boolean", const: true },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "removed", "problems"],
  additionalProperties: false,
}

function throwDynamicError(error: { readonly code: DynamicAccountErrorCode; readonly what: string; readonly next: string }): never {
  switch (error.code) {
    case "ACCOUNT_UNKNOWN":
      throw new SourceError({ code: "ACCOUNT_UNKNOWN", what: error.what, next: error.next })
    case "UNSUPPORTED":
      throw new SourceError({ code: "UNAVAILABLE", what: error.what, next: error.next })
    case "ACCOUNT_DUPLICATE":
    case "ACCOUNT_STATIC":
    case "ACCOUNT_INVALID":
      throw new SourceError({ code: "INPUT_INVALID", what: error.what, next: error.next })
  }
}

/** `accounts_list`: list every configured alias with its non-secret identity/label and active state. */
export function accountsHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description: "List every configured Granola account alias with its server, non-secret owner label, active sign-in state and optional IDs. Reads no meeting. Takes no input.",
    input: EMPTY,
    output: ACCOUNTS_SCHEMA,
    async run(input) {
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        refuseInput(["input must be an object"])
      }
      const extra = Object.keys(input)
      if (extra.length > 0) {
        refuseInput([`accounts_list takes no input fields; remove ${extra.join(", ")}`])
      }
      const accounts = await Promise.all(runtimeAccounts(runtime).map((profile) => runtime.provider.accountInfo(profile.alias)))
      return { accounts, trust: TRUST }
    },
  }
}

/** `accounts_add`: persist and register a dynamic Granola account alias at runtime. */
export function accountsAddHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description: "Add a dynamic Granola account alias at runtime, register its MCP server and reload without restarting the plugin. Optional input: alias, profile, label, ownerId.",
    input: ACCOUNTS_ADD_SCHEMA,
    output: ACCOUNTS_ADD_OUTPUT_SCHEMA,
    async run(input) {
      if (runtime.dynamicAccounts === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic account management is unavailable in this runtime",
          next: "Configure static accounts in options.accounts or restart the plugin host.",
        })
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        refuseInput(["input must be an object"])
      }
      const result = await runtime.dynamicAccounts.add(input as DynamicAccountAddInput)
      if (!result.ok) throwDynamicError(result)
      const value = result.value
      return {
        alias: value.alias,
        name: value.name,
        addedAt: value.addedAt,
        ...(value.label === undefined ? {} : { label: value.label }),
        ...(value.ownerId === undefined ? {} : { ownerId: value.ownerId }),
        problems: [...value.problems],
      }
    },
  }
}

/** `accounts_remove`: remove a dynamic Granola account alias at runtime without disturbing sibling accounts. */
export function accountsRemoveHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description: "Remove a dynamic Granola account alias at runtime and unregister its MCP server without affecting other accounts. Static options.accounts aliases cannot be removed here. Input: alias.",
    input: ACCOUNTS_REMOVE_SCHEMA,
    output: ACCOUNTS_REMOVE_OUTPUT_SCHEMA,
    async run(input) {
      if (runtime.dynamicAccounts === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic account management is unavailable in this runtime",
          next: "Remove static accounts from options.accounts or restart the plugin host.",
        })
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        refuseInput(["input must be an object"])
      }
      const result = await runtime.dynamicAccounts.remove(input as unknown as DynamicAccountRemoveInput)
      if (!result.ok) throwDynamicError(result)
      const value = result.value
      return {
        alias: value.alias,
        name: value.name,
        removed: value.removed,
        problems: [...value.problems],
      }
    },
  }
}
