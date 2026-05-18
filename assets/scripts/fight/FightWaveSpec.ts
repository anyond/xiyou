import { FightMobTier } from './FightStatTables';

/** 由导演传给舞台的单次刷怪请求 */
export type FightSpawnRequest = {
    prefabKey: string;
    archetypeId?: string;
    level: number;
    tier: FightMobTier;
    xOffset?: number;
    /** 覆盖预制体 `FightMobRuntime.baseDisplayName`；不写则用预制体基础名，仍空则用代码兜底表 */
    displayName?: string;
};

/** 单条刷怪池条目：按 weight 有放回抽取 */
export type WavePoolEntryJson = {
    prefabKey: string;
    weight: number;
    archetypeId?: string;
};

// --- 副本：逐波配置 ---

export type WaveSpecJson = {
    mobLevel?: number;
    countMin: number;
    countMax: number;
    pool: WavePoolEntryJson[];
    tierWeights?: Partial<Record<'Normal' | 'Elite' | 'Champion', number>>;
    nextWaveGapSec?: number;
};

export type ResolvedWaveSpec = {
    mobLevel: number | null;
    countMin: number;
    countMax: number;
    pool: { prefabKey: string; archetypeId: string; weight: number }[];
    tierWeights: Partial<Record<'Normal' | 'Elite' | 'Champion', number>>;
    nextWaveGapSec: number;
};

export type ResolvedDungeonEncounter = {
    mode: 'dungeon';
    firstWaveSpawnDelaySec: number | null;
    loopWaves: boolean;
    waves: ResolvedWaveSpec[];
};

// --- 荡妖：规则驱动，每波随机 ---

/** 怪等级 = clamp(主角等级 + [offsetMin,offsetMax], minMonsterLevel) */
export type MobLevelRuleJson = {
    offsetMin?: number;
    offsetMax?: number;
    minMonsterLevel?: number;
};

export type TierByHeroLevelJson = {
    /** 主角等级 ≤ 此值时，本波每只怪强制 Normal（不出现精英/勇士） */
    allNormalMaxHeroLevel?: number;
    /** 与 allNormalMaxHeroLevel+1 到 rampEndHeroLevel 线性插值精英/勇士占比 */
    rampEndHeroLevel?: number;
    eliteWeightAtEnd?: number;
    championWeightAtEnd?: number;
};

export type DangyaoSpawnRulesJson = {
    countMin: number;
    countMax: number;
    pool: WavePoolEntryJson[];
};

export type ResolvedMobLevelRule = {
    offsetMin: number;
    offsetMax: number;
    minMonsterLevel: number;
};

export type ResolvedTierByHeroLevel = {
    allNormalMaxHeroLevel: number;
    rampEndHeroLevel: number;
    eliteWeightAtEnd: number;
    championWeightAtEnd: number;
};

export type ResolvedDangyaoSpawnRules = {
    countMin: number;
    countMax: number;
    pool: { prefabKey: string; archetypeId: string; weight: number }[];
};

/** 荡妖分区：每 20 级一档，可配不同背景 key、怪池、怪等级钳制与解锁等级 */
export type ResolvedDangyaoZone = {
    id: string;
    displayName: string;
    zoneIndex: number;
    /** 主角 ≥ 此等级才可选该荡妖区（手动或自动） */
    unlockMinPlayerLevel: number;
    monsterLevelClampMin: number;
    monsterLevelClampMax: number;
    /** 换底图/卷轴资源时由舞台消费，如 textures 路径键或 bundle 内资源名 */
    backgroundKey: string;
    spawn: ResolvedDangyaoSpawnRules;
    /** 未配置则用全局 tierByHeroLevel */
    tierByHeroLevel?: ResolvedTierByHeroLevel;
};

export type ResolvedDangyaoEncounter = {
    mode: 'dangyao';
    firstWaveSpawnDelaySec: number | null;
    /** 清波后固定间隔再刷下一波（每波内容均按规则随机） */
    nextWaveGapSec: number;
    /** 怪等级 = clamp(主角等级+偏移, min) 再 clamp 到当前区 monsterLevelClamp* */
    mobLevel: ResolvedMobLevelRule;
    /** 全局档位；分区可覆盖 */
    tierByHeroLevel: ResolvedTierByHeroLevel;
    /** 至少 1 区；旧版仅 spawn 时会合成单区 */
    zones: ResolvedDangyaoZone[];
    /** true：未指定 preferred 时按主角等级选区（每 20 级对应 zoneIndex） */
    autoSelectZoneByPlayerLevel: boolean;
};

