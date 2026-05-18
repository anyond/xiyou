import { _decorator, Component, Node, Sprite, SpriteFrame } from 'cc';
import { FightMobSkills } from './FightMobSkills';

const { ccclass, property } = _decorator;

/**
 * 挂在小怪根节点：`FightMobRuntime` 在 HP 归零时调用 `applyDeath()`。
 * 请在 Inspector 指定 `dieSpriteFrame`（如 m_001_die）；`visualNode` 留空则查找子节点 `Visual`。
 */
@ccclass('FightMobDeathPresentation')
export class FightMobDeathPresentation extends Component {
    @property({ type: Node, tooltip: '显示贴图的节点；留空则用子节点 Visual 或根节点 Sprite' })
    visualNode: Node | null = null;

    @property({ type: SpriteFrame, tooltip: '死亡 SpriteFrame（必填，否则仅停 AI/血条）' })
    dieSpriteFrame: SpriteFrame | null = null;

    private _applied = false;

    applyDeath() {
        if (this._applied) return;
        this._applied = true;

        const visual = this.resolveVisualNode();
        const sp = visual?.getComponent(Sprite);
        if (sp && this.dieSpriteFrame) {
            sp.spriteFrame = this.dieSpriteFrame;
        }

        const skills = this.node.getComponent(FightMobSkills);
        if (skills) skills.enabled = false;

        const hpBar = this.node.getChildByName('HpBar');
        if (hpBar?.isValid) hpBar.active = false;
    }

    private resolveVisualNode(): Node | null {
        if (this.visualNode?.isValid) return this.visualNode;
        const visual = this.node.getChildByName('Visual');
        if (visual?.isValid) return visual;
        if (this.node.getComponent(Sprite)) return this.node;
        return null;
    }
}
