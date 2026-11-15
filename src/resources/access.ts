import { HttpClient, RequestOptions, RetryPolicy } from '../http-client'
import {
  AccessCheckInput,
  AccessCheckResult,
  HasAccessInput,
  HasAccessResult,
  ListPermissionsInput,
  ListPermissionsResult,
  ListRolesInput,
  ListRolesResult,
  SelfAccessCheckInput,
  SelfAccessCheckResult,
  SimulateAccessInput,
  SimulateAccessResult,
  ReceiptIssueInput,
  ReceiptIssueResult,
  ReceiptVerifyInput,
  ReceiptVerifyResult,
} from '../types'

/** Default per-attempt timeout for access checks, in ms. */
export const DEFAULT_ACCESS_TIMEOUT_MS = 5_000
/** Default retries for access checks. Timeouts are never retried (access checks are metered). */
export const DEFAULT_ACCESS_RETRIES = 1
/** Access calls never wait longer than this for one retry; a larger `Retry-After` fails the call at once. */
export const ACCESS_MAX_RETRY_DELAY_MS = 2_000
/** Access calls stop retrying once the summed retry waits would exceed this (default worst case ≈ 2 × 5 s + 2 s). */
export const ACCESS_MAX_TOTAL_RETRY_DELAY_MS = 3_000

const ACCESS_RETRY_POLICY: Partial<RetryPolicy> = {
  maxDelayMs: ACCESS_MAX_RETRY_DELAY_MS,
  maxTotalDelayMs: ACCESS_MAX_TOTAL_RETRY_DELAY_MS,
}

export interface AccessResourceDefaults {
  timeoutMs?: number
  retries?: number
}

/** Per-call options for `client.access.*`. */
export type AccessRequestOptions = Pick<RequestOptions, 'signal' | 'retry' | 'timeoutMs' | 'retries'>

export class AccessResource {
  private readonly defaults: Required<AccessResourceDefaults>

  constructor(
    private readonly client: HttpClient,
    defaults?: AccessResourceDefaults
  ) {
    this.defaults = {
      timeoutMs: defaults?.timeoutMs ?? DEFAULT_ACCESS_TIMEOUT_MS,
      retries: defaults?.retries ?? DEFAULT_ACCESS_RETRIES,
    }
  }

  private opts(opts?: AccessRequestOptions): RequestOptions {
    return {
      ...opts,
      timeoutMs: opts?.timeoutMs ?? this.defaults.timeoutMs,
      retries: opts?.retries ?? this.defaults.retries,
    }
  }

  private post<T>(path: string, input: unknown, opts?: AccessRequestOptions): Promise<T> {
    return this.client.postWithMeta<T>(path, input, this.opts(opts), ACCESS_RETRY_POLICY).then((r) => r.body)
  }

  async hasAccess(input: HasAccessInput, opts?: AccessRequestOptions): Promise<HasAccessResult> {
    return this.post('/v1/access/check', input, opts)
  }

  /** M2M self-check: evaluates the authenticated API key's own permissions. */
  async hasAccessSelf(input: SelfAccessCheckInput, opts?: AccessRequestOptions): Promise<SelfAccessCheckResult> {
    return this.post('/v1/access/check-self', input, opts)
  }

  async hasAccessBulk(input: AccessCheckInput[], opts?: AccessRequestOptions): Promise<AccessCheckResult[]> {
    return this.post('/v1/access/check-bulk', input, opts)
  }

  async listPermissions(input: ListPermissionsInput, opts?: AccessRequestOptions): Promise<ListPermissionsResult> {
    return this.post('/v1/access/list-permissions', input, opts)
  }

  async listRoles(input: ListRolesInput, opts?: AccessRequestOptions): Promise<ListRolesResult> {
    return this.post('/v1/access/list-roles', input, opts)
  }

  async simulate(input: SimulateAccessInput, opts?: AccessRequestOptions): Promise<SimulateAccessResult> {
    return this.post('/v1/access/simulate', input, opts)
  }

  async issueReceipt(input: ReceiptIssueInput, opts?: AccessRequestOptions): Promise<ReceiptIssueResult> {
    return this.post('/v1/access/receipt', input, opts)
  }

  async verifyReceipt(input: ReceiptVerifyInput, opts?: AccessRequestOptions): Promise<ReceiptVerifyResult> {
    return this.post('/v1/access/receipt/verify', input, opts)
  }
}
