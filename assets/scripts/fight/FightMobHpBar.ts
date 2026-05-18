import {
    _decorator,
    Color,
    Component,
    Graphics,
    Label,
    Node,
    resources,
    Sprite,
    SpriteFrame,
    tween,
    Tween,
    UITransform,
    UIOpacity,
    Vec3,
} from 'cc';
import { FightHpBarColors } from './FightHpBarColors';
import { hpPreviewLog, hpPreviewNodePath } from './FightHpPreviewLog';
import { FightMobTier } from './FightStatTables';
import { MOB_HPBAR_CHAMPION_SKULL, MOB_HPBAR_ELITE_SKULL } from './FightMobHpBarAssets';

const { ccclass, property } = _decorator;

/** 预制体里用于妖怪名的节点名；有则只绑定 Label、不改本地坐标（位置由预制体摆）。 */
const MOB_NAME_LABEL_NODE = 'MobNameLabel';
const MOB_TIER_ICON_NODE = 'MobHbTierIcon';
const HP_DAMAGE_GHOST = 'FightHpDamageGhost';

/**
 * 挂在小怪「HpBar」节点上（推荐；若仍在根节点也可，`resolveChromeHost` 会找 HpBar 子节点排版）。
 * 子节点 HpBg / HpFill；名称用预制体子节点 `MobNameLabel`（或 `nameLabelNode`）上的 `Label`，否则运行时创建 `MobHbTitle`（仅挂组件，坐标与排版由节点/预制体控制）。
 * 精英/勇士左侧骷髅：`MobHbTierIcon` 若已存在则复用，否则运行时创建。
 * 名称描边、字号等：请在预制体 `MobNameLabel` 的 `Label` 上设置（脚本不覆盖）。
 */
@ccclass('FightMobHpBar')
export class FightMobHpBar extends Component {
    @property({ type: Node, tooltip: '留空则查找子节点 HpFill' })
    fillNode: Node | null = null;

    @property({
        type: Node,
        tooltip: `妖怪名称所在节点（需挂或未挂 Label）；留空则在 HpBar 下按名查找「${MOB_NAME_LABEL_NODE}」`,
    })
    nameLabelNode: Node | null = null;

    @property({ tooltip: '满血时填充条宽度（与 HpBg 同宽）' })
    maxFillWidth = 120;

    @property({
        tooltip: '受击时「即将被扣掉」的那一段叠色；默认与 `FightHpBarColors.hpLossPreview` 一致（淡米黄）。',
    })
    damagePreviewColor = FightHpBarColors.hpLossPreview.clone();

    @property({ tooltip: '扣血后先保持满条宽、仅显示变色块的停留时间（秒），再开始收短。' })
    damagePreviewHoldSec = 0.16;

    @property({ tooltip: '主条与变色块收短到最终宽度的动画时长（秒）。' })
    damagePreviewTweenSec = 0.22;

    private _titleLabel: Label | null = null;
    private _iconSprite: Sprite | null = null;
    private _iconNode: Node | null = null;
    private _chromeBuilt = false;
    /** 尚未执行的横向扣血「停留后再收条」回调 */
    private _damagePreviewFire: (() => void) | null = null;
    /** 连击合并：本段预览开始时的满条宽（只扩不缩） */
    private _damagePreviewPeakW = 0;
    /** 预扣主条收短 tween 进行中（与主角血条同理，避免 MP 类刷新误打断） */
    private _damagePreviewTweening = false;

    private static _eliteSf: SpriteFrame | null = null;
    private static _championSf: SpriteFrame | null = null;
    private static _iconsRequested = false;

    onLoad() {
        if (!this.fillNode?.isValid) {
            this.fillNode = this.node.getChildByName('HpFill');
        }
        this.reconcileMaxFillWidthToFill();
        FightMobHpBar.ensureIconsLoaded();
        this.ensureChrome();
        this.applyPaletteToMobHpBar();
    }

