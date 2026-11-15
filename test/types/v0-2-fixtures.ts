// R3: object literals typed against the 0.2.x response shapes must still compile on 0.3.x.
import type { OverageStatus, GrantOverageConsentResult, DashboardStats } from '../../dist/index'

export const overage: OverageStatus = {
  tier: 'growth',
  tierName: 'Growth',
  includedChecks: 1,
  currentMonthChecks: 1,
  overageChecks: 0,
  overageRatePerMillion: 5,
  estimatedOverageCharge: 0,
  isPaused: false,
  consentCount: 0,
  nextPauseAtPercent: 150,
  nextPauseAtChecks: 2,
  isHardPause: false,
}

export const consent: GrantOverageConsentResult = {
  resumed: true,
  tier: 'growth',
  consentCount: 1,
  nextPauseAtPercent: 200,
  nextPauseAtChecks: 3,
}

export const org: NonNullable<DashboardStats['organization']> = {
  tier: 'growth',
  tierName: 'Growth',
  monthlyLimit: 1,
  currentMonthCount: 0,
  percentUsed: 0,
  includedChecks: 1,
}
