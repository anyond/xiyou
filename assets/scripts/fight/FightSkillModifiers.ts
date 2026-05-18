import type {
    FightSkillDef,
    FightSkillEffect,
    FightSkillTimelineEntry,
    FightSkillType,
} from './FightSkillDef';

export type FightSkillModifierTarget = {
    skillId?: string;
    skillType?: FightSkillType;
};

export type FightSkillModifier =
    | {
          op: 'addTimelineEntry';
          target: FightSkillModifierTarget;
          intervalAfterLastSec: number;
          castDurationAddSec: number;
          entry: { effect: FightSkillEffect };
      }
    | { op: 'mulDamageAtkMul'; target: FightSkillModifierTarget; mul: number }
    | { op: 'addCooldownSec'; target: FightSkillModifierTarget; addSec: number }
    | { op: 'addTargetingForwardPx'; target: FightSkillModifierTarget; addPx: number }
    | { op: 'addTargetingRadiusPx'; target: FightSkillModifierTarget; addPx: number }
    | { op: 'appendEffectOnDamageHit'; target: FightSkillModifierTarget; effect: FightSkillEffect };

function matchesTarget(def: FightSkillDef, target: FightSkillModifierTarget): boolean {
    if (target.skillId && target.skillId !== def.id) return false;
    if (target.skillType && target.skillType !== def.skillType) return false;
    return true;
}

function cloneEffect(e: FightSkillEffect): FightSkillEffect {
    if (e.type === 'damage') return { type: 'damage', atkMul: e.atkMul };
    if (e.type === 'move') {
        return { type: 'move', distancePx: e.distancePx, speedMul: e.speedMul, pushEnemies: e.pushEnemies };
    }
    return { type: 'cc_stun', durationSec: e.durationSec };
}

function cloneTimeline(entries: FightSkillTimelineEntry[]): FightSkillTimelineEntry[] {
    return entries.map((e) => ({ atSec: e.atSec, effect: cloneEffect(e.effect) }));
}

/** 将装备/Buff modifier 合并进基础技能（不含急速） */
export function applySkillModifiers(base: FightSkillDef, mods: FightSkillModifier[]): FightSkillDef {
    let resource = { ...base.resource };
    let timing = { ...base.timing };
    let targeting = { ...base.targeting } as FightSkillDef['targeting'];
    let timeline = cloneTimeline(base.timeline);

    for (const mod of mods) {
        if (!matchesTarget(base, mod.target)) continue;

        switch (mod.op) {
            case 'addTimelineEntry': {
                const last = timeline.length > 0 ? timeline[timeline.length - 1]!.atSec : 0;
                timeline.push({
                    atSec: last + mod.intervalAfterLastSec,
                    effect: cloneEffect(mod.entry.effect),
                });
                timing.castDurationSec += mod.castDurationAddSec;
                break;
            }
            case 'mulDamageAtkMul':
                timeline = timeline.map((e) =>
                    e.effect.type === 'damage'
                        ? { atSec: e.atSec, effect: { type: 'damage', atkMul: e.effect.atkMul * mod.mul } }
                        : e,
                );
                break;
            case 'addCooldownSec':
                resource.cooldownSec = Math.max(0, resource.cooldownSec + mod.addSec);
                break;
            case 'addTargetingForwardPx':
                if (targeting.shape === 'forward') {
                    targeting = { shape: 'forward', forwardPx: targeting.forwardPx + mod.addPx };
                }
                break;
            case 'addTargetingRadiusPx':
                if (targeting.shape === 'around') {
                    targeting = { shape: 'around', radiusPx: targeting.radiusPx + mod.addPx };
                }
                break;
            case 'appendEffectOnDamageHit':
                timeline = timeline.flatMap((e) => {
                    if (e.effect.type !== 'damage') return [e];
                    return [e, { atSec: e.atSec, effect: cloneEffect(mod.effect) }];
                });
                break;
            default:
                break;
        }
    }

    timeline.sort((a, b) => a.atSec - b.atSec);

    return {
        ...base,
        resource,
        timing,
        targeting,
        timeline,
    };
}