    /** 与主角竖条、色板常量一致（Prefab 可改，运行时首帧再对齐一次） */
    private applyPaletteToMobHpBar() {
        const fill = this.fillNode?.isValid ? this.fillNode : this.node.getChildByName('HpFill');
        const fs = fill?.getComponent(Sprite);
        if (fs) fs.color = FightHpBarColors.hpFill.clone();
        const host = this.resolveChromeHost();
        const bg = host?.getChildByName('HpBg');
        const bs = bg?.getComponent(Sprite);
        if (bs) bs.color = FightHpBarColors.hpSlot.clone();
    }

    onDestroy() {
        this.clearDamagePreviewDeferred();
        this._damagePreviewTweening = false;
        const fill = this.fillNode ?? this.node.getChildByName('HpFill');
        if (fill?.isValid) this.clearDamageGhostsNearFill(fill);
    }

    private clearDamagePreviewDeferred() {
        if (this._damagePreviewFire) {
            this.unschedule(this._damagePreviewFire);
            this._damagePreviewFire = null;
        }
    }

    private hpBarHost(fill: Node): Node | null {
        const p = fill.parent;
        if (p?.isValid) return p;
        return this.resolveChromeHost();
    }

    private damagePreviewBusy(fill: Node): boolean {
        if (this._damagePreviewFire) return true;
        if (this._damagePreviewTweening) return true;
        return this.findDamageGhost(fill) != null;
    }

    private findDamageGhost(fill: Node): Node | null {
        const roots = [fill, this.hpBarHost(fill)].filter((n): n is Node => !!n?.isValid);
        for (const root of roots) {
            for (let i = root.children.length - 1; i >= 0; i--) {
                const c = root.children[i]!;
                if (c.name === HP_DAMAGE_GHOST && c.isValid) return c;
            }
        }
        return null;
    }

    /** 预制体里 maxFillWidth 常误大于 HpFill 宽度，满血时红条超出灰底，整条 UI 视觉中心会偏 */
    private reconcileMaxFillWidthToFill() {
        const n = this.fillNode ?? this.node.getChildByName('HpFill');
        const ui = n?.getComponent(UITransform);
        if (!ui || ui.width <= 0) return;
        if (this.maxFillWidth > ui.width + 0.5) this.maxFillWidth = ui.width;
    }

    private static ensureIconsLoaded() {
        if (FightMobHpBar._iconsRequested) return;
        FightMobHpBar._iconsRequested = true;
        resources.load(MOB_HPBAR_ELITE_SKULL, SpriteFrame, (err, sf) => {
            if (!err && sf) FightMobHpBar._eliteSf = sf;
        });
        resources.load(MOB_HPBAR_CHAMPION_SKULL, SpriteFrame, (err, sf) => {
            if (!err && sf) FightMobHpBar._championSf = sf;
        });
    }

    /** 血条上方文案 + 左侧强化图标（普通仅名称） */
    setMobHpPresentation(tier: FightMobTier, baseName: string) {
        this.ensureChrome();
        if (!this._titleLabel) return;
        const name = (baseName && baseName.trim().length > 0 ? baseName.trim() : '小妖') as string;
        const showIcon = tier === FightMobTier.Elite || tier === FightMobTier.Champion;
        if (this._iconNode) this._iconNode.active = showIcon;
        if (showIcon && this._iconSprite) {
            if (tier === FightMobTier.Champion) {
                this._iconSprite.spriteFrame = FightMobHpBar._championSf ?? FightMobHpBar._eliteSf;
            } else {
                this._iconSprite.spriteFrame = FightMobHpBar._eliteSf;
            }
        }
        if (tier === FightMobTier.Elite) {
            this._titleLabel.string = `精英·${name}`;
        } else if (tier === FightMobTier.Champion) {
            this._titleLabel.string = `勇士·${name}`;
        } else {
            this._titleLabel.string = name;
        }
    }

    private resolveChromeHost(): Node | null {
        const fill = this.fillNode?.isValid ? this.fillNode : this.node.getChildByName('HpFill');
        if (fill?.parent?.isValid) return fill.parent;
        return this.node.getChildByName('HpBar') ?? this.node;
    }

    private static findDeepChildByName(root: Node, name: string): Node | null {
        const stack: Node[] = [...root.children];
        while (stack.length) {
            const c = stack.pop()!;
            if (c.name === name) return c;
            for (const ch of c.children) stack.push(ch);
        }
        return null;
    }