export type ResolvedEncounter = ResolvedDungeonEncounter | ResolvedDangyaoEncounter;

const TIER_NAME_TO_ENUM: Record<string, FightMobTier> = {
    Normal: FightMobTier.Normal,
    Elite: FightMobTier.Elite,
    Champion: FightMobTier.Champion,
};

function parsePool(poolRaw: unknown): ResolvedDangyaoSpawnRules['pool'] | null {
    if (!Array.isArray(poolRaw) || poolRaw.length === 0) return null;
    const pool: ResolvedDangyaoSpawnRules['pool'] = [];
    for (const e of poolRaw) {
        if (!e || typeof e !== 'object') continue;
        const er = e as Record<string, unknown>;
        const prefabKey = typeof er.prefabKey === 'string' ? er.prefabKey : '';
        if (!prefabKey) continue;
        const weight = typeof er.weight === 'number' && er.weight > 0 ? er.weight : 1;
        const archetypeId =
            typeof er.archetypeId === 'string' && er.archetypeId.length > 0 ? er.archetypeId : prefabKey;
        pool.push({ prefabKey, archetypeId, weight });
    }
    return pool.length ? pool : null;
}

function parseOneWaveSpec(wr: Record<string, unknown>): ResolvedWaveSpec | null {
    const poolRaw = wr.pool;
    const pool = parsePool(poolRaw);
    if (!pool) return null;
    const countMin = typeof wr.countMin === 'number' ? Math.max(0, Math.floor(wr.countMin)) : 1;
    const countMax = typeof wr.countMax === 'number' ? Math.max(countMin, Math.floor(wr.countMax)) : countMin;
    const nextWaveGapSec =
        typeof wr.nextWaveGapSec === 'number' && wr.nextWaveGapSec >= 0 ? wr.nextWaveGapSec : 0;
    const mobLevel =
        typeof wr.mobLevel === 'number' && wr.mobLevel >= 1 ? Math.floor(wr.mobLevel) : null;
    const tierWeights =
        wr.tierWeights && typeof wr.tierWeights === 'object'
            ? (wr.tierWeights as Partial<Record<'Normal' | 'Elite' | 'Champion', number>>)
            : {};
    return { mobLevel, countMin, countMax, pool, tierWeights, nextWaveGapSec };
}

function parseDungeonEncounter(o: Record<string, unknown>): ResolvedDungeonEncounter | null {
    const wavesRaw = o.waves;
    if (!Array.isArray(wavesRaw) || wavesRaw.length === 0) return null;
    const waves: ResolvedWaveSpec[] = [];
    for (const w of wavesRaw) {
        if (!w || typeof w !== 'object') continue;
        const one = parseOneWaveSpec(w as Record<string, unknown>);
        if (one) waves.push(one);
    }
    if (waves.length === 0) return null;
    const firstWaveSpawnDelaySec =
        typeof o.firstWaveSpawnDelaySec === 'number' && o.firstWaveSpawnDelaySec >= 0
            ? o.firstWaveSpawnDelaySec
            : null;
    const loopWaves = typeof o.loopWaves === 'boolean' ? o.loopWaves : true;
    return { mode: 'dungeon', firstWaveSpawnDelaySec, loopWaves, waves };
}

function parseMobLevelRule(o: Record<string, unknown>): ResolvedMobLevelRule {
    const mlRaw = o.mobLevel;
    let mobLevel: ResolvedMobLevelRule = { offsetMin: -3, offsetMax: 3, minMonsterLevel: 1 };
    if (mlRaw && typeof mlRaw === 'object') {
        const ml = mlRaw as Record<string, unknown>;
        const offsetMin = typeof ml.offsetMin === 'number' ? Math.floor(ml.offsetMin) : -3;
        const offsetMax = typeof ml.offsetMax === 'number' ? Math.floor(ml.offsetMax) : 3;
        const minMonsterLevel =
            typeof ml.minMonsterLevel === 'number' && ml.minMonsterLevel >= 1
                ? Math.floor(ml.minMonsterLevel)
                : 1;
        mobLevel = {
            offsetMin: Math.min(offsetMin, offsetMax),
            offsetMax: Math.max(offsetMin, offsetMax),
            minMonsterLevel,
        };
    }
    return mobLevel;
}

