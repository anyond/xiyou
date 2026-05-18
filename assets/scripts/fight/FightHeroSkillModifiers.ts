import type { FightSkillModifier } from './FightSkillModifiers';

/**
 * 主角技能 modifier 来源（装备/Buff）。换装后调用 `invalidate()`，仅影响后续新施法。
 */
export class FightHeroSkillModifierProvider {
    private static _cache: FightSkillModifier[] | null = null;

    static collect(): FightSkillModifier[] {
        if (FightHeroSkillModifierProvider._cache) {
            return FightHeroSkillModifierProvider._cache;
        }
        FightHeroSkillModifierProvider._cache = FightHeroSkillModifierProvider.buildModifiers();
        return FightHeroSkillModifierProvider._cache;
    }

    static invalidate() {
        FightHeroSkillModifierProvider._cache = null;
    }

    /** 调试用：临时注入 modifier，刷新缓存 */
    static setDebugModifiers(mods: FightSkillModifier[]) {
        FightHeroSkillModifierProvider._cache = mods;
    }

    private static buildModifiers(): FightSkillModifier[] {
        // 装备系统接入前为空；测试加段可在控制台：
        // FightHeroSkillModifierProvider.setDebugModifiers([{ op:'addTimelineEntry', ... }])
        return [];
    }
}