    private findNameLabelNode(host: Node): Node | null {
        if (this.nameLabelNode?.isValid) return this.nameLabelNode;
        const direct = host.getChildByName(MOB_NAME_LABEL_NODE);
        if (direct) return direct;
        return FightMobHpBar.findDeepChildByName(host, MOB_NAME_LABEL_NODE);
    }

    private findTierIconNode(host: Node): Node | null {
        const direct = host.getChildByName(MOB_TIER_ICON_NODE);
        if (direct) return direct;
        return FightMobHpBar.findDeepChildByName(host, MOB_TIER_ICON_NODE);
    }

    private ensureChrome() {
        if (this._chromeBuilt) return;
        const host = this.resolveChromeHost();
        if (!host?.isValid) return;

        const nameNd = this.findNameLabelNode(host);
        if (nameNd?.isValid) {
            let lab = nameNd.getComponent(Label);
            if (!lab) {
                lab = nameNd.addComponent(Label);
                lab.string = '';
                lab.fontSize = 32;
                lab.lineHeight = 36;
                lab.color = Color.WHITE;
            }
            if (!nameNd.getComponent(UITransform)) nameNd.addComponent(UITransform);
            this._titleLabel = lab;
        } else {
            const titleNd = new Node('MobHbTitle');
            titleNd.layer = host.layer;
            titleNd.setParent(host);
            if (!titleNd.getComponent(UITransform)) titleNd.addComponent(UITransform);
            const lab = titleNd.addComponent(Label);
            lab.string = '';
            lab.fontSize = 32;
            lab.lineHeight = 36;
            lab.color = Color.WHITE;
            this._titleLabel = lab;
        }

        let iconNd = this.findTierIconNode(host);
        if (!iconNd) {
            iconNd = new Node(MOB_TIER_ICON_NODE);
            iconNd.layer = host.layer;
            iconNd.setParent(host);
            iconNd.setPosition(-138, 0, 0);
            const iconUi = iconNd.addComponent(UITransform);
            iconUi.setContentSize(28, 28);
            iconUi.anchorX = 0.5;
            iconUi.anchorY = 0.5;
            const spr = iconNd.addComponent(Sprite);
            spr.sizeMode = Sprite.SizeMode.CUSTOM;
            iconNd.active = false;
            this._iconSprite = spr;
            this._iconNode = iconNd;
        } else {
            iconNd.layer = host.layer;
            let iconUi = iconNd.getComponent(UITransform);
            if (!iconUi) {
                iconUi = iconNd.addComponent(UITransform);
                iconUi.setContentSize(28, 28);
                iconUi.anchorX = 0.5;
                iconUi.anchorY = 0.5;
            }
            let spr = iconNd.getComponent(Sprite);
            if (!spr) spr = iconNd.addComponent(Sprite);
            spr.sizeMode = Sprite.SizeMode.CUSTOM;
            iconNd.active = false;
            this._iconSprite = spr;
            this._iconNode = iconNd;
        }

        this._chromeBuilt = true;
    }

    /** 0~1，瞬时对齐（刷怪 / 无受击特效时） */
    setRatio(ratio: number) {
        const n = this.fillNode;
        if (!n?.isValid) return;
        const ui = n.getComponent(UITransform);
        if (!ui) return;
        this.clearDamagePreviewDeferred();
        this._damagePreviewPeakW = 0;
        this._damagePreviewTweening = false;
        Tween.stopAllByTarget(n);
        this.clearDamageGhostsNearFill(n);
        const w = Math.max(0, Math.min(1, ratio)) * this.maxFillWidth;
        ui.width = w;
    }