function parseTierByHeroLevelBlock(raw: unknown, defaults: ResolvedTierByHeroLevel): ResolvedTierByHeroLevel {
    if (!raw || typeof raw !== 'object') return defaults;
    const t = raw as Record<string, unknown>;
    const tierByHeroLevel: ResolvedTierByHeroLevel = {
        allNormalMaxHeroLevel:
            typeof t.allNormalMaxHeroLevel === 'number' && t.allNormalMaxHeroLevel >= 0
                ? Math.floor(t.allNormalMaxHeroLevel)
                : defaults.allNormalMaxHeroLevel,
        rampEndHeroLevel:
            typeof t.rampEndHeroLevel === 'number' && t.rampEndHeroLevel >= 1
                ? Math.floor(t.rampEndHeroLevel)
                : defaults.rampEndHeroLevel,
        eliteWeightAtEnd:
            typeof t.eliteWeightAtEnd === 'number' && t.eliteWeightAtEnd >= 0
                ? t.eliteWeightAtEnd
                : defaults.eliteWeightAtEnd,
        championWeightAtEnd:
            typeof t.championWeightAtEnd === 'number' && t.championWeightAtEnd >= 0
                ? t.championWeightAtEnd
                : defaults.championWeightAtEnd,
    };
    const rampStart = tierByHeroLevel.allNormalMaxHeroLevel + 1;
    if (tierByHeroLevel.rampEndHeroLevel < rampStart) {
        tierByHeroLevel.rampEndHeroLevel = rampStart;
    }
    return tierByHeroLevel;
}

function parseSpawnBlock(sp: Record<string, unknown>): ResolvedDangyaoSpawnRules | null {
    const pool = parsePool(sp.pool);
    if (!pool) return null;
    const countMin = typeof sp.countMin === 'number' ? Math.max(0, Math.floor(sp.countMin)) : 1;
    const countMax = typeof sp.countMax === 'number' ? Math.max(countMin, Math.floor(sp.countMax)) : countMin;
    return { countMin, countMax, pool };
}

function parseDangyaoZoneEntry(z: Record<string, unknown>, globalTier: ResolvedTierByHeroLevel): ResolvedDangyaoZone | null {
    const id = typeof z.id === 'string' && z.id.length > 0 ? z.id : '';
    if (!id) return null;
    const zoneIndex =
        typeof z.zoneIndex === 'number' && z.zoneIndex >= 1 ? Math.floor(z.zoneIndex) : 1;
    const displayName = typeof z.displayName === 'string' && z.displayName.length > 0 ? z.displayName : id;
    const unlockMinPlayerLevel =
        typeof z.unlockMinPlayerLevel === 'number' && z.unlockMinPlayerLevel >= 1
            ? Math.floor(z.unlockMinPlayerLevel)
            : 1;
    let cmin = typeof z.monsterLevelClampMin === 'number' ? Math.floor(z.monsterLevelClampMin) : 1;
    let cmax = typeof z.monsterLevelClampMax === 'number' ? Math.floor(z.monsterLevelClampMax) : cmin;
    if (cmax < cmin) [cmin, cmax] = [cmax, cmin];
    const backgroundKey = typeof z.backgroundKey === 'string' ? z.backgroundKey : '';
    const spawnRaw = z.spawn;
    if (!spawnRaw || typeof spawnRaw !== 'object') return null;
    const spawn = parseSpawnBlock(spawnRaw as Record<string, unknown>);
    if (!spawn) return null;
    let tierByHeroLevel: ResolvedTierByHeroLevel | undefined;
    if (z.tierByHeroLevel && typeof z.tierByHeroLevel === 'object') {
        tierByHeroLevel = parseTierByHeroLevelBlock(z.tierByHeroLevel, globalTier);
    }
    return {
        id,
        displayName,
        zoneIndex,
        unlockMinPlayerLevel,
        monsterLevelClampMin: Math.max(1, cmin),
        monsterLevelClampMax: Math.max(1, cmax),
        backgroundKey,
        spawn,
        tierByHeroLevel,
    };
}

