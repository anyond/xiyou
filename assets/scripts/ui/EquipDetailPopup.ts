import { _decorator, Button, Component, Label, Node, Widget } from 'cc';
import { FightHeroSkillModifierProvider } from '../fight/FightHeroSkillModifiers';
const { ccclass, property } = _decorator;

/**
 * 挂在 `Canvas/EquipDetailLayer`：全屏 Mask（点空白关）、Panel、TitleLabel。
 * 初始显隐由场景里 `EquipDetailLayer.active` 控制，勿在 onLoad 末尾对根节点再设 `active = false`（易与首次 show 冲突）。
 * 打开时短暂关掉遮罩 Button，避免同一次点击立刻触发 hide。
 */
@ccclass('EquipDetailPopup')
export class EquipDetailPopup extends Component {
    @property({ tooltip: '若为空，则自动查找子节点 EquipDetailMask' })
    maskNode: Node | null = null;

    @property({ tooltip: '若为空，则自动查找子节点 EquipDetailPanel' })
    panelNode: Node | null = null;

    @property({ tooltip: '若为空，则在 EquipDetailPanel 下查找 TitleLabel' })
    titleLabelNode: Node | null = null;

    private _titleLabel: Label | null = null;
    private _maskBtn: Button | null = null;
    private _maskTouchNode: Node | null = null;
    private _maskInteractableBeforeOpen = true;

    private readonly _restoreMaskInteractable = () => {
        if (this._maskBtn?.isValid) {
            this._maskBtn.interactable = this._maskInteractableBeforeOpen;
        }
    };

    /** 约定名为 EquipDetailLayer 的祖先；脚本挂在子节点时仍应对根设 active。 */
    private getLayerRoot(): Node {
        let n: Node | null = this.node;
        while (n) {
            if (n.name === 'EquipDetailLayer') return n;
            n = n.parent;
        }
        return this.node;
    }

    onLoad() {
        const root = this.getLayerRoot();
        this.maskNode ??= root.getChildByName('EquipDetailMask');
        this.panelNode ??= root.getChildByName('EquipDetailPanel');
        const panel = this.panelNode;
        if (!panel) {
            console.warn('[EquipDetail] 未找到 EquipDetailPanel');
            return;
        }
        this.titleLabelNode ??= panel.getChildByName('TitleLabel');
        this._titleLabel = this.titleLabelNode?.getComponent(Label) ?? null;

        const mask = this.maskNode;
        if (mask) {
            this._maskBtn = mask.getComponent(Button);
            if (this._maskBtn) {
                if (!this._maskBtn.target) this._maskBtn.target = this._maskBtn.node;
                this._maskBtn.node.on(Button.EventType.CLICK, this.hide, this);
            } else {
                this._maskTouchNode = mask;
                mask.on(Node.EventType.TOUCH_END, this.hide, this);
            }
        }
    }

    onDestroy() {
        this.unschedule(this._restoreMaskInteractable);
        if (this._maskBtn?.isValid) {
            this._maskBtn.node.off(Button.EventType.CLICK, this.hide, this);
        }
        if (this._maskTouchNode?.isValid) {
            this._maskTouchNode.off(Node.EventType.TOUCH_END, this.hide, this);
        }
    }

    show(slotId: string, title: string) {
        if (this._titleLabel) {
            this._titleLabel.string = title;
        }

        if (this._maskBtn) {
            this._maskInteractableBeforeOpen = this._maskBtn.interactable;
            this._maskBtn.interactable = false;
        }

        const root = this.getLayerRoot();
        const parent = root.parent;
        if (parent?.isValid) {
            root.setSiblingIndex(parent.children.length - 1);
        }
        root.active = true;
        root.getComponent(Widget)?.updateAlignment();
        this.maskNode?.getComponent(Widget)?.updateAlignment();
        this.panelNode?.getComponent(Widget)?.updateAlignment();

        this.unschedule(this._restoreMaskInteractable);
        this.scheduleOnce(this._restoreMaskInteractable, 0);

        console.log(`[EquipDetail] 打开详情 slotId=${slotId} title=${title}`);
    }

    hide() {
        this.unschedule(this._restoreMaskInteractable);
        if (this._maskBtn?.isValid) {
            this._maskBtn.interactable = this._maskInteractableBeforeOpen;
        }
        this.getLayerRoot().active = false;
        FightHeroSkillModifierProvider.invalidate();
        console.log('[EquipDetail] 关闭详情');
    }

    /** 装备实际变更后调用（关闭详情前/后均可），刷新后续技能 resolve。 */
    static notifyLoadoutChanged() {
        FightHeroSkillModifierProvider.invalidate();
    }
}
