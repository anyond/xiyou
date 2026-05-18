import {
    _decorator,
    Color,
    Component,
    Graphics,
    Node,
    Sprite,
    Tween,
    UITransform,
    UIOpacity,
    Vec3,
    Widget,
    tween,
} from 'cc';
import { FightHpBarColors } from './FightHpBarColors';
import { hpPreviewLog, hpPreviewNodePath } from './FightHpPreviewLog';
import { FightHeroStats, FIGHT_HERO_RESOURCE_CHANGED } from './FightHeroStats';

const { ccclass, property } = _decorator;

const BAR_FILL = 'BarFill';
const ZONE = 'FightActionZone';
const HP = 'HpBarLeft';
const MP = 'MpBarRight';
const HERO_HP_GHOST = 'FightHeroHpDamageGhost';

/**
 * 挂在 `FightBattleStage` 根（与 `FightStageController` 同节点，由控制器自动 `addComponent`）。
 * 在 **`FightBattleStage` 的任意祖先** 子树里找 `FightActionZone`（与舞台预制体常为**兄弟**，不能只在 `node.parent` 下搜）→ `HpBarLeft` / `MpBarRight`（`VerticalStatBar`），用 `BarFill` 的 **高度** 表示 `FightHeroStats` 的 HP/MP。
 *
 * 注意：`VerticalStatBar` 的 `BarFill` 预制上常带 **Widget 四边拉伸**，会覆盖脚本改高度；绑定成功后会 **关闭 BarFill 的 Widget**，改由本组件驱动高度。
 *
 * **观感**：默认在数值变化时用 tween 过渡高度（见 `Use Bar Tween` / `Bar Tween Duration Sec`）；首帧绑定仍瞬时对齐，避免进场景条从 0 动画到满。
 * **色**：绑定成功后会按 `FightHpBarColors` 写入血槽/血条与能量槽/金黄 MP；扣血预览层默认用 `hpLossPreview`（淡米黄，与红血、MP 区分）。
 */
@ccclass('FightHeroResourceBars')
export class FightHeroResourceBars extends Component {
    @property({
        tooltip:
            '血/蓝条高度是否用补间过渡到目标值。关则与旧版一致瞬时跳变（性能略省）。',
    })
    useBarTween = true;

    @property({
        tooltip:
            '单次血或蓝比例变化时的过渡时长（秒）。略长更柔和，略短更利落；连击时可配合 `quadOut` 仍显跟手。',
    })
    barTweenDurationSec = 0.22;

    @property({
        tooltip:
            '血条补间缓动名（Creator easing），如 quadOut、sineOut、cubicOut。扣血时常用略「收」的曲线。',
    })
    hpBarTweenEasing = 'quadOut';

    @property({
        tooltip: '能量条补间缓动名；回蓝常用比血条略软的曲线，如 sineOut。',
    })
    mpBarTweenEasing = 'sineOut';

    @property({
        tooltip: '主角竖向血条：扣血时「被扣段」叠色；默认与 `FightHpBarColors.hpLossPreview` 一致（淡米黄）。',
    })
    heroHpDamagePreviewColor = FightHpBarColors.hpLossPreview.clone();

    @property({ tooltip: '主角扣血：变色块停留后再收短的停留时间（秒）。' })
    heroHpDamageHoldSec = 0.16;

    @property({
        tooltip:
            '主角扣血：收短动画时长（秒）。填 0 则与「Bar Tween Duration Sec」相同。',
    })
    heroHpDamageTweenSec = 0;

    private _stats: FightHeroStats | null = null;
    private _hero: Node | null = null;
    private _hpFill: UITransform | null = null;
    private _mpFill: UITransform | null = null;
    private _hpFullH = 0;
    /** 绑定时 BarFill 宽度，预扣层与红血同宽（竖条只看 width，不随高度 tween 变） */
    private _hpFillWidth = 0;
    private _mpFullH = 0;
    private _bound = false;
    private _retries = 0;
    /** 首次 `refresh` 瞬时对齐，避免进页血条从空「长」到满 */
    private _firstBarSync = true;
    /** 尚未执行的扣血「停留后再收条」回调；新受击时用 unschedule 取消，避免仅靠 seq 误杀上一段 ghost */
    private _heroHpLossFire: (() => void) | null = null;
    /** 预扣回调里已对主条 BarFill.height 启动 tween，ghost 先销毁后主条 tween 仍可能未结束，此时仍视为 busy */
    private _heroHpPreviewTweening = false;
    /** 连击合并：本段预览开始时主条顶端高度，合并时只扩不缩 */
    private _heroHpPreviewPeakH = 0;
    /**
     * 上一次 `refresh` 结束时对齐的 **逻辑 HP**（来自 `FightHeroStats.currentHp`）。
     * 用于扣血预览：事件触发时数值已是新 HP，不能再用「条高度」当上一帧（补间中途会偏）。
     */
    private _committedDisplayHp = -1;

