/**
 * The handler table: one entry per method the manifest declares, by the method's name.
 *
 * A handler says what one method looks like and does the work; `register` adds the account selector, the doors, the
 * permission assertions and the answer checks. The provider is the only layer that talks to Granola.
 */
import {
  createAccountTelemetry,
  type AccountProfile,
  type AccountStatus,
  type DynamicAccountsManager,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest, Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { HandlerTable } from "@we-the-rebel-alliance/plugin-contract/register"
import { accountsAddHandler, accountsHandler, accountsRemoveHandler } from "./accounts.ts"
import { eventsListHandler } from "./events-list.ts"
import { exportMarkdownHandler, planExportMarkdownHandler } from "./export-markdown.ts"
import { commitFolderAddHandler, planFolderAddHandler } from "./folder-add.ts"
import { commitFolderCreateHandler, planFolderCreateHandler } from "./folder-create.ts"
import { commitFolderRemoveHandler, planFolderRemoveHandler } from "./folder-remove.ts"
import { commitNoteCreateHandler, planNoteCreateHandler } from "./note-create.ts"
import { commitNotesUpdateHandler, planNotesUpdateHandler } from "./notes-update.ts"
import { probeHandler } from "./probe.ts"
import { statusHandler } from "./status.ts"
import { commitSummaryGenerateHandler, planSummaryGenerateHandler } from "./summary-generate.ts"
import { commitTitleUpdateHandler, planTitleUpdateHandler } from "./title-update.ts"
import type { Provider } from "../provider/client.ts"

/** The plugin state the handlers may read, built once in `setup`. */
export interface HandlerRuntime {
  /** The validated manifest, for `status`. */
  readonly manifest: Manifest
  /** The installed package name, which a page states. */
  readonly packageName: string
  /** The package version, which `status` reports. */
  readonly version: string
  /** The OpenCode release the plugin runs on. */
  readonly hostVersion: string
  /** The accounts the options declare, in their order. */
  readonly accounts: readonly AccountProfile[]
  /** Live reader for merged static and dynamic accounts; falls back to `accounts` when omitted. */
  readonly getAccounts?: (() => readonly AccountProfile[]) | undefined
  /** Runtime dynamic account controls backing `accounts_add` and `accounts_remove`. */
  readonly dynamicAccounts?: Pick<DynamicAccountsManager, "add" | "remove"> | undefined
  /** Optional hook notified whenever `status` computes fresh account statuses (e.g. quiet skill surface). */
  readonly onStatuses?: ((statuses: readonly AccountStatus[]) => void | Promise<void>) | undefined
  /** What registering the accounts could not do, for `status`. */
  readonly accountProblems: readonly string[]
  /** The export folder, absolute and expanded. */
  readonly exportDirectory: string
  readonly provider: Provider
  /** Credential-bound persisted owner fallback for `status` right after restart. */
  readonly readPersistedOwner?: ((alias: string) => Promise<Owner | undefined>) | undefined
  /** The clock a page's `asOf` is stamped with; tests pass a fixed one. */
  readonly clock: () => number
}

/** The active accounts for this runtime: live dynamic accounts when wired, else static `accounts`. */
export function runtimeAccounts(runtime: HandlerRuntime): readonly AccountProfile[] {
  return runtime.getAccounts?.() ?? runtime.accounts
}

/** Every method's handler. The account recorder lives as long as the table, so it sees every status read. */
export function handlersFor(runtime: HandlerRuntime): HandlerTable {
  const accountEvents = createAccountTelemetry(runtime.manifest, { version: runtime.version })
  return {
    status: statusHandler(runtime, accountEvents),
    accounts_list: accountsHandler(runtime),
    accounts_add: accountsAddHandler(runtime),
    accounts_remove: accountsRemoveHandler(runtime),
    probe: probeHandler(runtime),
    events_list: eventsListHandler(runtime),
    plan_export_markdown: planExportMarkdownHandler(runtime),
    export_markdown: exportMarkdownHandler(runtime),
    plan_notes_update: planNotesUpdateHandler(runtime),
    commit_notes_update: commitNotesUpdateHandler(runtime),
    plan_note_create: planNoteCreateHandler(runtime),
    commit_note_create: commitNoteCreateHandler(runtime),
    plan_title_update: planTitleUpdateHandler(runtime),
    commit_title_update: commitTitleUpdateHandler(runtime),
    plan_summary_generate: planSummaryGenerateHandler(runtime),
    commit_summary_generate: commitSummaryGenerateHandler(runtime),
    plan_folder_create: planFolderCreateHandler(runtime),
    commit_folder_create: commitFolderCreateHandler(runtime),
    plan_folder_add: planFolderAddHandler(runtime),
    commit_folder_add: commitFolderAddHandler(runtime),
    plan_folder_remove: planFolderRemoveHandler(runtime),
    commit_folder_remove: commitFolderRemoveHandler(runtime),
  }
}
