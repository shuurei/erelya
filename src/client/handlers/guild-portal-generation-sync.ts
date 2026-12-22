import { In } from 'typeorm'

import { GuildPortal, PortalRank, PortalType } from '@/database/entities/guild-portals.entity'
import { GuildPortalService } from '@/database/services/guild-portal.service'
import { GuildService } from '@/database/services/guild.service'

const MAX_PORTALS = 5;

const MIN_GENERATION_INTERVAL = 30 * 60 * 1000;
const MAX_GENERATION_INTERVAL = 1 * 60 * 60 * 1000;

const RANK_CONFIG = {
    [PortalRank.E]: {
        chance: 25,
        baseDuration: 30,
        durationVariation: 0.2,
        rewardMultiplier: 0.6
    },
    [PortalRank.D]: {
        chance: 30,
        baseDuration: 45,
        durationVariation: 0.2,
        rewardMultiplier: 0.8
    },
    [PortalRank.C]: {
        chance: 14,
        baseDuration: 60,
        durationVariation: 0.2,
        rewardMultiplier: 1.5
    },
    [PortalRank.B]: {
        chance: 12,
        baseDuration: 75,
        durationVariation: 0.2,
        rewardMultiplier: 2
    },
    [PortalRank.A]: {
        chance: 7,
        baseDuration: 120,
        durationVariation: 0.2,
        rewardMultiplier: 3
    },
    [PortalRank.S]: {
        chance: 2.5,
        baseDuration: 240,
        durationVariation: 0.2,
        rewardMultiplier: 5
    },
    [PortalRank.N]: {
        chance: 0.5,
        baseDuration: 1440,
        durationVariation: 0.2,
        rewardMultiplier: 8
    },
} satisfies Record<PortalRank, {
    chance: number;
    baseDuration: number;
    durationVariation: number;
    rewardMultiplier: number;
}>

const RANK_REWARDS = {
    [PortalRank.E]: {
        xp: 1250,
        coins: 7500
    },
    [PortalRank.D]: {
        xp: 1500,
        coins: 10000
    },
    [PortalRank.C]: {
        xp: 3000,
        coins: 12500
    },
    [PortalRank.B]: {
        xp: 5000,
        coins: 17500
    },
    [PortalRank.A]: {
        xp: 7500,
        coins: 25000
    },
    [PortalRank.S]: {
        xp: 10000,
        coins: 50000
    },
    [PortalRank.N]: {
        xp: 12500,
        coins: 75000
    },
} satisfies Record<PortalRank, {
    xp: number;
    coins: number;
}>

export const generatePortalRank = (): PortalRank => {
    const roll = Math.random() * 100;
    let cumulative = 0;

    for (const rank of Object.values(PortalRank)) {
        cumulative += RANK_CONFIG[rank].chance;

        if (roll < cumulative) {
            return rank;
        }
    }

    return PortalRank.E
}

export const generatePortalDuration = (rank: PortalRank): number => {
    const config = RANK_CONFIG[rank];
    const variation = config.durationVariation;

    const minDuration = config.baseDuration * (1 - variation);
    const maxDuration = config.baseDuration * (1 + variation);

    return Math.floor(minDuration + Math.random() * (maxDuration - minDuration + 1));
}


export const getPortalRewards = (portal: GuildPortal, expectedDuration: number, isSpecial = false) => {
    if (!Number.isFinite(expectedDuration) || expectedDuration < 0) {
        throw new RangeError('expectedDuration must be postive number or null');
    }

    const config = RANK_CONFIG[portal.rank];
    const baseRewards = RANK_REWARDS[portal.rank];

    const durationMultiplier = expectedDuration / config.baseDuration;
    const specialBonus = portal.type === PortalType.SNOW ? 3 : isSpecial ? 1.5 : 1;

    return {
        xpReward: Math.floor((baseRewards.xp * config.rewardMultiplier * durationMultiplier) * specialBonus),
        coinReward: Math.floor((baseRewards.coins * config.rewardMultiplier * durationMultiplier) * specialBonus)
    }
}

const generatePortalStats = (rank: PortalRank) => {
    const now = new Date();
    const isEvening = now.getHours() >= 20;

    const chance = isEvening ? 0.4 : 0.25;
    const isStatsHidden = Math.random() < chance;

    if (rank === PortalRank.N || rank === PortalRank.S || rank === PortalRank.A) {
        return {
            hasCoinReward: true,
            hasXpReward: true,
            isStatsHidden
        }
    }

    const roll = Math.random();
    if (roll < 0.25) {
        return {
            hasCoinReward: true,
            hasXpReward: false,
            isStatsHidden
        }
    }

    if (roll < 0.5) {
        return {
            hasCoinReward: false,
            hasXpReward: true,
            isStatsHidden
        }
    }

    return {
        hasCoinReward: true,
        hasXpReward: true,
        isStatsHidden
    }
}

const getRandomGenerationInterval = () => {
    return Math.floor(Math.random() * (MAX_GENERATION_INTERVAL - MIN_GENERATION_INTERVAL + 1)) + MIN_GENERATION_INTERVAL;
}

const generatePortal = (guildId: string) => {
    const rank = generatePortalRank();
    const duration = generatePortalDuration(rank);
    const stats = generatePortalStats(rank);

    return GuildPortalService.create(guildId, {
        rank,
        duration,
        ...stats
    });
}

const generatePortals = async (guildId: string) => {
    const portals = await GuildPortalService.findByGuild({ guildId })

    const activePortals = portals.filter((portal) =>
        !portal.isCompleted &&
        !portal.isExpired &&
        !portal.userId
    );

    const remaining = MAX_PORTALS - activePortals.length;
    if (remaining <= 0) {
        return activePortals;
    }

    const amount = Math.min(Math.floor(Math.random() * 5) + 2, remaining);
    const newPortals = await Promise.all(Array.from({ length: amount }, () => generatePortal(guildId)));

    await GuildService.setNextPortalGenerationAt(guildId, new Date(Date.now() + getRandomGenerationInterval()));

    return [...activePortals, ...newPortals];
}

export async function handleGuildPortalGeneration(guildId: string) {
    const guild = await GuildService.findOrCreate(guildId);
    const portals = await GuildPortalService.findByGuild({ guildId });

    const expiredPortals = portals.filter(portal => portal.isExpired);

    if (expiredPortals.length > 0) {
        await GuildPortalService.repo.delete({ id: In(expiredPortals.map(({ id }) => id)) });
    }

    const activePortals = portals.filter((portal) =>
        !portal.isCompleted &&
        !portal.isExpired &&
        !portal.userId
    );

    if (activePortals.length >= MAX_PORTALS) {
        return activePortals;
    }

    if (guild.nextPortalGenerationAt && guild.nextPortalGenerationAt > new Date()) {
        return activePortals;
    }

    return generatePortals(guildId);
}