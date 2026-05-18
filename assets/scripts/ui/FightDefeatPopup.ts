import { _decorator, Button, Component, director, Label, Node, Widget } from 'cc';
import { EDITOR } from 'cc/env';
import { FightBattleExit } from '../fight/FightBattleExit';
const { ccclass, property } = _decorator;

/**
 * 挂在 `Canvas/FightDefeatLayer`（与 EquipDetailLayer 同级）。
 *
 * **节点约定（名称需一致）**
 * - `FightDefeatMask`：全屏半透明 + Button（点蒙层关闭）
 * - `FightDefeatPanel`：居中面板（子节点 `Bg` / `TitleLabel` 等均可）
 * - `CloseLabel`（可选）：提示「点击关闭」，与蒙层同逻辑关闭
 *
 * 初始 `FightDefeatLayer.active = false`；运行时会再关一层，避免误开。
 */
@ccclass('FightDefeatPopup')
export class FightDefeatPopup extends Component {
    @property({ tooltip: '留空则查找子节点 FightDefeatMask' })
    maskNode: Node | null = null;

    @property({ tooltip: '留空则查找子节点 FightDefeatPanel' })
    panelNode: Node | null = null;

    @property({ tooltip: '留空则在 Panel 下查找 TitleLabel' })
    titleLabelNode: Node | null = null;

    @property({ tooltip: '留空则在 Layer 下查找 CloseLabel（可选提示文案）' })
    closeHintLabelNode: Node | null = null;

    @property({ tooltip: 'show() 未传文案时使用的默认标题' })
    defaultTitle = '战斗失败';

    private _titleLabel: Label | null = null;
    private _maskBtn: Button | null = null;
    private _maskTouchNode: Node | null = null;
    private _maskInteractableBeforeOpen = true;
    private readonly _closeHintHandlers: { node: Node; handler: () => void }[] = [];

    private readonly _restoreMaskInteractable = () => {
        if (this._maskBtn?.isValid) {
            this._maskBtn.interactable = this._maskInteractableBeforeOpen;
        }
    };

    private getLayerRoot(): Node {
        let n: Node | null = this.node;
        while (n) {
            if (n.name === 'FightDefeatLayer') return n;
            n = n.parent;
        }
        return this.node;
    }

    onLoad() {
        const root = this.getLayerRoot();
        this.maskNode ??= root.getChildByName('FightDefeatMask');
        this.panelNode ??= root.getChildByName('FightDefeatPanel');

        const panel = this.panelNode;
        if (!panel) {
            console.warn('[FightDefeat] 未找到 FightDefeatPanel');
        } else {
            this.titleLabelNode ??= panel.getChildByName('TitleLabel');
            this._titleLabel = this.titleLabelNode?.getComponent(Label) ?? null;
        }

        this.bindMaskClose(this.maskNode);

        this.closeHintLabelNode ??= root.getChildByName('CloseLabel');
        this.bindCloseHint(this.closeHintLabelNode);

        if (!EDITOR) {
            root.active = false;
        }
    }

    onDestroy() {
        this.unschedule(this._restoreMaskInteractable);
        this.unbindMaskClose();
        this.unbindCloseHints();
    }

    show(title?: string) {
        if (this._titleLabel) {
            this._titleLabel.string = title?.trim() || this.defaultTitle;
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
    }

    hide() {
        this.unschedule(this._restoreMaskInteractable);
        if (this._maskBtn?.isValid) {
            this._maskBtn.interactable = this._maskInteractableBeforeOpen;
        }
        this.getLayerRoot().active = false;
        FightBattleExit.exitToEntryAfterDefeat();
    }

    static findInScene(): FightDefeatPopup | null {
        const scene = director.getScene();
        if (!scene?.isValid) return null;
        return FightDefeatPopup.findInTree(scene);
    }

    static showDefeat(title?: string) {
        const popup = FightDefeatPopup.findInScene();
        if (!popup) {
            console.warn(
                '[FightDefeat] 未找到 FightDefeatLayer / FightDefeatPopup，请在 Canvas 下搭建失败弹层并挂脚本',
            );
            return;
        }
        popup.show(title);
    }

    private bindMaskClose(mask: Node | null) {
        this.unbindMaskClose();
        if (!mask?.isValid) {
            console.warn('[FightDefeat] 未找到 FightDefeatMask，无法点击蒙层关闭');
            return;
        }

        this._maskBtn = mask.getComponent(Button);
        if (this._maskBtn) {
            if (!this._maskBtn.target) this._maskBtn.target = this._maskBtn.node;
            this._maskBtn.node.on(Button.EventType.CLICK, this.hide, this);
            return;
        }

        this._maskTouchNode = mask;
        mask.on(Node.EventType.TOUCH_END, this.hide, this);
    }

    private unbindMaskClose() {
        if (this._maskBtn?.isValid) {
            this._maskBtn.node.off(Button.EventType.CLICK, this.hide, this);
        }
        if (this._maskTouchNode?.isValid) {
            this._maskTouchNode.off(Node.EventType.TOUCH_END, this.hide, this);
        }
        this._maskBtn = null;
        this._maskTouchNode = null;
    }

    /** 底部「点击关闭」提示：与蒙层相同，点一下关弹窗 */
    private bindCloseHint(hint: Node | null) {
        if (!hint?.isValid) return;
        const handler = () => this.hide();
        hint.on(Node.EventType.TOUCH_END, handler, this);
        this._closeHintHandlers.push({ node: hint, handler });
    }

    private unbindCloseHints() {
        for (const { node, handler } of this._closeHintHandlers) {
            if (node.isValid) node.off(Node.EventType.TOUCH_END, handler, this);
        }
        this._closeHintHandlers.length = 0;
    }

    private static findInTree(root: Node): FightDefeatPopup | null {
        const c = root.getComponent(FightDefeatPopup);
        if (c) return c;
        for (const ch of root.children) {
            const hit = FightDefeatPopup.findInTree(ch);
            if (hit) return hit;
        }
        return null;
    }
}
