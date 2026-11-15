import { isRateLimited } from '../errors'
import { HttpClient, RequestOptions } from '../http-client'
import { PermissionItem, CreatePermissionInput, UpdatePermissionInput, PaginatedResult, ImportResult, BulkCreateResult } from '../types'

export class PermissionsResource {
  constructor(private readonly client: HttpClient) {}

  async create(scopeId: string, input: Omit<CreatePermissionInput, 'scopeId'>): Promise<PermissionItem> {
    return this.client.post(`/v1/scope/${scopeId}/permission`, { ...input, scopeId })
  }

  /** Create 1–100 permissions in one request (not retried on 5xx: it is not idempotent). The API takes a bare array; `scopeId` is added to each item. */
  async bulkCreate(
    scopeId: string,
    inputs: Array<Omit<CreatePermissionInput, 'scopeId'>>
  ): Promise<BulkCreateResult> {
    // Not idempotent (the server writes items without a transaction): only 429 rate limits are retried.
    const res = await this.client.postWithMeta<BulkCreateResult>(
      `/v1/scope/${scopeId}/permission/bulk`,
      inputs.map((i) => ({ ...i, scopeId })),
      undefined,
      { shouldRetry: isRateLimited }
    )
    return res.body
  }

  async list(
    scopeId: string,
    options?: { limit?: number; nextToken?: string },
    opts?: RequestOptions
  ): Promise<PaginatedResult<PermissionItem>> {
    const params = new URLSearchParams()
    if (options?.limit !== undefined) params.set('limit', String(options.limit))
    if (options?.nextToken) params.set('nextToken', options.nextToken)
    const query = params.toString()

    return this.client.get(`/v1/scope/${scopeId}/permission${query ? `?${query}` : ''}`, opts)
  }

  async getById(scopeId: string, permissionId: string): Promise<PermissionItem> {
    return this.client.get(`/v1/scope/${scopeId}/permission/${permissionId}`)
  }

  async update(scopeId: string, permissionId: string, input: UpdatePermissionInput): Promise<PermissionItem> {
    return this.client.patch(`/v1/scope/${scopeId}/permission/${permissionId}`, input)
  }

  async delete(scopeId: string, permissionId: string): Promise<void> {
    return this.client.delete(`/v1/scope/${scopeId}/permission/${permissionId}`)
  }

  async bulkDelete(scopeId: string, ids: string[]): Promise<{ deleted: number }> {
    return this.client.delete(`/v1/scope/${scopeId}/permission/bulk`, { ids })
  }

  async importCsv(scopeId: string, csvContent: string): Promise<ImportResult> {
    return this.client.post(`/v1/scope/${scopeId}/permission/import-csv`, { csv: csvContent })
  }
}
