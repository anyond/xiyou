import { Node } from 'cc';
import { FightMobSkills } from './FightMobSkills';

/**
 * 预制体未挂 `FightMobSkills` 时由 `FightStageController` 调用，避免舞台脚本直接依赖小怪技能类造成循环引用。
 */
export function attachDefaultFightMobSkillsIfMissing(n: Node, prefabKey: string) {
    if (n.getComponent(FightMobSkills)) return;
    const ms = n.addComponent(FightMobSkills);
    if (prefabKey === 'ranged') {
        ms.skillIdSlot1 = 'mob_ranged_basic_001';
        ms.skillIdSlot2 = 'mob_ranged_damage_001';
    } else {
        ms.skillIdSlot1 = 'mob_melee_basic_001';
        ms.skillIdSlot2 = 'mob_melee_damage_001';
    }
}
