import { HttpClient } from '../http-client'
import { withOperationAliases } from '../operations-aliases'
import { DashboardStats, WorkspaceUsage } from '../types'

export class DashboardResource {
  constructor(private readonly client: HttpClient) {}

  /** `organization.includedOperations` is always filled (from `includedChecks` on older servers). */
  async getStats(scopeId: string): Promise<DashboardStats> {
    const stats = await this.client.get<DashboardStats>(`/v1/admin/scope/${scopeId}/stats`)
    if (stats && typeof stats === 'object' && stats.organization) {
      return { ...stats, organization: withOperationAliases(stats.organization) }
    }
    return stats
  }

  async getWorkspaceUsage(scopeId: string): Promise<WorkspaceUsage> {
    return this.client.get(`/v1/admin/scope/${scopeId}/workspace-usage`)
  }

  async acknowledgeAnomaly(scopeId: string, anomalyId: string): Promise<{ acknowledged: boolean }> {
    return this.client.post(`/v1/admin/scope/${scopeId}/anomaly/${anomalyId}/acknowledge`, {})
  }
}