    start() {
        hpPreviewLog(
            'HeroBars',
            `start stagePath=${hpPreviewNodePath(this.node)} parent=${this.node.parent?.name ?? 'null'}`,
        );
        this.bindOrRetry();
    }

    onDestroy() {
        const hpNd = this._hpFill?.node;
        if (hpNd?.isValid) {
            this.clearHeroHpGhosts(hpNd);
            Tween.stopAllByTarget(hpNd);
        }
        const mpNd = this._mpFill?.node;
        if (mpNd?.isValid) Tween.stopAllByTarget(mpNd);
        this.clearHeroHpLossDeferred();
        this._heroHpPreviewTweening = false;
        this._heroHpPreviewPeakH = 0;
        this.unsub();
    }

    private bindOrRetry() {
        if (this.tryBind()) return;
        this._retries++;
        if (this._retries < 40) {
            this.scheduleOnce(() => this.bindOrRetry(), 0.1);
        } else {
            console.warn(
                '[FightHeroResourceBars] 未能绑定血/蓝条：请确认从本舞台节点能沿父链找到含「FightActionZone」→「HpBarLeft」/「MpBarRight」→子「BarFill」，且舞台子树里有挂 FightHeroStats 的「Hero」。',
            );
            hpPreviewLog('HeroBars', `bind FAILED after ${this._retries} retries stagePath=${hpPreviewNodePath(this.node)}`);
        }
    }

    private static findDeep(root: Node | null, name: string): Node | null {
        if (!root?.isValid) return null;
        if (root.name === name) return root;
        for (const c of root.children) {
            const f = FightHeroResourceBars.findDeep(c, name);
            if (f) return f;
        }
        return null;
    }

    /**
     * `FightActionZone` 在 Main 场景里与 `FightBattleStage` 预制根同为 `PageFight` 子节点，不是舞台的子节点；
     * 必须沿父链向上并在每一层子树里查找，否则绑定失败、主角血条与扣血预览都不会跑。
     */
    private static findFightActionZone(start: Node): Node | null {
        for (let n: Node | null = start; n?.isValid; n = n.parent) {
            const direct = n.getChildByName(ZONE);
            if (direct?.isValid) return direct;
            const deep = FightHeroResourceBars.findDeep(n, ZONE);
            if (deep?.isValid) return deep;
        }
        return null;
    }

    /** 预制体 `BarFill` 上的 Widget 会每帧把高度拉回满条，必须关掉才能用 height 表示比例 */
    private static releaseFillFromWidget(fillUi: UITransform) {
        const w = fillUi.node.getComponent(Widget);
        if (w?.enabled) w.enabled = false;
    }

    /** 与 `FightHpBarColors` 对齐：竖条血/蓝槽 + 填充（同预制体两实例各调一次） */
    private static applyVerticalBarPalette(barRoot: Node, isHp: boolean) {
        const fill = barRoot.getChildByName(BAR_FILL)?.getComponent(Sprite);
        if (fill) {
            fill.color = (isHp ? FightHpBarColors.hpFill : FightHpBarColors.mpFill).clone();
        }
        const bg = barRoot.getChildByName('BarBg')?.getComponent(Sprite);
        if (bg) {
            bg.color = (isHp ? FightHpBarColors.hpSlot : FightHpBarColors.mpSlot).clone();
        }
    }

