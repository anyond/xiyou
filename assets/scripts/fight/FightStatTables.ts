/**
 * 战斗数值：最终 ≈ 基础 × L(level) × T(tier)。
 * 技能：统一 `skills[]` 表，见 `FightSkillDef` / `resolveFightSkill`。
 */
import type { FightSkillDef, FightSkillDefJson, FightSkillEffect, FightSkillType } from './FightSkillDef';

export type { FightSkillDef, FightSkillDefJson } from './FightSkillDef';

/** 小怪档位（与荡妖加层、词条等衔接） */
export enum FightMobTier {
    Normal = 0,
    Elite = 1,
    Champion = 2,
}

const TIER_NAMES: Record<FightMobTier, 'Normal' | 'Elite' | 'Champion'> = {
    [FightMobTier.Normal]: 'Normal',
    [FightMobTier.Elite]: 'Elite',
    [FightMobTier.Champion]: 'Champion',
};

const SKILL_TYPES: FightSkillType[] = ['basic', 'damage', 'move', 'defense', 'ultimate', 'transform'];

export type FightCombatRules = {
    globalSkillCooldownSec: number;
    rangeOrigin: 'heroCenter';
    damageNumbersShowFullExpected: boolean;
    heroMoveSpeedPxPerSec: number;
};

export type FightCombatConfigJson = {
    version?: number;
    combatRules?: Partial<FightCombatRules>;
    globalSkillCooldownSec?: number;
    levelMul?: {
        type?: string;
        base?: number;
        incrementPerLevel?: number;
    };
    tierMul?: Partial<Record<'Normal' | 'Elite' | 'Champion', number>>;
    mobArchetypes?: Record<string, { baseMaxHp?: number; baseAtk?: number }>;
    heroBase?: { baseMaxHp?: number; baseAtk?: number };
    heroBattle?: { maxMp?: number; initialMp?: number; baseHastePercent?: number };
    skills?: FightSkillDefJson[];
};

type MobArchetypeRow = { baseMaxHp: number; baseAtk: number };

let _levelLinear = { base: 1, incrementPerLevel: 0.06 };
const _defaultTier: [FightMobTier, number][] = [
    [FightMobTier.Normal, 1],
    [FightMobTier.Elite, 1.8],
    [FightMobTier.Champion, 3],
];
let _tierMul = new Map<FightMobTier, number>(_defaultTier);
let _mobArchetypes: Record<string, MobArchetypeRow> = {
    melee: { baseMaxHp: 100, baseAtk: 10 },
    ranged: { baseMaxHp: 80, baseAtk: 12 },
};
let _heroBase: { baseMaxHp?: number; baseAtk?: number } | undefined;

let _heroBattle = { maxMp: 100, initialMp: 0, baseHastePercent: 0 };
let _combatRules: FightCombatRules = {
    globalSkillCooldownSec: 1,
    rangeOrigin: 'heroCenter',
    damageNumbersShowFullExpected: true,
    heroMoveSpeedPxPerSec: 200,
};

const _skills = new Map<string, FightSkillDef>();

function parseSkillType(raw: unknown): FightSkillType {
    if (typeof raw === 'string' && (SKILL_TYPES as string[]).includes(raw)) {
        return raw as FightSkillType;
    }
    return 'basic';
}

function parseEffect(raw: Record<string, unknown> | undefined): FightSkillEffect | null {
    if (!raw || typeof raw.type !== 'string') return null;
    if (raw.type === 'damage') {
        const atkMul = typeof raw.atkMul === 'number' && raw.atkMul >= 0 ? raw.atkMul : 1;
        return { type: 'damage', atkMul };
    }
    if (raw.type === 'move') {
        return {
            type: 'move',
            distancePx: typeof raw.distancePx === 'number' ? raw.distancePx : 0,
            speedMul: typeof raw.speedMul === 'number' && raw.speedMul > 0 ? raw.speedMul : 1,
            pushEnemies: raw.pushEnemies === true,
        };
    }
    if (raw.type === 'cc_stun') {
        return {
            type: 'cc_stun',
            durationSec: typeof raw.durationSec === 'number' && raw.durationSec > 0 ? raw.durationSec : 1,
        };
    }
    return null;
}

