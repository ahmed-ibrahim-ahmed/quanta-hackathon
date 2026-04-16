import type { Profile } from '@/types';

export type EffectiveTier = 'FREE' | 'PRO' | 'ELITE';

// Product decision: grant PRO-level frontend access to all merchants/admins.
// This is a UI access policy and does not alter database subscription_tier.
export const FORCE_PRO_FOR_MERCHANTS = true;

export function getEffectiveTier(user: Profile | null | undefined): EffectiveTier {
    if (!user) return 'FREE';

    if (FORCE_PRO_FOR_MERCHANTS && (user.role === 'MERCHANT' || user.role === 'ADMIN')) {
        if (user.subscription_tier === 'FREE') return 'PRO';
    }

    return user.subscription_tier;
}

export function hasAdvancedMerchantAccess(user: Profile | null | undefined): boolean {
    const tier = getEffectiveTier(user);
    return tier === 'PRO' || tier === 'ELITE';
}
