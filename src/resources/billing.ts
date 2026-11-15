import { HttpClient } from '../http-client'
import { withOperationAliases } from '../operations-aliases'
import {
  SubscriptionSummary,
  UpdateSubscriptionInput,
  CreateCheckoutSessionInput,
  CreateCheckoutSessionResult,
  CreateCustomerPortalSessionResult,
  OverageStatus,
  GrantOverageConsentInput,
  GrantOverageConsentResult,
} from '../types'

export class BillingResource {
  constructor(private readonly client: HttpClient) {}

  async getSubscription(): Promise<SubscriptionSummary> {
    return this.client.get('/v1/admin/billing/subscription')
  }

  async updateSubscription(input: UpdateSubscriptionInput): Promise<SubscriptionSummary> {
    return this.client.patch('/v1/admin/billing/subscription', input)
  }

  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<CreateCheckoutSessionResult> {
    return this.client.post('/v1/admin/billing/checkout', input)
  }

  async createCustomerPortalSession(): Promise<CreateCustomerPortalSessionResult> {
    return this.client.post('/v1/admin/billing/portal', {})
  }

  /** Overage meter. `*Operations` fields are always filled (from `*Checks` on older servers). */
  async getOverageStatus(): Promise<OverageStatus> {
    return withOperationAliases(await this.client.get<OverageStatus>('/v1/admin/billing/overage-status'))
  }

  async grantOverageConsent(input?: GrantOverageConsentInput): Promise<GrantOverageConsentResult> {
    return withOperationAliases(
      await this.client.post<GrantOverageConsentResult>('/v1/admin/billing/grant-overage-consent', input ?? {})
    )
  }
}
