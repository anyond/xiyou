import { director, Node } from 'cc';
import { BottomNavBar } from '../ui/BottomNavBar';
import { FightBattleEntryContext } from './FightBattleEntryContext';

/**
 * 战败 / 放弃战斗后回到入口 UI（非战斗中的待机跑道）。
 */
export class FightBattleExit {
    static exitToEntryAfterDefeat() {
        const nav = FightBattleExit.findBottomNavBar();
        if (!nav) {
            console.warn('[FightBattleExit] 未找到 BottomNavBar，无法回到战斗入口');
            return;
        }
        nav.exitFightToEntryAfterDefeat(FightBattleEntryContext.entryPageName);
    }

    private static findBottomNavBar(): BottomNavBar | null {
        const scene = director.getScene();
        if (!scene?.isValid) return null;
        return FightBattleExit.findInTree(scene);
    }

    private static findInTree(root: Node): BottomNavBar | null {
        const c = root.getComponent(BottomNavBar);
        if (c) return c;
        for (const ch of root.children) {
            const hit = FightBattleExit.findInTree(ch);
            if (hit) return hit;
        }
        return null;
    }
}