function normalizeSkill(row: FightSkillDefJson): FightSkillDef | null {
    if (!row || typeof row.id !== 'string' || !row.id.trim()) return null;

    const res = row.resource ?? {};
    const tim = row.timing ?? {};
    const tgt = row.targeting ?? {};
    const shape = tgt.shape === 'around' ? 'around' : 'forward';

    const targeting =
        shape === 'around'
            ? {
                  shape: 'around' as const,
                  radiusPx: typeof tgt.radiusPx === 'number' && tgt.radiusPx > 0 ? tgt.radiusPx : 50,
              }
            : {
                  shape: 'forward' as const,
                  forwardPx: typeof tgt.forwardPx === 'number' && tgt.forwardPx > 0 ? tgt.forwardPx : 50,
              };

    const timeline: FightSkillDef['timeline'] = [];
    if (Array.isArray(row.timeline)) {
        for (const ent of row.timeline) {
            if (!ent || typeof ent.atSec !== 'number' || ent.atSec < 0) continue;
            const eff = parseEffect(ent.effect as Record<string, unknown>);
            if (!eff) continue;
            timeline.push({ atSec: ent.atSec, effect: eff });
        }
    }
    timeline.sort((a, b) => a.atSec - b.atSec);

    const castDurationSec =
        typeof tim.castDurationSec === 'number' && tim.castDurationSec > 0 ? tim.castDurationSec : 0.5;
    const recoverySec = typeof tim.recoverySec === 'number' && tim.recoverySec >= 0 ? tim.recoverySec : 0;

    return {
        id: row.id.trim(),
        skillType: parseSkillType(row.skillType),
        visualKey: typeof row.visualKey === 'string' && row.visualKey.length > 0 ? row.visualKey : 'attack1',
        resource: {
            mpCost: typeof res.mpCost === 'number' && res.mpCost >= 0 ? res.mpCost : 0,
            mpGainOnComplete:
                typeof res.mpGainOnComplete === 'number' && res.mpGainOnComplete >= 0
                    ? res.mpGainOnComplete
                    : typeof (res as { mpGainOnCastComplete?: number }).mpGainOnCastComplete === 'number'
                      ? Math.max(0, (res as { mpGainOnCastComplete: number }).mpGainOnCastComplete)
                      : 0,
            cooldownSec: typeof res.cooldownSec === 'number' && res.cooldownSec >= 0 ? res.cooldownSec : 0,
        },
        timing: { castDurationSec, recoverySec },
        targeting,
        timeline,
    };
}

function mergeCombatRules(data: FightCombatConfigJson) {
    const cr = data.combatRules;
    if (typeof data.globalSkillCooldownSec === 'number' && data.globalSkillCooldownSec >= 0) {
        _combatRules.globalSkillCooldownSec = data.globalSkillCooldownSec;
    }
    if (cr && typeof cr === 'object') {
        if (typeof cr.globalSkillCooldownSec === 'number' && cr.globalSkillCooldownSec >= 0) {
            _combatRules.globalSkillCooldownSec = cr.globalSkillCooldownSec;
        }
        if (cr.rangeOrigin === 'heroCenter') {
            _combatRules.rangeOrigin = 'heroCenter';
        }
        if (typeof cr.damageNumbersShowFullExpected === 'boolean') {
            _combatRules.damageNumbersShowFullExpected = cr.damageNumbersShowFullExpected;
        }
        if (typeof cr.heroMoveSpeedPxPerSec === 'number' && cr.heroMoveSpeedPxPerSec > 0) {
            _combatRules.heroMoveSpeedPxPerSec = cr.heroMoveSpeedPxPerSec;
        }
    }
}