    private tryBind(): boolean {
        if (this._bound) {
            this.refresh(false);
            return true;
        }
        if (!this.node.isValid) return true;
        const zone = FightHeroResourceBars.findFightActionZone(this.node);
        const hpRoot = zone?.getChildByName(HP) ?? FightHeroResourceBars.findDeep(zone, HP);
        const mpRoot = zone?.getChildByName(MP) ?? FightHeroResourceBars.findDeep(zone, MP);
        const hero = this.node.getChildByName('Hero') ?? FightHeroResourceBars.findDeep(this.node, 'Hero');
        const stats = hero?.getComponent(FightHeroStats) ?? null;
        const hpFill = hpRoot?.getChildByName(BAR_FILL)?.getComponent(UITransform) ?? null;
        const mpFill = mpRoot?.getChildByName(BAR_FILL)?.getComponent(UITransform) ?? null;
        if (!stats || !hpFill || !mpFill) {
            hpPreviewLog(
                'HeroBars',
                `tryBind miss zone=${zone?.name ?? 'null'} hpRoot=${hpRoot?.name ?? 'null'} mpRoot=${mpRoot?.name ?? 'null'} hero=${hero?.name ?? 'null'} stats=${!!stats} hpFill=${!!hpFill} mpFill=${!!mpFill} | stage=${hpPreviewNodePath(this.node)}`,
            );
            return false;
        }

        if (!this._bound) {
            const hpSnap = Math.max(1, hpFill.height);
            const mpSnap = Math.max(1, mpFill.height);
            FightHeroResourceBars.releaseFillFromWidget(hpFill);
            FightHeroResourceBars.releaseFillFromWidget(mpFill);
            FightHeroResourceBars.applyVerticalBarPalette(hpRoot, true);
            FightHeroResourceBars.applyVerticalBarPalette(mpRoot, false);
            this._hero = hero;
            this._stats = stats;
            this._hpFill = hpFill;
            this._mpFill = mpFill;
            this._hpFullH = hpSnap;
            this._hpFillWidth = Math.max(1, hpFill.width);
            this._mpFullH = mpSnap;
            this._hero.on(FIGHT_HERO_RESOURCE_CHANGED, this.onResourceChanged, this);
            this._bound = true;
            hpPreviewLog(
                'HeroBars',
                `BOUND zone=${hpPreviewNodePath(zone!)} hpBar=${hpPreviewNodePath(hpRoot!)} mpBar=${hpPreviewNodePath(mpRoot!)} hero=${hero!.name} hpFullH=${this._hpFullH}`,
            );
        }
        this.refresh(true);
        return true;
    }

    private onResourceChanged() {
        hpPreviewLog('HeroBars', 'event FIGHT_HERO_RESOURCE_CHANGED');
        this.refresh(false);
    }

    private unsub() {
        this.clearHeroHpLossDeferred();
        this._heroHpPreviewTweening = false;
        this._heroHpPreviewPeakH = 0;
        if (this._hero?.isValid) this._hero.off(FIGHT_HERO_RESOURCE_CHANGED, this.onResourceChanged, this);
        this._hero = null;
        this._stats = null;
        this._bound = false;
        this._committedDisplayHp = -1;
    }

    private clearHeroHpLossDeferred() {
        if (this._heroHpLossFire) {
            this.unschedule(this._heroHpLossFire);
            this._heroHpLossFire = null;
        }
    }

    /** 预扣层：有待执行的 schedule、ghost 仍存在、或主条收短 tween 仍在跑 */
    private heroHpLossPreviewBusy(hpUi: UITransform): boolean {
        if (this._heroHpLossFire) return true;
        if (this._heroHpPreviewTweening) return true;
        return this.findHeroHpLossGhost(hpUi) != null;
    }

    private heroBarRoot(hpUi: UITransform): Node | null {
        return hpUi.node.parent?.isValid ? hpUi.node.parent : null;
    }

    private findHeroHpLossGhost(hpUi: UITransform): Node | null {
        const roots = [hpUi.node, this.heroBarRoot(hpUi)].filter((n): n is Node => !!n?.isValid);
        for (const root of roots) {
            for (let i = root.children.length - 1; i >= 0; i--) {
                const c = root.children[i]!;
                if (c.name === HERO_HP_GHOST && c.isValid) return c;
            }
        }
        return null;
    }

