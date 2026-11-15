/**
 * The billable unit was renamed from "checks" to "operations". Older servers send only the `*Checks`
 * meter fields; newer ones send both. These helpers fill each `*Operations` field from its `*Checks`
 * twin when the server did not send it (a server-sent value always wins).
 *
 * Only the billing-meter fields are aliased. Dashboard `usage.checks*` and workspace-usage `checks*`
 * count access decisions, not operations, and keep their names.
 */

const METER_ALIASES: Array<[checks: string, operations: string]> = [
  ['includedChecks', 'includedOperations'],
  ['currentMonthChecks', 'currentMonthOperations'],
  ['overageChecks', 'overageOperations'],
  ['nextPauseAtChecks', 'nextPauseAtOperations'],
]

/** Returns a copy of `value` with every `*Operations` meter alias filled. Non-objects pass through. */
export function withOperationAliases<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  const source = value as Record<string, unknown>
  const out: Record<string, unknown> = { ...source }
  for (const [checks, operations] of METER_ALIASES) {
    if (out[operations] === undefined && source[checks] !== undefined) {
      out[operations] = source[checks]
    }
  }
  return out as T
}