/** 将策划表 JSON 写入内存（可由 Loader 或单测调用） */
export function installFightCombatConfig(data: FightCombatConfigJson | null | undefined) {
    if (!data || typeof data !== 'object') return;

    const lm = data.levelMul;
    if (lm && typeof lm === 'object') {
        const base = typeof lm.base === 'number' && lm.base > 0 ? lm.base : _levelLinear.base;
        const inc =
            typeof lm.incrementPerLevel === 'number' && Number.isFinite(lm.incrementPerLevel)
                ? lm.incrementPerLevel
                : _levelLinear.incrementPerLevel;
        if (!lm.type || lm.type === 'linear') {
            _levelLinear = { base, incrementPerLevel: inc };
        }
    }

    if (data.tierMul && typeof data.tierMul === 'object') {
        const next = new Map(_tierMul);
        for (const tier of [FightMobTier.Normal, FightMobTier.Elite, FightMobTier.Champion]) {
            const key = TIER_NAMES[tier];
            const v = data.tierMul[key];
            if (typeof v === 'number' && v > 0) {
                next.set(tier, v);
            }
        }
        _tierMul = next;
    }

    if (data.mobArchetypes && typeof data.mobArchetypes === 'object') {
        const merged: Record<string, MobArchetypeRow> = { ..._mobArchetypes };
        for (const [id, row] of Object.entries(data.mobArchetypes)) {
            if (!row || typeof row !== 'object') continue;
            const hp = typeof row.baseMaxHp === 'number' ? row.baseMaxHp : merged[id]?.baseMaxHp ?? 100;
            const atk = typeof row.baseAtk === 'number' ? row.baseAtk : merged[id]?.baseAtk ?? 10;
            merged[id] = { baseMaxHp: Math.max(1, hp), baseAtk: Math.max(0, atk) };
        }
        _mobArchetypes = merged;
    }

    if (data.heroBase && typeof data.heroBase === 'object') {
        _heroBase = { ...data.heroBase };
    }

    mergeCombatRules(data);

    if (data.heroBattle && typeof data.heroBattle === 'object') {
        const hb = data.heroBattle;
        _heroBattle = {
            maxMp: typeof hb.maxMp === 'number' && hb.maxMp > 0 ? hb.maxMp : _heroBattle.maxMp,
            initialMp: typeof hb.initialMp === 'number' && hb.initialMp >= 0 ? hb.initialMp : _heroBattle.initialMp,
            baseHastePercent:
                typeof hb.baseHastePercent === 'number' && Number.isFinite(hb.baseHastePercent)
                    ? hb.baseHastePercent
                    : _heroBattle.baseHastePercent,
        };
    }

    if (Array.isArray(data.skills)) {
        _skills.clear();
        for (const row of data.skills) {
            const n = normalizeSkill(row);
            if (n) _skills.set(n.id, n);
        }
    }
}

export function fightLevelMul(level: number): number {
    const lv = Math.max(1, Math.floor(level));
    return _levelLinear.base + _levelLinear.incrementPerLevel * (lv - 1);
}

export function fightTierMul(tier: FightMobTier): number {
    return _tierMul.get(tier) ?? 1;
}

export function getMobArchetype(archetypeId: string): MobArchetypeRow | null {
    const row = _mobArchetypes[archetypeId];
    if (!row) return null;
    return { baseMaxHp: row.baseMaxHp, baseAtk: row.baseAtk };
}

export function getHeroBaseOverride(): { baseMaxHp?: number; baseAtk?: number } | undefined {
    return _heroBase;
}

export function getHeroBattleDefaults(): { maxMp: number; initialMp: number; baseHastePercent: number } {
    return { ..._heroBattle };
}

export function getCombatRules(): FightCombatRules {
    return { ..._combatRules };
}

export function getGlobalSkillCooldownSec(): number {
    return _combatRules.globalSkillCooldownSec;
}

export function getSkillDef(id: string): FightSkillDef | undefined {
    return _skills.get(id.trim());
}

export function listSkillIds(): string[] {
    return [..._skills.keys()];
}

export function listHeroSkillIds(): string[] {
    return [..._skills.keys()].filter((id) => id.startsWith('hero_'));
}

export function listMobSkillIds(): string[] {
    return [..._skills.keys()].filter((id) => id.startsWith('mob_'));
}