    /** 与红血条同宽；绑定时缓存，否则读 BarFill / BarBg */
    private resolveHeroBarFillWidth(hpUi: UITransform): number {
        if (this._hpFillWidth > 2) return this._hpFillWidth;
        const w = hpUi.width;
        if (w > 2) return w;
        const barRoot = this.heroBarRoot(hpUi);
        const bg = barRoot?.getChildByName('BarBg')?.getComponent(UITransform);
        if (bg && bg.width > 2) return bg.width;
        return 110;
    }

    /**
     * @param immediate 为 true 时直接设高度（首绑）；否则按 `useBarTween` 补间。
     */
    private refresh(immediate: boolean) {
        const st = this._stats;
        const hpUi = this._hpFill;
        const mpUi = this._mpFill;
        if (!st?.isValid || !hpUi?.isValid || !mpUi?.isValid) return;

        const hpR = st.maxHp > 0 ? Math.min(1, Math.max(0, st.currentHp / st.maxHp)) : 0;
        const hpH = Math.max(0, this._hpFullH * hpR);

        const mpR = st.maxMp > 0 ? Math.min(1, Math.max(0, st.mp / st.maxMp)) : 0;
        const mpH = Math.max(0, this._mpFullH * mpR);

        const instant = immediate || this._firstBarSync || !this.useBarTween;
        this._firstBarSync = false;

        const dur = Math.max(0.05, this.barTweenDurationSec);

        if (instant) {
            hpPreviewLog(
                'HeroBars',
                `refresh INSTANT hp=${st.currentHp}/${st.maxHp} hpH=${hpH.toFixed(1)} mp=${st.mp}/${st.maxMp}`,
            );
            this.clearHeroHpLossDeferred();
            this._heroHpPreviewTweening = false;
            this._heroHpPreviewPeakH = 0;
            Tween.stopAllByTarget(hpUi.node);
            Tween.stopAllByTarget(mpUi.node);
            this.clearHeroHpGhosts(hpUi.node);
            hpUi.height = hpH;
            mpUi.height = mpH;
            this._committedDisplayHp = st.currentHp;
            return;
        }

        const prevLogicalHp =
            this._committedDisplayHp >= 0 ? this._committedDisplayHp : st.currentHp;
        const prevHpClamped = Math.min(Math.max(0, prevLogicalHp), st.maxHp);
        const prevHpH = st.maxHp > 0 ? this._hpFullH * (prevHpClamped / st.maxHp) : 0;
        const lostHp = prevHpClamped - st.currentHp;

        hpPreviewLog(
            'HeroBars',
            `refresh tween hp=${st.currentHp}/${st.maxHp} prevCommit=${this._committedDisplayHp} prevLogical=${prevLogicalHp} lostHp=${lostHp} prevHpH=${prevHpH.toFixed(1)}→hpH=${hpH.toFixed(1)}`,
        );

        if (lostHp > 0 && st.maxHp > 0 && lostHp / st.maxHp > 1e-9) {
            const hpDur = this.heroHpDamageTweenSec > 0 ? this.heroHpDamageTweenSec : dur;
            if (this.heroHpLossPreviewBusy(hpUi)) {
                hpPreviewLog('HeroBars', `→ mergeHpLossChunk dur=${hpDur.toFixed(3)}`);
                this.mergeHeroHpLossChunk(hpUi, hpH, hpDur);
            } else {
                this.clearHeroHpLossDeferred();
                this._heroHpPreviewTweening = false;
                this._heroHpPreviewPeakH = 0;
                Tween.stopAllByTarget(hpUi.node);
                this.clearHeroHpGhosts(hpUi.node);
                hpPreviewLog('HeroBars', `→ playHpLossChunk dur=${hpDur.toFixed(3)}`);
                this.playHeroHpLossChunk(hpUi, prevHpH, hpH, hpDur);
            }
        } else {
            hpPreviewLog('HeroBars', `→ tweenHp only (no loss chunk) lostHp=${lostHp}`);
            const healingHp = st.currentHp > prevHpClamped + 1e-4;
            const previewBusy = this.heroHpLossPreviewBusy(hpUi);
            // 仅 MP 等变化也会 refresh：若在「预扣停留 / 主条与 ghost 收短」期间动 hp 条，会取消 schedule、停掉高度 tween，看起来就像预扣与补间冲突。
            if (healingHp || !previewBusy) {
                this.clearHeroHpLossDeferred();
                this._heroHpPreviewTweening = false;
                this._heroHpPreviewPeakH = 0;
                Tween.stopAllByTarget(hpUi.node);
                this.clearHeroHpGhosts(hpUi.node);
                tween(hpUi).to(dur, { height: hpH }, { easing: this.hpBarTweenEasing as any }).start();
            } else {
                hpPreviewLog('HeroBars', '→ skip hp tween (preview busy: hold/shrink or bar tween in flight)');
            }
        }

        Tween.stopAllByTarget(mpUi.node);
        tween(mpUi).to(dur, { height: mpH }, { easing: this.mpBarTweenEasing as any }).start();

        this._committedDisplayHp = st.currentHp;
    }

