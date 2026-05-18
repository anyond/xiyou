import type { FightSkillDef, ResolvedFightSkill } from './FightSkillDef';
import { applySkillModifiers, type FightSkillModifier } from './FightSkillModifiers';

export function hasteTimeScale(hastePercent: number): number {
    const h = Math.max(0, hastePercent);
    return 1 + h / 100;
}

function scaleSec(sec: number, hasteMul: number): number {
    if (sec <= 0) return 0;
    return sec / hasteMul;
}

/** 基础技能 + modifier → 再乘急速，得到开招用 ResolvedFightSkill */
export function resolveFightSkill(
    base: FightSkillDef,
    modifiers: FightSkillModifier[],
    hastePercent: number,
): ResolvedFightSkill {
    const merged = applySkillModifiers(base, modifiers);
    const hasteMul = hasteTimeScale(hastePercent);

    const castDurationSec = scaleSec(merged.timing.castDurationSec, hasteMul);
    const recoverySec = scaleSec(merged.timing.recoverySec, hasteMul);
    const timeline = merged.timeline.map((e) => ({
        atSec: scaleSec(e.atSec, hasteMul),
        effect:
            e.effect.type === 'damage'
                ? { type: 'damage' as const, atkMul: e.effect.atkMul }
                : e.effect.type === 'move'
                  ? {
                        type: 'move' as const,
                        distancePx: e.effect.distancePx,
                        speedMul: e.effect.speedMul,
                        pushEnemies: e.effect.pushEnemies,
                    }
                  : { type: 'cc_stun' as const, durationSec: e.effect.durationSec },
    }));

    return {
        id: merged.id,
        skillType: merged.skillType,
        visualKey: merged.visualKey,
        mpCost: merged.resource.mpCost,
        mpGainOnComplete: merged.resource.mpGainOnComplete,
        cooldownSec: scaleSec(merged.resource.cooldownSec, hasteMul),
        castDurationSec,
        recoverySec,
        totalLockSec: castDurationSec + recoverySec,
        targeting: merged.targeting,
        timeline,
    };
}