function parseDangyaoEncounter(o: Record<string, unknown>): ResolvedDangyaoEncounter | null {
    const defaultTier: ResolvedTierByHeroLevel = {
        allNormalMaxHeroLevel: 1,
        rampEndHeroLevel: 40,
        eliteWeightAtEnd: 0.35,
        championWeightAtEnd: 0.12,
    };
    const tierByHeroLevel = parseTierByHeroLevelBlock(o.tierByHeroLevel, defaultTier);
    const mobLevel = parseMobLevelRule(o);

    const firstWaveSpawnDelaySec =
        typeof o.firstWaveSpawnDelaySec === 'number' && o.firstWaveSpawnDelaySec >= 0
            ? o.firstWaveSpawnDelaySec
            : null;
    const nextWaveGapSec =
        typeof o.nextWaveGapSec === 'number' && o.nextWaveGapSec >= 0 ? o.nextWaveGapSec : 1;
    const autoSelectZoneByPlayerLevel =
        typeof o.autoSelectZoneByPlayerLevel === 'boolean' ? o.autoSelectZoneByPlayerLevel : true;

    const zonesRaw = o.zones;
    if (Array.isArray(zonesRaw) && zonesRaw.length > 0) {
        const zones: ResolvedDangyaoZone[] = [];
        for (const raw of zonesRaw) {
            if (!raw || typeof raw !== 'object') continue;
            const z = parseDangyaoZoneEntry(raw as Record<string, unknown>, tierByHeroLevel);
            if (z) zones.push(z);
        }
        zones.sort((a, b) => a.zoneIndex - b.zoneIndex);
        if (zones.length === 0) return null;
        return {
            mode: 'dangyao',
            firstWaveSpawnDelaySec,
            nextWaveGapSec,
            mobLevel,
            tierByHeroLevel,
            zones,
            autoSelectZoneByPlayerLevel,
        };
    }

    const spawnRaw = o.spawn;
    if (!spawnRaw || typeof spawnRaw !== 'object') return null;
    const spawn = parseSpawnBlock(spawnRaw as Record<string, unknown>);
    if (!spawn) return null;

    const synthetic: ResolvedDangyaoZone = {
        id: 'default',
        displayName: '默认',
        zoneIndex: 1,
        unlockMinPlayerLevel: 1,
        monsterLevelClampMin: 1,
        monsterLevelClampMax: 999,
        backgroundKey: typeof o.backgroundKey === 'string' ? o.backgroundKey : '',
        spawn,
    };

    return {
        mode: 'dangyao',
        firstWaveSpawnDelaySec,
        nextWaveGapSec,
        mobLevel,
        tierByHeroLevel,
        zones: [synthetic],
        autoSelectZoneByPlayerLevel,
    };
}

/**
 * 解析 encounter JSON。
 * - `mode: "dangyao"`：`zones[]` 为五区（或任意多区）配置；全局 `mobLevel`/`tierByHeroLevel` + 区内钳制与怪池；
 *   仍兼容仅根级 `spawn` 的旧文件（会合成单区）。
 * - `mode: "dungeon"` 或 **无 mode 但有 waves[]**（旧文件）：逐波固定/随机池。
 */
export function parseEncounterJson(raw: unknown): ResolvedEncounter | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const mode = typeof o.mode === 'string' ? o.mode.toLowerCase() : '';

    if (mode === 'dangyao') {
        return parseDangyaoEncounter(o);
    }
    if (mode === 'dungeon') {
        return parseDungeonEncounter(o);
    }
    // 兼容旧版：只有 waves、无 mode
    if (Array.isArray(o.waves) && o.waves.length > 0) {
        return parseDungeonEncounter(o);
    }
    return null;
}

/** @deprecated 使用 parseEncounterJson */
export function parseDangyaoEncounterJson(raw: unknown): ResolvedEncounter | null {
    return parseEncounterJson(raw);
}

export function randomIntInclusive(min: number, max: number): number {
    const a = Math.min(min, max);
    const b = Math.max(min, max);
    return a + Math.floor(Math.random() * (b - a + 1));
}

export function weightedPickIndex(weights: number[]): number {
    let total = 0;
    for (const w of weights) total += Math.max(0, w);
    if (total <= 0) return 0;
    let r = Math.random() * total;
    for (let i = 0; i < weights.length; i++) {
        r -= Math.max(0, weights[i]);
        if (r <= 0) return i;
    }
    return weights.length - 1;
}