    private clearHeroHpGhosts(barFill: Node) {
        const roots: Node[] = [barFill];
        const parent = barFill.parent;
        if (parent?.isValid) roots.push(parent);
        for (const root of roots) {
            for (let i = root.children.length - 1; i >= 0; i--) {
                const c = root.children[i]!;
                if (c.name === HERO_HP_GHOST && c.isValid) c.destroy();
            }
        }
    }

    /**
     * 连击：上一段仍在停留/收条时，把多次扣血合成一条更高的青蓝段，并重置 hold，避免每刀清 ghost。
     */
    private mergeHeroHpLossChunk(hpUi: UITransform, targetH: number, chunkDur: number) {
        Tween.stopAllByTarget(hpUi.node);
        this._heroHpPreviewTweening = false;
        this.clearHeroHpLossDeferred();
        const peak = Math.max(this._heroHpPreviewPeakH, hpUi.height);
        this._heroHpPreviewPeakH = peak;
        hpUi.height = peak;
        const dH = peak - targetH;
        if (dH <= 1e-4) {
            hpPreviewLog('HeroBars', `mergeHpLossChunk SKIP dH=${dH}`);
            this._heroHpPreviewPeakH = 0;
            hpUi.height = targetH;
            this.clearHeroHpGhosts(hpUi.node);
            return;
        }
        hpPreviewLog(
            'HeroBars',
            `mergeHpLossChunk peak=${peak.toFixed(1)} targetH=${targetH.toFixed(1)} dH=${dH.toFixed(1)}`,
        );
        this.clearHeroHpGhosts(hpUi.node);
        const ghost = this.spawnHeroHpLossGhost(hpUi, targetH, dH);
        if (!ghost) {
            this._heroHpPreviewPeakH = 0;
            hpUi.height = targetH;
            return;
        }
        this.scheduleHeroHpLossShrink(hpUi, targetH, chunkDur, ghost);
    }

    /** 竖条：在 BarFill 内叠一层「被扣高度」的变色块，停留后再与主条一起收到 targetH */
    private playHeroHpLossChunk(hpUi: UITransform, prevH: number, targetH: number, chunkDur: number) {
        this.clearHeroHpLossDeferred();
        this._heroHpPreviewPeakH = prevH;
        hpUi.height = prevH;
        const dH = prevH - targetH;
        if (dH <= 1e-4) {
            hpPreviewLog('HeroBars', `playHpLossChunk SKIP dH=${dH} prevH=${prevH} targetH=${targetH}`);
            this._heroHpPreviewPeakH = 0;
            hpUi.height = targetH;
            return;
        }
        hpPreviewLog(
            'HeroBars',
            `playHpLossChunk START prevH=${prevH.toFixed(1)} targetH=${targetH.toFixed(1)} dH=${dH.toFixed(1)} fillW=${hpUi.width} spr=${!!hpUi.node.getComponent(Sprite)?.spriteFrame}`,
        );
        this.clearHeroHpGhosts(hpUi.node);
        const ghost = this.spawnHeroHpLossGhost(hpUi, targetH, dH);
        if (!ghost) {
            this._heroHpPreviewPeakH = 0;
            hpUi.height = targetH;
            return;
        }
        this.scheduleHeroHpLossShrink(hpUi, targetH, chunkDur, ghost);
    }

