import { _decorator, Color, Component, Graphics, Label, Mask, Node, UITransform, Vec3 } from 'cc';

const { ccclass, property } = _decorator;

const CLIP_NODE = 'CooldownClip';
const SWEEP_NODE = 'CooldownSweep';
const TIME_NODE = 'CooldownTime';

/**
 * 技能格冷却：矩形裁剪内的时钟扫掠（不超出图标）；技能 CD 显示居中秒数，GCD 不显示数字。
 */
@ccclass('FightSkillCooldownOverlay')
export class FightSkillCooldownOverlay extends Component {
    @property({ tooltip: '技能专属 CD 居中秒数字号' })
    fontSize = 40;

    @property({ tooltip: '扫掠遮罩不透明度 0~255' })
    sweepAlpha = 140;

    private _clip: Node | null = null;
    private _sweep: Graphics | null = null;
    private _label: Label | null = null;

    onLoad() {
        this.ensureNodes();
    }

    /**
     * @param showSeconds 为 false 时仅扫掠（用于 GCD）
     */
    setCooldown(remainSec: number, totalSec: number, showSeconds = true) {
        if (remainSec <= 1e-4 || totalSec <= 1e-4) {
            this.clearCooldown();
            return;
        }
        this.ensureNodes();
        this.syncLayoutSize();

        this._clip!.active = true;

        if (showSeconds) {
            this._label!.node.active = true;
            const ceilSec = Math.max(1, Math.ceil(remainSec - 1e-4));
            this._label!.string = String(ceilSec);
        } else {
            this._label!.string = '';
            this._label!.node.active = false;
        }

        const progress = Math.min(1, Math.max(0, remainSec / totalSec));
        this.drawSweep(progress);
    }

    clearCooldown() {
        if (this._clip) this._clip.active = false;
        if (this._sweep) this._sweep.clear();
        if (this._label) {
            this._label.string = '';
            this._label.node.active = false;
        }
    }

    private drawSweep(progress: number) {
        const g = this._sweep;
        if (!g) return;
        g.clear();
        if (progress <= 1e-4) return;

        const ui = this._clip?.getComponent(UITransform);
        const w = ui?.contentSize.width ?? 150;
        const h = ui?.contentSize.height ?? 150;
        const r = Math.hypot(w * 0.5, h * 0.5);
        const start = -Math.PI * 0.5;
        const end = start + Math.PI * 2 * progress;

        g.fillColor = new Color(0, 0, 0, this.sweepAlpha);
        g.moveTo(0, 0);
        g.arc(0, 0, r, start, end, true);
        g.lineTo(0, 0);
        g.close();
        g.fill();
    }

    private syncLayoutSize() {
        const parentUi = this.node.getComponent(UITransform);
        if (!parentUi) return;
        const w = parentUi.contentSize.width;
        const h = parentUi.contentSize.height;

        const clipUi = this._clip?.getComponent(UITransform);
        if (clipUi) clipUi.setContentSize(w, h);

        const labelUi = this._label?.node.getComponent(UITransform);
        if (labelUi) labelUi.setContentSize(w, h);
    }

    private ensureNodes() {
        const parentUi = this.node.getComponent(UITransform);
        const sizeW = parentUi?.contentSize.width ?? 150;
        const sizeH = parentUi?.contentSize.height ?? 150;

        if (!this._clip) {
            let clipNd = this.node.getChildByName(CLIP_NODE);
            if (!clipNd) {
                const legacySweep = this.node.getChildByName(SWEEP_NODE);
                clipNd = new Node(CLIP_NODE);
                this.node.addChild(clipNd);
                clipNd.setPosition(Vec3.ZERO);
                const clipUi = clipNd.addComponent(UITransform);
                clipUi.setContentSize(sizeW, sizeH);
                clipUi.setAnchorPoint(0.5, 0.5);
                const mask = clipNd.addComponent(Mask);
                mask.type = Mask.Type.RECT;

                if (legacySweep && legacySweep.parent === this.node) {
                    legacySweep.setParent(clipNd);
                    legacySweep.setPosition(Vec3.ZERO);
                }
            }
            this._clip = clipNd;
        }

        if (!this._sweep) {
            let sweepNd = this._clip!.getChildByName(SWEEP_NODE);
            if (!sweepNd) {
                sweepNd = new Node(SWEEP_NODE);
                this._clip!.addChild(sweepNd);
                sweepNd.setPosition(Vec3.ZERO);
                const sweepUi = sweepNd.addComponent(UITransform);
                sweepUi.setContentSize(sizeW, sizeH);
                sweepUi.setAnchorPoint(0.5, 0.5);
                this._sweep = sweepNd.addComponent(Graphics);
            } else {
                this._sweep = sweepNd.getComponent(Graphics) ?? sweepNd.addComponent(Graphics);
            }
        }

        if (!this._label) {
            let timeNd = this.node.getChildByName(TIME_NODE);
            if (!timeNd) {
                timeNd = new Node(TIME_NODE);
                this.node.addChild(timeNd);
                timeNd.setPosition(Vec3.ZERO);
                const uit = timeNd.addComponent(UITransform);
                uit.setContentSize(sizeW, sizeH);
                uit.setAnchorPoint(0.5, 0.5);
                const label = timeNd.addComponent(Label);
                label.fontSize = this.fontSize;
                label.lineHeight = this.fontSize + 4;
                label.isSystemFontUsed = true;
                label.horizontalAlign = Label.HorizontalAlign.CENTER;
                label.verticalAlign = Label.VerticalAlign.CENTER;
                label.overflow = Label.Overflow.NONE;
                label.color = new Color(255, 255, 255, 255);
                label.enableOutline = true;
                label.outlineColor = new Color(0, 0, 0, 200);
                label.outlineWidth = 2;
                this._label = label;
            } else {
                this._label = timeNd.getComponent(Label) ?? timeNd.addComponent(Label);
            }
        }

        this.syncLayoutSize();
        if (this._label) {
            this._label.fontSize = this.fontSize;
            this._label.lineHeight = this.fontSize + 4;
            this._label.isSystemFontUsed = true;
        }
        this._clip!.active = false;
        this._label!.node.active = false;
    }
}