    /**
     * 横向血条：从 `prevHp` 扣到 `curHp` 时，在「被扣区间」叠一层变色条，停留后再与主条一起收到最终宽度。
     */
    playHpDamagePreview(prevHp: number, curHp: number, maxHp: number) {
        hpPreviewLog(
            'MobHpBar',
            `playHpDamagePreview ENTER prev=${prevHp} cur=${curHp} max=${maxHp} node=${this.node.name} path=${hpPreviewNodePath(this.node)}`,
        );
        const fill = this.fillNode?.isValid ? this.fillNode : this.node.getChildByName('HpFill');
        if (!fill?.isValid || maxHp <= 0) {
            hpPreviewLog('MobHpBar', `playHpDamagePreview EARLY fill/maxHp fill=${!!fill?.isValid} maxHp=${maxHp}`);
            this.setRatio(Math.max(0, curHp) / maxHp);
            return;
        }
        const fillUi = fill.getComponent(UITransform);
        if (!fillUi) {
            hpPreviewLog('MobHpBar', 'playHpDamagePreview EARLY no UITransform on fill');
            return;
        }

        const r0 = Math.min(1, Math.max(0, prevHp / maxHp));
        const r1 = Math.min(1, Math.max(0, curHp / maxHp));
        const w0 = r0 * this.maxFillWidth;
        const w1 = r1 * this.maxFillWidth;
        const dw = w0 - w1;
        if (r0 <= r1 + 1e-9) {
            hpPreviewLog('MobHpBar', `playHpDamagePreview SKIP r0<=r1 r0=${r0} r1=${r1}`);
            fillUi.width = w1;
            return;
        }

        if (this.damagePreviewBusy(fill)) {
            hpPreviewLog('MobHpBar', `playHpDamagePreview → merge w1=${w1.toFixed(1)}`);
            this.mergeHpDamagePreview(fill, fillUi, w1);
            return;
        }

        this.clearDamagePreviewDeferred();
        this._damagePreviewPeakW = 0;
        this._damagePreviewTweening = false;
        Tween.stopAllByTarget(fill);
        this.clearDamageGhostsNearFill(fill);
        this._damagePreviewPeakW = w0;
        fillUi.width = w0;
        this.startHpDamagePreview(fill, fillUi, w0, w1);
    }

    /** 连击：扩宽青蓝段并重置 hold */
    private mergeHpDamagePreview(fill: Node, fillUi: UITransform, w1: number) {
        Tween.stopAllByTarget(fill);
        this._damagePreviewTweening = false;
        this.clearDamagePreviewDeferred();
        const peak = Math.max(this._damagePreviewPeakW, fillUi.width);
        this._damagePreviewPeakW = peak;
        const dw = peak - w1;
        if (dw <= 1e-4) {
            this._damagePreviewPeakW = 0;
            fillUi.width = w1;
            this.clearDamageGhostsNearFill(fill);
            return;
        }
        fillUi.width = peak;
        this.clearDamageGhostsNearFill(fill);
        hpPreviewLog(
            'MobHpBar',
            `mergeHpDamagePreview peak=${peak.toFixed(1)} w1=${w1.toFixed(1)} dw=${dw.toFixed(1)}`,
        );
        const ghost = this.spawnHpDamageGhost(fill, fillUi, w1, dw);
        if (!ghost) {
            this._damagePreviewPeakW = 0;
            fillUi.width = w1;
            return;
        }
        this.scheduleHpDamagePreviewShrink(fill, fillUi, w1, ghost);
    }

    private startHpDamagePreview(fill: Node, fillUi: UITransform, w0: number, w1: number) {
        const dw = w0 - w1;
        const hold = Math.max(0, this.damagePreviewHoldSec);
        const dur = Math.max(0.06, this.damagePreviewTweenSec);
        hpPreviewLog(
            'MobHpBar',
            `playHpDamagePreview ghost w0=${w0.toFixed(1)} w1=${w1.toFixed(1)} dw=${dw.toFixed(1)} hold=${hold} dur=${dur} maxFillW=${this.maxFillWidth}`,
        );
        const ghost = this.spawnHpDamageGhost(fill, fillUi, w1, dw);
        if (!ghost) {
            this._damagePreviewPeakW = 0;
            fillUi.width = w1;
            return;
        }
        this.scheduleHpDamagePreviewShrink(fill, fillUi, w1, ghost);
    }