export function rollTierFromWeights(tw: Partial<Record<'Normal' | 'Elite' | 'Champion', number>>): FightMobTier {
    const keys: ('Normal' | 'Elite' | 'Champion')[] = ['Normal', 'Elite', 'Champion'];
    const weights = keys.map((k) => (typeof tw[k] === 'number' ? Math.max(0, tw[k]!) : 0));
    const sum = weights.reduce((a, b) => a + b, 0);
    if (sum <= 0.001) return FightMobTier.Normal;
    const idx = weightedPickIndex(weights);
    return TIER_NAME_TO_ENUM[keys[idx]] ?? FightMobTier.Normal;
}

/**
 * 荡妖：主角等级越低越偏普通；≤ allNormalMaxHeroLevel 时强制全 Normal。
 * 之后按 (heroLevel - rampStart) / (rampEnd - rampStart) 线性增加精英/勇士期望占比。
 */
export function rollTierFromHeroLevel(rules: ResolvedTierByHeroLevel, heroLevel: number): FightMobTier {
    const hl = Math.max(1, Math.floor(heroLevel));
    if (hl <= rules.allNormalMaxHeroLevel) {
        return FightMobTier.Normal;
    }
    const rampStart = rules.allNormalMaxHeroLevel + 1;
    const rampEnd = rules.rampEndHeroLevel;
    const denom = Math.max(1, rampEnd - rampStart);
    const t = Math.max(0, Math.min(1, (hl - rampStart) / denom));
    let elite = t * rules.eliteWeightAtEnd;
    let champion = t * rules.championWeightAtEnd;
    if (elite + champion > 0.95) {
        const s = elite + champion;
        elite = (elite / s) * 0.95;
        champion = (champion / s) * 0.95;
    }
    const normal = Math.max(0, 1 - elite - champion);
    const tw: Partial<Record<'Normal' | 'Elite' | 'Champion', number>> = {
        Normal: normal,
        Elite: elite,
        Champion: champion,
    };
    return rollTierFromWeights(tw);
}

export function rollMobLevelForDangyao(heroLevel: number, rule: ResolvedMobLevelRule): number {
    const h = Math.max(1, Math.floor(heroLevel));
    const off = randomIntInclusive(rule.offsetMin, rule.offsetMax);
    return Math.max(rule.minMonsterLevel, h + off);
}

/** 先按全局 mobLevel 规则随机，再钳到当前荡妖分区的等级区间 */
export function rollDangyaoMobLevelForZone(
    heroLevel: number,
    rule: ResolvedMobLevelRule,
    zone: ResolvedDangyaoZone,
): number {
    const raw = rollMobLevelForDangyao(heroLevel, rule);
    return Math.min(zone.monsterLevelClampMax, Math.max(zone.monsterLevelClampMin, raw));
}

/**
 * 选当前荡妖分区：优先 preferred（须已解锁）。
 * auto 时：先找 `monsterLevelClampMin~Max` 含主角等级的已解锁区；若无则回退按 zoneIndex≈⌈Lv/20⌉；再否则最高已解锁区。
 */
export function pickDangyaoZone(
    zones: ResolvedDangyaoZone[],
    heroLevel: number,
    preferredZoneId: string | null | undefined,
    autoSelect: boolean,
): ResolvedDangyaoZone | null {
    if (!zones.length) return null;
    const sorted = [...zones].sort((a, b) => a.zoneIndex - b.zoneIndex);
    const hl = Math.max(1, Math.floor(heroLevel));
    const unlocked = (z: ResolvedDangyaoZone) => hl >= z.unlockMinPlayerLevel;

    if (preferredZoneId && typeof preferredZoneId === 'string' && preferredZoneId.length > 0) {
        const pref = sorted.find((x) => x.id === preferredZoneId && unlocked(x));
        if (pref) return pref;
    }

    if (autoSelect) {
        const byLevelBand = sorted.find(
            (x) => hl >= x.monsterLevelClampMin && hl <= x.monsterLevelClampMax && unlocked(x),
        );
        if (byLevelBand) return byLevelBand;
        const maxIdx = sorted.length > 0 ? sorted[sorted.length - 1].zoneIndex : 1;
        const tierIdx = Math.min(maxIdx, Math.max(1, Math.floor((hl - 1) / 20) + 1));
        const byIndex = sorted.find((x) => x.zoneIndex === tierIdx && unlocked(x));
        if (byIndex) return byIndex;
        const fallback = [...sorted].reverse().find(unlocked);
        if (fallback) return fallback;
    }

    return sorted.find(unlocked) ?? sorted[0] ?? null;
}