    /**
     * 预扣层挂在 BarFill 兄弟节点上（画在红条之上）。
     * 用 Graphics 按 **整条血宽** 画实心矩形；勿复用竖条贴图 Sprite，矮高度时会被裁成一点。
     */
    private spawnHeroHpLossGhost(hpUi: UITransform, targetH: number, dH: number): Node | null {
        const barRoot = this.heroBarRoot(hpUi);
        const barUi = barRoot?.getComponent(UITransform);
        if (!barRoot?.isValid || !barUi) {
            hpPreviewLog('HeroBars', 'hpLossGhost ABORT no bar root');
            return null;
        }

        const barW = this.resolveHeroBarFillWidth(hpUi);
        const preview = this.heroHpDamagePreviewColor.clone();

        const ghost = new Node(HERO_HP_GHOST);
        ghost.layer = hpUi.node.layer;
        ghost.setParent(barRoot);
        ghost.setSiblingIndex(hpUi.node.getSiblingIndex() + 1);

        const gUi = ghost.addComponent(UITransform);
        gUi.anchorX = 0.5;
        gUi.anchorY = 0;
        gUi.setContentSize(barW, dH);

        const worldY = hpUi.convertToWorldSpaceAR(new Vec3(0, targetH, 0));
        const worldX = hpUi.convertToWorldSpaceAR(new Vec3(0, 0, 0));
        const local = barUi.convertToNodeSpaceAR(worldY);
        const localX = barUi.convertToNodeSpaceAR(worldX);
        ghost.setPosition(localX.x, local.y, local.z);

        ghost.addComponent(UIOpacity).opacity = 255;

        const gfx = ghost.addComponent(Graphics);
        this.paintHeroHpLossGhostGfx(gfx, barW, dH);

        hpPreviewLog(
            'HeroBars',
            `hpLossGhost mount=${hpPreviewNodePath(barRoot)} barW=${barW.toFixed(1)} dH=${dH.toFixed(1)} color=rgb(${preview.r},${preview.g},${preview.b})`,
        );
        return ghost;
    }

    private paintHeroHpLossGhostGfx(gfx: Graphics, width: number, height: number) {
        const w = Math.max(1, width);
        const h = Math.max(1, height);
        gfx.clear();
        gfx.fillColor = this.heroHpDamagePreviewColor.clone();
        gfx.rect(-w * 0.5, 0, w, h);
        gfx.fill();
    }

    private redrawHeroHpLossGhostGfx(ghost: Node, width: number, height: number) {
        const gfx = ghost.getComponent(Graphics);
        if (!gfx) return;
        this.paintHeroHpLossGhostGfx(gfx, width, height);
    }

    private scheduleHeroHpLossShrink(hpUi: UITransform, targetH: number, chunkDur: number, ghost: Node) {
        const hold = Math.max(0, this.heroHpDamageHoldSec);
        const dur = Math.max(0.06, chunkDur);
        hpPreviewLog('HeroBars', `hpLossPreview ghost OK hold=${hold} tween=${dur}`);
        const fire = () => {
            this._heroHpLossFire = null;
            if (!hpUi.node.isValid || !ghost.isValid) {
                hpPreviewLog(
                    'HeroBars',
                    `hpLossPreview deferred SKIP valid=${hpUi.node.isValid}/${ghost.isValid}`,
                );
                this._heroHpPreviewPeakH = 0;
                return;
            }
            hpPreviewLog('HeroBars', 'hpLossPreview tween START shrink');
            this._heroHpPreviewTweening = true;
            tween(hpUi)
                .to(dur, { height: targetH }, { easing: this.hpBarTweenEasing as any })
                .call(() => {
                    this._heroHpPreviewTweening = false;
                })
                .start();
            const gTr = ghost.getComponent(UITransform)!;
            const gOp = ghost.getComponent(UIOpacity)!;
            const gW = this.resolveHeroBarFillWidth(hpUi);
            tween(gTr)
                .to(dur, { height: 0 }, {
                    easing: 'quadInOut' as any,
                    onUpdate: () => {
                        if (ghost.isValid) this.redrawHeroHpLossGhostGfx(ghost, gW, gTr.height);
                    },
                })
                .start();
            tween(gOp)
                .to(dur * 0.9, { opacity: 0 }, { easing: 'sineOut' as any })
                .call(() => {
                    if (ghost.isValid) ghost.destroy();
                    this._heroHpPreviewPeakH = 0;
                })
                .start();
        };
        this._heroHpLossFire = fire;
        this.scheduleOnce(fire, hold);
    }
}