    /**
     * 预扣挂在 HpFill 的兄弟节点（HpBar 下），用 Graphics 画横向实心块；
     * 勿用 HpFill 贴图 Sprite（与主角竖条同理，易被父级盖住或裁成一点）。
     */
    private spawnHpDamageGhost(fill: Node, fillUi: UITransform, w1: number, dw: number): Node | null {
        const host = this.hpBarHost(fill);
        const hostUi = host?.getComponent(UITransform);
        if (!host?.isValid || !hostUi) {
            hpPreviewLog('MobHpBar', 'hpDamageGhost ABORT no hp bar host');
            return null;
        }
        const barH = Math.max(1, fillUi.height);
        const preview = this.damagePreviewColor.clone();

        const ghost = new Node(HP_DAMAGE_GHOST);
        ghost.layer = fill.layer;
        ghost.setParent(host);
        ghost.setSiblingIndex(fill.getSiblingIndex() + 1);

        const gUi = ghost.addComponent(UITransform);
        gUi.anchorX = 0;
        gUi.anchorY = 0.5;
        gUi.setContentSize(dw, barH);

        const worldLeft = fillUi.convertToWorldSpaceAR(new Vec3(w1, 0, 0));
        ghost.setPosition(hostUi.convertToNodeSpaceAR(worldLeft));

        ghost.addComponent(UIOpacity).opacity = 255;
        const gfx = ghost.addComponent(Graphics);
        this.paintMobHpDamageGhostGfx(gfx, dw, barH);

        hpPreviewLog(
            'MobHpBar',
            `hpDamageGhost mount=${hpPreviewNodePath(host)} dw=${dw.toFixed(1)} h=${barH.toFixed(1)} w1=${w1.toFixed(1)} color=rgb(${preview.r},${preview.g},${preview.b})`,
        );
        return ghost;
    }

    private paintMobHpDamageGhostGfx(gfx: Graphics, width: number, height: number) {
        const w = Math.max(1, width);
        const h = Math.max(1, height);
        gfx.clear();
        gfx.fillColor = this.damagePreviewColor.clone();
        gfx.rect(0, -h * 0.5, w, h);
        gfx.fill();
    }

    private redrawMobHpDamageGhostGfx(ghost: Node, width: number, height: number) {
        const gfx = ghost.getComponent(Graphics);
        if (!gfx) return;
        this.paintMobHpDamageGhostGfx(gfx, width, height);
    }

    private scheduleHpDamagePreviewShrink(fill: Node, fillUi: UITransform, w1: number, ghost: Node) {
        const hold = Math.max(0, this.damagePreviewHoldSec);
        const dur = Math.max(0.06, this.damagePreviewTweenSec);
        const fire = () => {
            this._damagePreviewFire = null;
            if (!fill.isValid || !ghost.isValid) {
                hpPreviewLog(
                    'MobHpBar',
                    `playHpDamagePreview deferred SKIP valid=${fill.isValid}/${ghost.isValid}`,
                );
                this._damagePreviewPeakW = 0;
                return;
            }
            hpPreviewLog('MobHpBar', 'playHpDamagePreview tween START');
            this._damagePreviewTweening = true;
            tween(fillUi)
                .to(dur, { width: w1 }, { easing: 'quadInOut' as any })
                .call(() => {
                    this._damagePreviewTweening = false;
                })
                .start();
            const gTr = ghost.getComponent(UITransform)!;
            const gOp = ghost.getComponent(UIOpacity)!;
            const barH = gTr.height;
            tween(gTr)
                .to(dur, { width: 0 }, {
                    easing: 'quadInOut' as any,
                    onUpdate: () => {
                        if (ghost.isValid) this.redrawMobHpDamageGhostGfx(ghost, gTr.width, barH);
                    },
                })
                .start();
            tween(gOp)
                .to(dur * 0.9, { opacity: 0 }, { easing: 'sineOut' as any })
                .call(() => {
                    if (ghost.isValid) ghost.destroy();
                    this._damagePreviewPeakW = 0;
                })
                .start();
        };
        this._damagePreviewFire = fire;
        this.scheduleOnce(fire, hold);
    }

    private clearDamageGhostsNearFill(fill: Node) {
        const roots: Node[] = [fill];
        const host = this.hpBarHost(fill);
        if (host?.isValid) roots.push(host);
        for (const root of roots) {
            for (let i = root.children.length - 1; i >= 0; i--) {
                const ch = root.children[i]!;
                if (ch.name === HP_DAMAGE_GHOST && ch.isValid) ch.destroy();
            }
        }
    }
}
