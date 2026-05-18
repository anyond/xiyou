/** 技能分类（modifier 筛选 / UI，不单独决定施法逻辑） */
export type FightSkillType = 'basic' | 'damage' | 'move' | 'defense' | 'ultimate' | 'transform';

export type FightSkillTargeting =
    | { shape: 'forward'; forwardPx: number }
    | { shape: 'around'; radiusPx: number };

export type FightSkillResource = {
    mpCost: number;
    mpGainOnComplete: number;
    cooldownSec: number;
};

export type FightSkillTiming = {
    castDurationSec: number;
    recoverySec: number;
};

export type FightSkillEffect =
    | { type: 'damage'; atkMul: number }
    | { type: 'move'; distancePx: number; speedMul: number; pushEnemies: boolean }
    | { type: 'cc_stun'; durationSec: number };

export type FightSkillTimelineEntry = {
    atSec: number;
    effect: FightSkillEffect;
};

/** JSON / 内存中的基础技能（未乘急速、未合并装备） */
export type FightSkillDef = {
    id: string;
    skillType: FightSkillType;
    visualKey: string;
    resource: FightSkillResource;
    timing: FightSkillTiming;
    targeting: FightSkillTargeting;
    timeline: FightSkillTimelineEntry[];
};

/** 开招前 resolve 后的技能（已合并 modifier + 急速） */
export type ResolvedFightSkill = {
    id: string;
    skillType: FightSkillType;
    visualKey: string;
    mpCost: number;
    mpGainOnComplete: number;
    cooldownSec: number;
    castDurationSec: number;
    recoverySec: number;
    totalLockSec: number;
    targeting: FightSkillTargeting;
    timeline: FightSkillTimelineEntry[];
};

export type FightSkillDefJson = {
    id: string;
    skillType?: string;
    visualKey?: string;
    resource?: Partial<FightSkillResource>;
    timing?: Partial<FightSkillTiming>;
    targeting?: { shape?: string; forwardPx?: number; radiusPx?: number };
    timeline?: { atSec?: number; effect?: Record<string, unknown> }[];
};
